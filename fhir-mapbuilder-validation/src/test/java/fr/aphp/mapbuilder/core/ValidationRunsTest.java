package fr.aphp.mapbuilder.core;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.FileUnreadableError;
import fr.aphp.mapbuilder.core.model.MissingDefinition;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.core.model.ValidationError;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.hl7.fhir.utilities.validation.ValidationMessage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The steps, the reports and the files of a validation run, on an engine in memory. */
class ValidationRunsTest {

    private static final String PATIENT = "{\"resourceType\":\"Patient\"}";

    @TempDir
    Path tmp;

    final FakeEngine engine = new FakeEngine();
    final ValidationRuns runs =
            new ValidationRuns(engine, Clock.fixed(Instant.parse("2026-12-08T10:15:30Z"), ZoneOffset.UTC));

    Path source;
    Path data;
    Path out;

    @BeforeEach
    void writeTheInputs() throws IOException {
        source = Files.writeString(tmp.resolve("map.fml"), "map");
        data = Files.writeString(tmp.resolve("input.json"), PATIENT);
        out = tmp.resolve("out");
    }

    private RunResult run() throws Exception {
        return runs.run(source.toString(), data.toString(), out.toString());
    }

    @Test
    void aRun_keepsOneSession_fromTheParseToTheCheckOfTheResult() throws Exception {
        // A package load waits for the session to be closed (ADR 0011): it must not slip between two steps
        run();

        assertThat(engine.events)
                .containsExactly(
                        "open",
                        "parse map",
                        "validate the map",
                        "transform with " + FakeEngine.MAP_URL,
                        "validate the result",
                        "close");
    }

    @Test
    void aFailedRun_closesItsSession() {
        engine.transformer = given -> {
            throw new TransformationError("refused", new Error("refused"));
        };

        assertThatThrownBy(this::run).isInstanceOf(TransformationError.class);

        assertThat(engine.events).endsWith("close");
    }

    @Test
    void aParse_isASessionOfItsOwn() throws Exception {
        assertThat(runs.parse(source.toString()).getUrl()).isEqualTo(FakeEngine.MAP_URL);

        assertThat(engine.events).containsExactly("open", "parse map", "close");
    }

    @Test
    void aFileThatCannotBeRead_isReportedWithoutItsPath() {
        String absent = tmp.resolve("absent").toString();

        assertThatThrownBy(() -> runs.parse(absent))
                .isInstanceOf(FileUnreadableError.class)
                .hasMessage("The FML file could not be read. See the validation server logs.");
        assertThatThrownBy(() -> runs.run(source.toString(), absent, out.toString()))
                .isInstanceOf(FileUnreadableError.class)
                .hasMessage("The data file could not be read. See the validation server logs.");
    }

    @Test
    void anOutputFolderThatCannotBeWritten_isNotATransformationError() throws Exception {
        // ADR 0004 / 0008: only the engine's own failure is a domain error; an I/O failure on the output folder is not,
        // and its text (which names the path) must not reach the response as a "transformation" problem.
        Files.writeString(out, "a file where the output folder should be");

        assertThatThrownBy(this::run).isInstanceOf(IOException.class);
    }

    @Test
    void runsIntoTheSameFolderWithinTheSameSecond_writeDistinctFiles() throws Exception {
        Path otherData = Files.writeString(tmp.resolve("other.json"), "{\"other\": true}");

        RunResult first = run();
        RunResult second = runs.run(source.toString(), otherData.toString(), out.toString());
        RunResult third = run();

        assertThat(first.resultFile())
                .hasFileName("2026_12_08_10_15_30_result.json")
                .hasContent(PATIENT);
        assertThat(second.resultFile())
                .hasFileName("2026_12_08_10_15_30-2_result.json")
                .hasContent("{\"other\": true}");
        assertThat(third.resultFile()).hasFileName("2026_12_08_10_15_30-3_result.json");
        assertThat(second.paramsLogFile()).hasFileName("2026_12_08_10_15_30-2_params.log");
        assertThat(Files.readString(first.paramsLogFile())).doesNotContain("other");
        assertThat(Files.readString(second.paramsLogFile())).contains("{\"other\": true}");
    }

    @Test
    void twoRunsAtOnce_intoDifferentFolders_eachWriteTheirOwnFiles() throws Exception {
        engine.onMap = map -> List.of(new ValidationMessage().setMessage("Unknown code"));
        // Both runs are in the middle of their steps at the same time
        CyclicBarrier bothTransform = new CyclicBarrier(2);
        engine.transformer = given -> {
            try {
                bothTransform.await(5, TimeUnit.SECONDS);
            } catch (Exception alone) {
                throw new IllegalStateException(alone);
            }
            return given;
        };
        Path dataA = Files.writeString(tmp.resolve("a.json"), "{\"run\": \"a\"}");
        Path dataB = Files.writeString(tmp.resolve("b.json"), "{\"run\": \"b\"}");
        Path outA = tmp.resolve("a");
        Path outB = tmp.resolve("b");
        ExecutorService threads = Executors.newFixedThreadPool(2);
        try {
            Future<RunResult> runA =
                    threads.submit(() -> runs.run(source.toString(), dataA.toString(), outA.toString()));
            Future<RunResult> runB =
                    threads.submit(() -> runs.run(source.toString(), dataB.toString(), outB.toString()));

            assertOwnFiles(runA.get(10, TimeUnit.SECONDS), outA, "{\"run\": \"a\"}", "\"b\"");
            assertOwnFiles(runB.get(10, TimeUnit.SECONDS), outB, "{\"run\": \"b\"}", "\"a\"");
        } finally {
            threads.shutdownNow();
        }
    }

    private static void assertOwnFiles(RunResult run, Path folder, String data, String otherRun) throws IOException {
        try (var files = Files.list(folder)) {
            assertThat(files.toList())
                    .containsExactlyInAnyOrder(
                            run.paramsLogFile(),
                            run.resultFile(),
                            run.qualityReportFile().orElseThrow(),
                            run.resultReportFile());
        }
        assertThat(run.resultFile()).hasContent(data);
        assertThat(Files.readString(run.paramsLogFile())).contains(data).doesNotContain(otherRun);
    }

    @Test
    void theQualityReport_isReturnedAndWritten() throws Exception {
        ValidationMessage finding =
                new ValidationMessage().setMessage("Unknown code").setRuleDate("2023-03-01");
        engine.onMap = map -> List.of(finding);

        RunResult run = run();

        assertThat(run.qualityReport()).singleElement().isSameAs(finding);
        assertThat(run.qualityReportFile())
                .hasValueSatisfying(qa -> assertThat(qa)
                        .hasFileName("2026_12_08_10_15_30_qa.json")
                        .hasContent(FileUtils.serializeListObject(List.of(finding))));
    }

    @Test
    void withoutQualityFindings_noQualityReportIsWritten() throws Exception {
        RunResult run = run();

        assertThat(run.qualityReport()).isEmpty();
        assertThat(run.qualityReportFile()).isEmpty();
        try (var files = Files.list(out)) {
            assertThat(files.map(f -> f.getFileName().toString())).noneMatch(name -> name.endsWith("_qa.json"));
        }
    }

    @Test
    void aValidatorThatFailsOnTheMap_failsTheRun() {
        ValidationError failure = new ValidationError("Error during validation process", new Error("boom"));
        engine.onMap = map -> {
            throw failure;
        };

        assertThatThrownBy(this::run).isSameAs(failure);
    }

    @Test
    void aValidatorThatFailsOnTheResult_leavesItNotChecked() throws Exception {
        engine.onResult = result -> {
            throw new ValidationError("Error during validation process", new Error("/home/alice/secret"));
        };

        assertNotChecked(run());
    }

    @Test
    void aResultThatIsNotJson_isNotChecked() throws Exception {
        engine.transformer = given -> "not JSON";

        assertNotChecked(run());
    }

    private static void assertNotChecked(RunResult run) {
        assertThat(run.resultReport().status()).isEqualTo(ResultReport.Status.NOT_CHECKED);
        // The validator's text goes to the log only (ADR 0004)
        assertThat(run.resultReport().reason()).contains("The validator failed. See the validation server logs.");
        assertThat(run.resultReportFile()).content().doesNotContain("secret");
    }

    @Test
    void aServerFailureOfTheResultCheck_comesThrough() {
        // As for the transformation (ADR 0008): an exhausted JVM says nothing of the result
        engine.onResult = result -> {
            throw new StackOverflowError();
        };

        assertThatThrownBy(this::run).isInstanceOf(StackOverflowError.class);
    }

    @Test
    void theResultReport_givesOneReasonAndTheNumberOfOthers() throws Exception {
        engine.onResult = result -> List.of(profileNotFound("A"), profileNotFound("A"), profileNotFound("B"));

        assertThat(run().resultReport().reason()).contains("Profile A not found (and 1 more)");
    }

    private static ValidationMessage profileNotFound(String profile) {
        return new ValidationMessage()
                .setLevel(ValidationMessage.IssueSeverity.WARNING)
                .setLocation("Patient.meta.profile[0]")
                .setMessage("Profile " + profile + " not found")
                .setMessageId("VALIDATION_VAL_PROFILE_UNKNOWN_NOT_POLICY");
    }

    @Test
    void theEnginesFailure_isWrittenToTheResultFile() throws Exception {
        // The engine's own text, not ours: the hint about a limit, or the name of the missing definition (#296, #377)
        Error refused = new Error("Cannot set property not_a_column on omop-person");
        TransformationError transformation = new TransformationError("with a hint", refused);
        DefinitionMissingError missing =
                new DefinitionMissingError(List.of(new MissingDefinition("http://example.org/A", "source")), refused);

        engine.transformer = given -> {
            throw transformation;
        };
        assertThatThrownBy(this::run).isSameAs(transformation);
        engine.transformer = given -> {
            throw missing;
        };
        assertThatThrownBy(this::run).isSameAs(missing);

        String recorded =
                "Error during transformation process: java.lang.Error: Cannot set property not_a_column on omop-person";
        assertThat(out.resolve("2026_12_08_10_15_30_result.json")).hasContent(recorded);
        assertThat(out.resolve("2026_12_08_10_15_30-2_result.json")).hasContent(recorded);
    }
}

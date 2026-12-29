package fr.aphp.mapbuilder.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.model.ParsingError;
import fr.aphp.mapbuilder.model.TransformationError;
import fr.aphp.mapbuilder.model.ValidationError;
import fr.aphp.mapbuilder.packages.TestPackages;
import fr.aphp.mapbuilder.utils.FileUtils;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.hl7.fhir.exceptions.FHIRException;
import org.hl7.fhir.model.core.StructureDefinition;
import org.hl7.fhir.model.utilities.formats.FhirFormat;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.standalone.context.SimpleWorkerContext;
import org.hl7.fhir.utilities.validation.ValidationMessage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.stubbing.OngoingStubbing;

/**
 * Branch and edge coverage for {@link MatchBoxService} that the real-engine {@link MatchBoxServiceIntegrationTest} does
 * not reach: engine failures, quality findings and concurrency, on a mocked engine.
 */
@ExtendWith(MockitoExtension.class)
class MatchBoxServiceUnitTest {

    private static final String MAP_URL = "http://example.org/map";

    @Mock
    MatchboxEngine engine;

    MatchBoxService service;
    Path source;
    Path data;
    Path out;

    @BeforeEach
    void init() {
        service = new MatchBoxService(new EngineHolder(() -> engine, TestPackages.noSource()));
    }

    @Test
    void run_doesNotReportAnOutputWriteFailure_asATransformationError(@TempDir Path tmp) throws Exception {
        // ADR 0004 / 0008: only the engine's own failure is a domain error; an I/O failure on the output folder is not,
        // and its text (which names the path) must not reach the response as a "transformation" problem.
        Path map = Files.writeString(tmp.resolve("map.fml"), "map");
        Path input = Files.writeString(tmp.resolve("input.json"), "{}");
        Path notAFolder = Files.writeString(tmp.resolve("out"), "a file where the output folder should be");

        assertThatThrownBy(() -> service.run(map.toString(), input.toString(), notAFolder.toString()))
                .isInstanceOf(IOException.class);
    }

    @Test
    void runsIntoTheSameFolderWithinTheSameSecond_writeDistinctFiles(@TempDir Path tmp) throws Exception {
        service = new MatchBoxService(
                new EngineHolder(() -> engine, TestPackages.noSource()),
                Clock.fixed(Instant.parse("2026-12-08T10:15:30Z"), ZoneOffset.UTC));
        aMapThatValidates(tmp);
        // The engine's result is the data it was given, so each result file shows which run wrote it
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        Path otherData = Files.writeString(tmp.resolve("other.json"), "{\"other\": true}");

        RunResult first = service.run(source.toString(), data.toString(), out.toString());
        RunResult second = service.run(source.toString(), otherData.toString(), out.toString());
        RunResult third = service.run(source.toString(), data.toString(), out.toString());

        assertThat(first.resultFile())
                .hasFileName("2026_12_08_10_15_30_result.json")
                .hasContent("{}");
        assertThat(second.resultFile())
                .hasFileName("2026_12_08_10_15_30-2_result.json")
                .hasContent("{\"other\": true}");
        assertThat(third.resultFile()).hasFileName("2026_12_08_10_15_30-3_result.json");
        assertThat(second.paramsLogFile()).hasFileName("2026_12_08_10_15_30-2_params.log");
        assertThat(Files.readString(first.paramsLogFile())).doesNotContain("other");
        assertThat(Files.readString(second.paramsLogFile())).contains("{\"other\": true}");
    }

    @Test
    void twoRunsStartedConcurrently_intoDifferentFolders_eachWriteTheirOwnFiles(@TempDir Path tmp) throws Exception {
        aMapThatValidates(tmp);
        engineFinds(new ValidationMessage().setMessage("Unknown code"));
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        Path dataA = Files.writeString(tmp.resolve("a.json"), "{\"run\": \"a\"}");
        Path dataB = Files.writeString(tmp.resolve("b.json"), "{\"run\": \"b\"}");
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService threads = Executors.newFixedThreadPool(2);
        try {
            Future<RunResult> runA = threads.submit(() -> {
                start.await();
                return service.run(
                        source.toString(), dataA.toString(), tmp.resolve("a").toString());
            });
            Future<RunResult> runB = threads.submit(() -> {
                start.await();
                return service.run(
                        source.toString(), dataB.toString(), tmp.resolve("b").toString());
            });
            start.countDown();

            assertOwnFiles(runA.get(5, TimeUnit.SECONDS), tmp.resolve("a"), "{\"run\": \"a\"}", "\"b\"");
            assertOwnFiles(runB.get(5, TimeUnit.SECONDS), tmp.resolve("b"), "{\"run\": \"b\"}", "\"a\"");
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
    void aPackageLoadStartedDuringAValidationRun_waitsForTheWholeRun(@TempDir Path tmp) throws Exception {
        // A load must not slip between two steps of a run: the transformation would use another engine (ADR 0011)
        List<String> events = Collections.synchronizedList(new ArrayList<>());
        AtomicInteger enginesBuilt = new AtomicInteger();
        EngineHolder holder = new EngineHolder(
                () -> {
                    if (enginesBuilt.getAndIncrement() == 0) {
                        return engine;
                    }
                    events.add("new engine");
                    return mock(MatchboxEngine.class);
                },
                TestPackages.noSource());
        service = new MatchBoxService(holder);
        aMapThatValidates(tmp);
        CountDownLatch validating = new CountDownLatch(1);
        CountDownLatch endValidation = new CountDownLatch(1);
        whenTheEngineValidates().thenAnswer(invocation -> {
            validating.countDown();
            endValidation.await();
            return List.of();
        });
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true))).thenAnswer(invocation -> {
            events.add("transform");
            return "{}";
        });
        Path ig = Files.write(
                tmp.resolve("ig.tgz"),
                TestPackages.tgz(Map.of("package.json", TestPackages.manifest("my.ig", "0.1.0"))));
        ExecutorService threads = Executors.newFixedThreadPool(2);
        try {
            Future<RunResult> run =
                    threads.submit(() -> service.run(source.toString(), data.toString(), out.toString()));
            validating.await();
            Future<?> load = threads.submit(() -> holder.replace(ig.toString()));

            Thread.sleep(300);
            assertThat(load).isNotDone();
            endValidation.countDown();

            run.get(5, TimeUnit.SECONDS);
            load.get(5, TimeUnit.SECONDS);
            assertThat(events).containsExactly("transform", "new engine");
        } finally {
            threads.shutdownNow();
        }
    }

    @Test
    void run_returnsTheQualityReportItWrote(@TempDir Path tmp) throws Exception {
        aMapThatValidates(tmp);
        ValidationMessage finding =
                new ValidationMessage().setMessage("Unknown code").setRuleDate("2023-03-01");
        engineFinds(finding);
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true)))
                .thenReturn("{\"resourceType\":\"Patient\"}");

        RunResult run = service.run(source.toString(), data.toString(), out.toString());

        assertThat(run.qualityReport()).singleElement().isSameAs(finding);
        assertThat(run.qualityReportFile())
                .hasValueSatisfying(qa -> assertThat(qa)
                        .hasFileName(run.resultFile().getFileName().toString().replace("_result.json", "_qa.json"))
                        .hasContent(FileUtils.serializeListObject(List.of(finding))));
    }

    @Test
    void run_withoutQualityFindings_writesNoQualityReport(@TempDir Path tmp) throws Exception {
        aMapThatValidates(tmp);
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true)))
                .thenReturn("{\"resourceType\":\"Patient\"}");

        RunResult run = service.run(source.toString(), data.toString(), out.toString());

        assertThat(run.qualityReport()).isEmpty();
        assertThat(run.qualityReportFile()).isEmpty();
        try (var files = Files.list(out)) {
            assertThat(files.map(f -> f.getFileName().toString())).noneMatch(name -> name.endsWith("_qa.json"));
        }
    }

    @Test
    void run_succeeds_withAResultNotChecked_whenTheValidatorFailsOnIt(@TempDir Path tmp) throws Exception {
        aMapThatValidates(tmp);
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true)))
                .thenReturn("{\"resourceType\":\"Patient\"}");
        // The validator takes the map, then fails on the result, with an exception or with an Error as the engine does
        for (Throwable failure : List.of(new FHIRException("/home/alice/secret"), new Error("/home/alice/secret"))) {
            whenTheEngineValidates().thenReturn(List.of()).thenThrow(failure);

            RunResult run = service.run(source.toString(), data.toString(), out.toString());

            assertThat(run.resultFile()).hasContent("{\"resourceType\":\"Patient\"}");
            assertThat(run.resultReport().status()).isEqualTo(ResultReport.Status.NOT_CHECKED);
            // The validator's text goes to the log only (ADR 0004)
            assertThat(run.resultReport().reason()).contains("The validator failed. See the validation server logs.");
            assertThat(run.resultReportFile()).content().doesNotContain("secret");
        }
    }

    @Test
    void run_letsAServerFailureOfTheResultCheckThrough(@TempDir Path tmp) throws Exception {
        // As for the transformation (ADR 0008): an exhausted JVM says nothing of the result
        aMapThatValidates(tmp);
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true)))
                .thenReturn("{\"resourceType\":\"Patient\"}");
        whenTheEngineValidates().thenReturn(List.of()).thenThrow(new StackOverflowError());

        assertThatThrownBy(() -> service.run(source.toString(), data.toString(), out.toString()))
                .isInstanceOf(StackOverflowError.class);
    }

    @Test
    void run_givesOneReasonAndTheNumberOfOthers_whenSeveralPartsWereNotChecked(@TempDir Path tmp) throws Exception {
        aMapThatValidates(tmp);
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true)))
                .thenReturn("{\"resourceType\":\"Bundle\"}");
        whenTheEngineValidates()
                .thenReturn(List.of())
                .thenReturn(List.of(profileNotFound("A"), profileNotFound("A"), profileNotFound("B")));

        RunResult run = service.run(source.toString(), data.toString(), out.toString());

        assertThat(run.resultReport().reason()).contains("Profile A not found (and 1 more)");
    }

    private static ValidationMessage profileNotFound(String profile) {
        return new ValidationMessage()
                .setLevel(ValidationMessage.IssueSeverity.WARNING)
                .setLocation("Bundle.entry[0].resource.meta.profile[0]")
                .setMessage("Profile " + profile + " not found")
                .setMessageId("VALIDATION_VAL_PROFILE_UNKNOWN_NOT_POLICY");
    }

    @Test
    void run_reportsAnEngineError_asATransformationError(@TempDir Path tmp) throws Exception {
        // #296: matchbox-engine refuses some maps with a bare java.lang.Error ("Cannot set property X on Y"). It is
        // the map's error, so it is a "transformation" problem (ADR 0008), and its text goes to the result file.
        aMapThatValidates(tmp);
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true)))
                .thenThrow(new Error("Cannot set property not_a_column on omop-person"));

        assertThatThrownBy(() -> service.run(source.toString(), data.toString(), out.toString()))
                .isInstanceOf(TransformationError.class)
                .hasMessage("Cannot set property not_a_column on omop-person");
        try (var files = Files.list(out)) {
            Path result = files.filter(f -> f.toString().endsWith("_result.json"))
                    .findFirst()
                    .orElseThrow();
            assertThat(Files.readString(result)).contains("Cannot set property not_a_column on omop-person");
        }
    }

    @Test
    void run_keepsTheEnginesFailure_whenTheLookupOfTheDefinitionsFailsToo(@TempDir Path tmp) throws Exception {
        aMapThatValidates(tmp);
        StructureMap map = new StructureMap().setUrl(MAP_URL);
        map.addStructure().setUrl("http://example.org/A").setMode(StructureMap.StructureMapModelMode.SOURCE);
        when(engine.parseMap(anyString())).thenReturn(map);
        SimpleWorkerContext context = mock(SimpleWorkerContext.class);
        when(engine.getContext()).thenReturn(context);
        when(context.fetchResource(StructureDefinition.class, "http://example.org/A"))
                .thenThrow(new FHIRException("lookup failed"));
        FHIRException failure = new FHIRException("no source");
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true))).thenThrow(failure);

        assertThatThrownBy(() -> service.run(source.toString(), data.toString(), out.toString()))
                .isInstanceOf(TransformationError.class)
                .hasMessage("no source")
                .hasCause(failure);
        assertThat(failure.getSuppressed()).singleElement().hasToString(new FHIRException("lookup failed").toString());
    }

    @Test
    void run_letsAVirtualMachineErrorThrough_asAServerFailure(@TempDir Path tmp) throws Exception {
        // An exhausted JVM is the server's failure, not the map's: it stays "internal" (ADR 0008, #296)
        aMapThatValidates(tmp);
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true))).thenThrow(new StackOverflowError());

        assertThatThrownBy(() -> service.run(source.toString(), data.toString(), out.toString()))
                .isInstanceOf(StackOverflowError.class);
    }

    @Test
    void run_letsALinkageErrorThrough_asAServerFailure(@TempDir Path tmp) throws Exception {
        // A class missing from the classpath is the server's failure, not the map's (ADR 0008, #296)
        aMapThatValidates(tmp);
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true)))
                .thenThrow(new NoClassDefFoundError("org/hl7/fhir/Missing"));

        assertThatThrownBy(() -> service.run(source.toString(), data.toString(), out.toString()))
                .isInstanceOf(NoClassDefFoundError.class);
    }

    @Test
    void run_letsAnAssertionErrorThrough_asAServerFailure(@TempDir Path tmp) throws Exception {
        // A broken assertion inside the engine is a bug of the server, not of the map (ADR 0008, #296)
        aMapThatValidates(tmp);
        when(engine.transform(anyString(), eq(true), eq(MAP_URL), eq(true)))
                .thenThrow(new AssertionError("unexpected state"));

        assertThatThrownBy(() -> service.run(source.toString(), data.toString(), out.toString()))
                .isInstanceOf(AssertionError.class);
    }

    // The service validates a map against its resource type only: no profile
    private OngoingStubbing<List<ValidationMessage>> whenTheEngineValidates() throws Exception {
        return when(engine.validate(any(FhirFormat.class), any(InputStream.class), isNull(String.class)));
    }

    // The engine reports the finding on every map it validates
    private void engineFinds(ValidationMessage finding) throws Exception {
        whenTheEngineValidates().thenReturn(List.of(finding));
    }

    // A map the engine parses and validates without findings, with its data and output folder
    private void aMapThatValidates(Path tmp) throws Exception {
        source = Files.writeString(tmp.resolve("map.fml"), "map");
        data = Files.writeString(tmp.resolve("input.json"), "{}");
        out = tmp.resolve("out");
        when(engine.parseMap(anyString())).thenReturn(new StructureMap().setUrl(MAP_URL));
        when(engine.getContext()).thenReturn(mock(SimpleWorkerContext.class));
    }

    @Test
    void aParseStartedDuringAnotherParse_waitsForItToEnd(@TempDir Path tmp) throws Exception {
        // Parsing registers the map, so it writes to the engine: two parses never run on it at once (ADR 0011)
        Path source = Files.writeString(tmp.resolve("map.fml"), "map");
        CountDownLatch firstParseStarted = new CountDownLatch(1);
        CountDownLatch endFirstParse = new CountDownLatch(1);
        AtomicInteger parsesStarted = new AtomicInteger();
        when(engine.getContext()).thenReturn(mock(SimpleWorkerContext.class));
        when(engine.parseMap(anyString())).thenAnswer(invocation -> {
            if (parsesStarted.incrementAndGet() == 1) {
                firstParseStarted.countDown();
                endFirstParse.await();
            }
            return new StructureMap().setUrl("http://example.org/map");
        });
        ExecutorService threads = Executors.newFixedThreadPool(2);
        try {
            Future<StructureMap> first = threads.submit(() -> service.parse(source.toString()));
            firstParseStarted.await();
            Future<StructureMap> second = threads.submit(() -> service.parse(source.toString()));

            Thread.sleep(300);
            assertThat(second).isNotDone();
            assertThat(parsesStarted).hasValue(1);

            endFirstParse.countDown();
            assertThat(first.get(5, TimeUnit.SECONDS)).isNotNull();
            assertThat(second.get(5, TimeUnit.SECONDS)).isNotNull();
            assertThat(parsesStarted).hasValue(2);
        } finally {
            threads.shutdownNow();
        }
    }

    @Test
    void parse_doesNotReportAnEngineCrash_asAnFmlSyntaxError(@TempDir Path tmp) throws Exception {
        // Only the FML parser's FHIRException says something about the map; anything else is a failure of the server
        Path source = Files.writeString(tmp.resolve("map.fml"), "map \"x\" = \"x\"");
        when(engine.parseMap(anyString())).thenThrow(new IllegalStateException("/home/alice/secret"));

        assertThatThrownBy(() -> service.parse(source.toString())).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void parse_reportsAnEngineReadFailure_asAnUncheckedIOException(@TempDir Path tmp) throws Exception {
        // Not a map error: the controller answers it as "internal" (ADR 0008)
        Path source = Files.writeString(tmp.resolve("map.fml"), "map \"x\" = \"x\"");
        IOException readFailure = new IOException("cannot read an imported resource");
        when(engine.parseMap(anyString())).thenThrow(readFailure);

        assertThatThrownBy(() -> service.parse(source.toString()))
                .isInstanceOf(UncheckedIOException.class)
                .hasCause(readFailure);
    }

    @Test
    void parse_reportsAParserRejectionWithoutPosition_asAnFmlSyntaxError(@TempDir Path tmp) throws Exception {
        Path source = Files.writeString(tmp.resolve("map.fml"), "map \"x\" = \"x\"");
        when(engine.parseMap(anyString())).thenThrow(new FHIRException("Unknown group"));

        assertThatThrownBy(() -> service.parse(source.toString())).isInstanceOfSatisfying(ParsingError.class, error -> {
            assertThat(error.getDetail()).isEqualTo("Unknown group");
            assertThat(error.getLine()).isNull();
        });
    }

    @Test
    void run_wrapsAValidationEngineFailureInValidationError(@TempDir Path tmp) throws Exception {
        aMapThatValidates(tmp);
        whenTheEngineValidates().thenThrow(new FHIRException("boom"));

        assertThatThrownBy(() -> service.run(source.toString(), data.toString(), out.toString()))
                .isInstanceOf(ValidationError.class)
                .hasRootCauseMessage("boom"); // #288: the engine's exception reaches the log
    }
}

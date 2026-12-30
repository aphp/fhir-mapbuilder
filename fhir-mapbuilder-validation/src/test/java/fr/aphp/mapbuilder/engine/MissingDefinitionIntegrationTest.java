package fr.aphp.mapbuilder.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import fr.aphp.mapbuilder.core.FhirPathEvaluations;
import fr.aphp.mapbuilder.core.FhirPathJson;
import fr.aphp.mapbuilder.core.FhirPathRequest;
import fr.aphp.mapbuilder.core.RunResult;
import fr.aphp.mapbuilder.core.ValidationRuns;
import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.MissingDefinition;
import fr.aphp.mapbuilder.core.model.TransformationError;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The structures of a map that are not in the loaded packages (#377), on a real, offline R4 engine. */
class MissingDefinitionIntegrationTest {

    private static final String PATIENT = "http://hl7.org/fhir/StructureDefinition/Patient";
    private static final String ABSENT = "http://example.org/StructureDefinition/Absent";
    private static final String ABSENT_TOO = "http://example.org/StructureDefinition/AbsentToo";
    private static final String COPY_ID = "src.id as i -> tgt.id = i \"id\";";
    // The engine refuses it: a Patient has no such property
    private static final String BROKEN = "src.id as i -> tgt.nothing = i \"broken\";";

    private static ValidationRuns runs;

    @TempDir
    Path tmp;

    @BeforeAll
    static void startTheEngine() {
        runs = TestEngines.runs(TestEngines.r4());
    }

    @Test
    void anAbsentFirstSource_isNamed_andTheEnginesTextStaysInTheResultFile() throws Exception {
        DefinitionMissingError error = missing(COPY_ID, uses(ABSENT, "source"), uses(PATIENT, "target"));

        assertThat(error).hasMessage("StructureDefinition " + ABSENT + " is not in the loaded packages.");
        assertThat(error.getMissingDefinitions()).containsExactly(new MissingDefinition(ABSENT, "source"));
        assertThat(error.getCause()).hasMessageContaining(ABSENT);
        assertThat(resultFile()).contains("Error during transformation process: " + error.getCause());
    }

    @Test
    void anAbsentFirstTarget_comesFirst_beforeTheOtherAbsentDefinitions() throws Exception {
        DefinitionMissingError error =
                missing(COPY_ID, uses(PATIENT, "source"), uses(ABSENT_TOO, "source"), uses(ABSENT, "target"));

        assertThat(error).hasMessageContaining(ABSENT + " ");
        assertThat(error.getMissingDefinitions())
                .containsExactly(new MissingDefinition(ABSENT, "target"), new MissingDefinition(ABSENT_TOO, "source"));
    }

    @Test
    void theSourceComesFirst_whenTheFirstSourceAndTheFirstTargetAreAbsent() throws Exception {
        DefinitionMissingError error = missing(COPY_ID, uses(ABSENT_TOO, "target"), uses(ABSENT, "source"));

        assertThat(error.getMissingDefinitions())
                .containsExactly(new MissingDefinition(ABSENT, "source"), new MissingDefinition(ABSENT_TOO, "target"));
    }

    @Test
    void aMapThatLacksAnotherDefinition_stillRuns() throws Exception {
        RunResult run = run(COPY_ID, uses(PATIENT, "source"), uses(PATIENT, "target"), uses(ABSENT, "source"));

        assertThat(run.transformationResult()).contains("pat1");
    }

    @Test
    void aMapThatLacksAnotherDefinition_keepsTheEnginesError_whenItFails() {
        TransformationError error = catchThrowableOfType(
                TransformationError.class,
                () -> run(BROKEN, uses(PATIENT, "source"), uses(PATIENT, "target"), uses(ABSENT, "target")));

        assertThat(error).isNotNull().hasMessageNotContaining(ABSENT);
    }

    @Test
    void aFhirPathEvaluation_namesTheLogicalModelOfItsData_andWorksOnceThePackageIsLoaded() throws Exception {
        Path corpus = Path.of("src", "test", "resources", "reference-corpus").toAbsolutePath();
        EngineHolder fresh = TestEngines.r4();
        FhirPathEvaluations evaluations = new FhirPathEvaluations(fresh);
        FhirPathRequest request = new FhirPathRequest(
                "patient.nom",
                corpus.resolve("inputs/test-ehr-Dupont-Jean.json").toString(),
                corpus.resolve("maps/StructureMap-EHR2FSL.fml").toString(),
                null,
                Map.of());

        assertThatThrownBy(() -> evaluations.evaluate(request))
                .isInstanceOfSatisfying(
                        DefinitionMissingError.class,
                        error -> assertThat(error.getMissingDefinitions())
                                .containsExactly(new MissingDefinition("ehr", "source")));

        fresh.loadPackage(corpus.resolve("packages/aphp.fhir.fr.dm.tgz").toString());
        assertThat(FhirPathJson.of(evaluations.evaluate(request))).contains("Dupont");
    }

    private DefinitionMissingError missing(String rule, String... uses) {
        DefinitionMissingError error = catchThrowableOfType(DefinitionMissingError.class, () -> run(rule, uses));
        assertThat(error).isNotNull();
        return error;
    }

    private static String uses(String url, String mode) {
        return "uses \"" + url + "\" as " + mode + "\n";
    }

    private RunResult run(String rule, String... uses) throws Exception {
        String fml = "map \"http://example.org/StructureMap/missing\" = \"missing\"\n\n" + String.join("", uses)
                + "\ngroup main(source src, target tgt) {\n  " + rule + "\n}\n";
        Path map = Files.writeString(tmp.resolve("map.fml"), fml);
        Path data = Files.writeString(tmp.resolve("data.json"), "{\"resourceType\":\"Patient\",\"id\":\"pat1\"}");
        return runs.run(map.toString(), data.toString(), tmp.resolve("out").toString());
    }

    private String resultFile() throws IOException {
        try (Stream<Path> files = Files.list(tmp.resolve("out"))) {
            return Files.readString(files.filter(file -> file.toString().endsWith("_result.json"))
                    .findFirst()
                    .orElseThrow());
        }
    }
}

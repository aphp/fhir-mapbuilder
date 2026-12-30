package fr.aphp.mapbuilder.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.spy;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import com.jayway.jsonpath.JsonPath;
import fr.aphp.mapbuilder.core.ResultReport;
import fr.aphp.mapbuilder.core.RunResult;
import fr.aphp.mapbuilder.core.model.TransformationError;
import fr.aphp.mapbuilder.engine.EngineFactory;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.packages.TestPackages;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.hl7.fhir.exceptions.FHIRException;
import org.hl7.fhir.model.utilities.formats.FhirFormat;
import org.hl7.fhir.utilities.validation.ValidationMessage;
import org.hl7.fhir.utilities.validation.ValidationMessage.IssueSeverity;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.io.TempDir;

/**
 * The result report of a validation run (#375), on a real, offline R4 engine: the validator's findings on the
 * transformation result, and how much of the result could be checked.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ResultReportIntegrationTest {

    private static final String MAP = """
            map "http://aphp.fr/fhir/StructureMap/result-report" = "result-report"

            uses "http://hl7.org/fhir/StructureDefinition/Patient" alias PatientSrc as source
            uses "http://hl7.org/fhir/StructureDefinition/Patient" alias PatientTgt as target

            group main(source src : PatientSrc, target tgt : PatientTgt) {
              src.id as s -> tgt.id = s "id";
              %s
            }
            """;

    private MatchboxEngine engine;

    @TempDir
    Path tmp;

    @BeforeAll
    void setUp() {
        engine = EngineFactory.r4().newEngine();
    }

    @Test
    void aConformingResult_isChecked_withoutErrors() throws Exception {
        RunResult run = run(engine, "src.gender as g -> tgt.gender = g \"gender\";");

        assertThat(run.resultReport().status()).isEqualTo(ResultReport.Status.CHECKED);
        assertThat(run.resultReport().reason()).isEmpty();
        assertThat(errors(run)).isEmpty();
        String file = Files.readString(run.resultReportFile());
        assertThat(run.resultReportFile())
                .hasFileName(run.resultFile().getFileName().toString().replace("_result.json", "_result-report.json"));
        assertThat((String) JsonPath.read(file, "$.status")).isEqualTo("checked");
        assertThat((List<?>) JsonPath.read(file, "$.findings"))
                .hasSameSizeAs(run.resultReport().findings());
        assertThat(file).doesNotContain("\"reason\"");
    }

    @Test
    void aResultThatBreaksItsType_isChecked_andItsErrorsStayOutOfTheQualityReport() throws Exception {
        RunResult run = run(engine, "src -> tgt.gender = 'not-a-gender' \"gender\";");

        assertThat(run.resultReport().status()).isEqualTo(ResultReport.Status.CHECKED);
        assertThat(errors(run)).extracting(ValidationMessage::getLocation).containsOnly("Patient.gender");
        assertThat(run.qualityReport())
                .extracting(ValidationMessage::getLocation)
                .noneMatch(location -> location.startsWith("Patient"));
        assertThat(run.resultFile()).content().contains("not-a-gender");
    }

    @Test
    void aResultWithAnUnknownProfile_isPartiallyChecked() throws Exception {
        RunResult run = run(
                engine,
                "src -> tgt.meta as meta then { src -> meta.profile = 'http://example.org/none' \"p\"; } \"m\";");

        assertThat(run.resultReport().status()).isEqualTo(ResultReport.Status.PARTIALLY_CHECKED);
        assertThat(run.resultReport().reason())
                .hasValueSatisfying(reason -> assertThat(reason).contains("http://example.org/none"));
        String file = Files.readString(run.resultReportFile());
        assertThat((String) JsonPath.read(file, "$.status")).isEqualTo("partially-checked");
        assertThat((String) JsonPath.read(file, "$.reason"))
                .isEqualTo(run.resultReport().reason().orElseThrow());
    }

    @Test
    void aBundleWithAnEntryOfUnknownType_isPartiallyChecked() throws Exception {
        RunResult run = runGiving("""
                {"resourceType":"Bundle","type":"collection","entry":[
                  {"fullUrl":"http://example.org/x/1","resource":{"resourceType":"no-such-type","id":"1"}}]}""");

        assertThat(run.resultReport().status()).isEqualTo(ResultReport.Status.PARTIALLY_CHECKED);
        assertThat(run.resultReport().reason())
                .hasValueSatisfying(reason -> assertThat(reason).contains("no-such-type"));
    }

    @Test
    void aResultOfUnknownType_isNotChecked_andTheRunSucceeds() throws Exception {
        for (String type : List.of("no-such-type", "http://example.org/fhir/StructureDefinition/no-such-type")) {
            RunResult run = runGiving("{\"resourceType\":\"" + type + "\"}");

            assertThat(run.resultReport().status()).as(type).isEqualTo(ResultReport.Status.NOT_CHECKED);
            assertThat(run.resultReport().reason())
                    .hasValueSatisfying(reason -> assertThat(reason).contains("no-such-type"));
            assertThat(run.resultFile()).content().contains("no-such-type");
            assertThat((String) JsonPath.read(Files.readString(run.resultReportFile()), "$.status"))
                    .isEqualTo("not-checked");
        }
    }

    @Test
    void aResultWithoutAType_isNotChecked() throws Exception {
        RunResult run = runGiving("{\"gender\":\"female\"}");

        assertThat(run.resultReport().status()).isEqualTo(ResultReport.Status.NOT_CHECKED);
        assertThat(run.resultReport().reason())
                .hasValueSatisfying(reason -> assertThat(reason).contains("resourceType"));
    }

    @Test
    void aValidatorThatFailsOnTheResult_leavesItNotChecked_andTheRunSucceeds() throws Exception {
        MatchboxEngine spied = spy(engine);
        // The real validator on the map, then a failure on the result
        doCallRealMethod()
                .doThrow(new FHIRException("boom"))
                .when(spied)
                .validate(any(FhirFormat.class), any(InputStream.class), isNull(String.class));

        RunResult run = run(spied, "");

        assertThat(run.resultFile()).content().contains("\"p1\"");
        assertThat(run.resultReport().status()).isEqualTo(ResultReport.Status.NOT_CHECKED);
        assertThat((String) JsonPath.read(Files.readString(run.resultReportFile()), "$.reason"))
                .isEqualTo("The validator failed. See the validation server logs.");
    }

    @Test
    void aFailedTransformation_leavesNoResultReport() throws Exception {
        Path map = Files.writeString(tmp.resolve("map.fml"), MAP.formatted(""));
        Path data = Files.writeString(tmp.resolve("data.json"), "not JSON");
        Path out = tmp.resolve("out");

        assertThatThrownBy(() -> service(engine).run(map.toString(), data.toString(), out.toString()))
                .isInstanceOf(TransformationError.class);

        try (var files = Files.list(out)) {
            assertThat(files.map(file -> file.getFileName().toString()))
                    .noneMatch(name -> name.endsWith("_result-report.json"));
        }
    }

    // The real validator on a transformation result no map of an R4 engine can give
    private RunResult runGiving(String transformationResult) throws Exception {
        MatchboxEngine spied = spy(engine);
        doReturn(transformationResult).when(spied).transform(anyString(), anyBoolean(), any(), anyBoolean());
        return run(spied, "");
    }

    private RunResult run(MatchboxEngine engine, String rule) throws Exception {
        Path map = Files.writeString(tmp.resolve("map.fml"), MAP.formatted(rule));
        Path data = Files.writeString(
                tmp.resolve("data.json"), "{\"resourceType\":\"Patient\",\"id\":\"p1\",\"gender\":\"female\"}");
        return service(engine)
                .run(map.toString(), data.toString(), tmp.resolve("out").toString());
    }

    private static MatchBoxService service(MatchboxEngine engine) {
        return new MatchBoxService(new EngineHolder(() -> engine, TestPackages.noSource()));
    }

    private static List<ValidationMessage> errors(RunResult run) {
        return run.resultReport().findings().stream()
                .filter(finding ->
                        finding.getLevel() == IssueSeverity.ERROR || finding.getLevel() == IssueSeverity.FATAL)
                .toList();
    }
}

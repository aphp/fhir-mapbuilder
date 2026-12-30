package fr.aphp.mapbuilder.core;

import static org.assertj.core.api.Assertions.assertThat;

import com.google.gson.JsonNull;
import com.google.gson.JsonPrimitive;
import fr.aphp.mapbuilder.core.FhirPathEvaluation.Item;
import fr.aphp.mapbuilder.core.model.DefinitionMissingError;
import fr.aphp.mapbuilder.core.model.FhirPathError;
import fr.aphp.mapbuilder.core.model.MissingDefinition;
import fr.aphp.mapbuilder.core.model.ParsingError;
import fr.aphp.mapbuilder.core.model.UnboundVariable;
import fr.aphp.mapbuilder.core.model.UnboundVariable.Candidate;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.hl7.fhir.r4.model.StructureMap;
import org.hl7.fhir.utilities.validation.ValidationMessage;
import org.junit.jupiter.api.Test;

class AnswerJsonTest {

    // ---- a validation run --------------------------------------------------------

    @Test
    void aRun_hasItsResultItsReportsAndItsFiles() {
        RunResult run = new RunResult(
                new StructureMap(),
                "{\"id\":\"<p1>\",\"multipleBirthInteger\":2}",
                List.of(),
                new ResultReport(ResultReport.Status.CHECKED, Optional.empty(), List.of()),
                Path.of("params.log"),
                Path.of("result.json"),
                Optional.of(Path.of("qa.json")),
                Path.of("report.json"));

        assertThat(AnswerJson.of(run))
                .isEqualTo("{\"transformationResult\":{\"id\":\"<p1>\",\"multipleBirthInteger\":2},"
                        + "\"qualityReport\":[],\"resultReport\":{\"status\":\"checked\",\"findings\":[]},"
                        + "\"paramsLogFile\":\"params.log\",\"resultFile\":\"result.json\","
                        + "\"qualityReportFile\":\"qa.json\",\"resultReportFile\":\"report.json\"}");
    }

    // The JDK's default date format changes with its locale data (JDK 20+ puts U+202F before AM): the reference
    // corpus must not depend on the JDK (#297)
    @Test
    void theFindings_haveIsoDates_andNoHtmlEscaping_inTheFilesAsInTheAnswer() {
        List<ValidationMessage> findings =
                List.of(new ValidationMessage().setMessage("a<b> & c").setRuleDate("2023-03-01"));
        String file = AnswerJson.of(findings);

        assertThat(file).startsWith("[{").contains("\"message\":\"a<b> & c\"").contains("\"ruleDate\":\"2023-03-01\"");
        assertThat(AnswerJson.of(new ResultReport(ResultReport.Status.CHECKED, Optional.of("why"), findings)))
                .isEqualTo("{\"status\":\"checked\",\"reason\":\"why\",\"findings\":" + file + "}");
    }

    // ---- a FHIRPath evaluation ---------------------------------------------------

    @Test
    void theItemsAndTheVariables_keepTheirOrder_andLeaveOutWhatTheyDoNotHave() {
        Map<String, Item> variables = new LinkedHashMap<>();
        variables.put("z", new Item("HumanName", "Patient.name[0]", null));
        variables.put("a", new Item("string", null, new JsonPrimitive("<x>")));
        FhirPathEvaluation evaluation = new FhirPathEvaluation(
                List.of(
                        new Item("string", "Patient.name[0].family", JsonNull.INSTANCE),
                        new Item("integer", null, new JsonPrimitive(2))),
                variables,
                "It does not parse.");

        assertThat(AnswerJson.of(evaluation))
                .isEqualTo("{\"items\":[{\"type\":\"string\",\"path\":\"Patient.name[0].family\",\"value\":null},"
                        + "{\"type\":\"integer\",\"value\":2}],"
                        + "\"variables\":{\"z\":{\"type\":\"HumanName\",\"path\":\"Patient.name[0]\"},"
                        + "\"a\":{\"type\":\"string\",\"value\":\"<x>\"}},"
                        + "\"mapNotUsed\":\"It does not parse.\"}");
    }

    @Test
    void aMapThatWasUsed_isNotMentioned() {
        assertThat(AnswerJson.of(new FhirPathEvaluation(List.of(), Map.of(), null)))
                .isEqualTo("{\"items\":[],\"variables\":{}}");
    }

    // ---- a package load ----------------------------------------------------------

    @Test
    void thePackages_areWrittenAsIdAndVersion() {
        PackageLoad load = new PackageLoad(
                List.of(new PackageId("my.ig", "0.1.0"), new PackageId("fr.core", "2.1.0")),
                List.of(new MissingPackage(new PackageId("aphp.edsh", "dev"), "Isn't <there>.")));

        assertThat(AnswerJson.of(load))
                .isEqualTo("{\"loaded\":[\"my.ig#0.1.0\",\"fr.core#2.1.0\"],"
                        + "\"missing\":[{\"package\":\"aphp.edsh#dev\",\"reason\":\"Isn't <there>.\"}]}");
    }

    // ---- a problem ---------------------------------------------------------------

    @Test
    void aProblem_hasItsTypeTitleStatusAndDetail_andNothingItDoesNotHave() {
        assertThat(AnswerJson.of(ValidationServerProblem.tokenRejected()))
                .isEqualTo("{\"type\":\"urn:fhir-mapbuilder:problem:token-rejected\","
                        + "\"title\":\"API token rejected\",\"status\":401,"
                        + "\"detail\":\"The API token does not match the validation server's.\"}");
    }

    @Test
    void aSyntaxProblem_hasItsPosition() {
        assertThat(AnswerJson.of(ValidationServerProblem.of(new ParsingError("m", "d", 7, 18, null))))
                .endsWith("\"detail\":\"d\",\"line\":7,\"column\":18}");
    }

    @Test
    void theUnboundVariables_haveTheirCandidates_orTheReasonWhyTheyHaveNone() {
        FhirPathError error = new FhirPathError(
                List.of(
                        new UnboundVariable(
                                "nom",
                                List.of(
                                        new Candidate("Dupont", "HumanName", "Patient.name[0]", null),
                                        new Candidate("7", "integer", null, "7")),
                                null),
                        new UnboundVariable("tgt", List.of(), UnboundVariable.Reason.PRODUCED_BY_MAP),
                        UnboundVariable.withoutMap("x")),
                "Write its type.",
                "It does not parse.");

        assertThat(AnswerJson.of(ValidationServerProblem.of(error)))
                .endsWith("\"unboundVariables\":[\"nom\",\"tgt\",\"x\"],\"candidates\":{"
                        + "\"nom\":{\"elements\":["
                        + "{\"label\":\"Dupont\",\"type\":\"HumanName\",\"path\":\"Patient.name[0]\"},"
                        + "{\"label\":\"7\",\"type\":\"integer\",\"value\":\"7\"}]},"
                        + "\"tgt\":{\"elements\":[],\"reason\":\"produced-by-map\"}},"
                        + "\"suggestion\":\"Write its type.\",\"mapNotUsed\":\"It does not parse.\"}");
    }

    @Test
    void theMissingDefinitions_keepTheirOrder() {
        DefinitionMissingError error = new DefinitionMissingError(
                List.of(new MissingDefinition("urn:b", "target"), new MissingDefinition("urn:a", "source")), null);

        assertThat(AnswerJson.of(ValidationServerProblem.of(error)))
                .endsWith("\"missingDefinitions\":[{\"url\":\"urn:b\",\"mode\":\"target\"},"
                        + "{\"url\":\"urn:a\",\"mode\":\"source\"}]}");
    }
}

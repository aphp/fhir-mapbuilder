package fr.aphp.mapbuilder.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.google.gson.Gson;
import fr.aphp.mapbuilder.engine.EngineFactory;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.packages.TestPackages;
import fr.aphp.mapbuilder.service.MatchBoxService;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * A FHIRPath evaluation (#376) over REST, on a real, offline R4 engine that holds the IG packages of the reference
 * corpus, without their dependencies.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class FhirPathEvaluationIntegrationTest {

    private static final Path CORPUS = Path.of("src", "test", "resources", "reference-corpus");

    private static final String PATIENT = """
            {"resourceType":"Patient","id":"p1","active":true,
             "name":[{"family":"A, B","given":["X","Y"]},{"family":"C"}],
             "birthDate":"1965-09-21","multipleBirthInteger":2}""";

    private static final String BUNDLE = """
            {"resourceType":"Bundle","type":"collection","entry":[
              {"fullUrl":"http://example.org/Patient/p1","resource":%s},
              {"fullUrl":"http://example.org/Observation/o1","resource":{"resourceType":"Observation","id":"o1",
               "status":"final","code":{"text":"c"},"subject":{"reference":"Patient/p1"},
               "valueQuantity":{"value":1.50,"unit":"mg"}}}]}""".formatted(PATIENT);

    private EngineHolder holder;
    private MockMvc mockMvc;

    @TempDir
    Path tmp;

    @BeforeAll
    void setUp() throws Exception {
        holder = new EngineHolder(EngineFactory.r4(), TestPackages.noSource());
        for (String ig : new String[] {"aphp.fhir.fr.dm.tgz", "aphp.fhir.fr.edsh.tgz"}) {
            try (InputStream tgz =
                    Files.newInputStream(CORPUS.resolve("packages").resolve(ig))) {
                holder.withEngine(engine -> {
                    engine.loadPackage(tgz);
                    return null;
                });
            }
        }
        mockMvc = MockMvcBuilders.standaloneSetup(new MatchBoxController(new MatchBoxService(holder)))
                .setControllerAdvice(new ValidationServerProblems())
                .build();
    }

    // ---- items -------------------------------------------------------------------

    @Test
    void severalItems_haveTheirTypePathAndValue() throws Exception {
        evaluate(PATIENT, "name.family")
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.items", hasSize(2)))
                .andExpect(jsonPath("$.items[0].type").value("string"))
                .andExpect(jsonPath("$.items[0].path").value("Patient.name[0].family"))
                .andExpect(jsonPath("$.items[0].value").value("A, B"))
                .andExpect(jsonPath("$.items[1].path").value("Patient.name[1].family"))
                .andExpect(jsonPath("$.items[1].value").value("C"));
    }

    @Test
    void nothingFound_isAnEmptyList() throws Exception {
        evaluate(PATIENT, "name.where(family = 'Z')")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isArray())
                .andExpect(jsonPath("$.items").isEmpty());
    }

    @Test
    void anEmptyString_isOneItem() throws Exception {
        evaluate(PATIENT, "''")
                .andExpect(jsonPath("$.items", hasSize(1)))
                .andExpect(jsonPath("$.items[0].type").value("string"))
                .andExpect(jsonPath("$.items[0].value").value(""));
    }

    @Test
    void aComputedValue_hasNoPath_andKeepsItsJsonType() throws Exception {
        evaluate(PATIENT, "name.count()")
                .andExpect(jsonPath("$.items[0].type").value("integer"))
                .andExpect(jsonPath("$.items[0].value").value(2))
                .andExpect(jsonPath("$.items[0].path").doesNotExist());
        evaluate(PATIENT, "active").andExpect(jsonPath("$.items[0].value").value(true));
        evaluate(PATIENT, "multipleBirth")
                .andExpect(jsonPath("$.items[0].value").value(2));
    }

    @Test
    void aComplexElement_isItsFullJson() throws Exception {
        evaluate(PATIENT, "name[0]")
                .andExpect(jsonPath("$.items[0].type").value("HumanName"))
                .andExpect(jsonPath("$.items[0].path").value("Patient.name[0]"))
                .andExpect(content().json("""
                        {"items":[{"value":{"family":"A, B","given":["X","Y"]}}]}"""))
                .andExpect(jsonPath("$.items[0].value.resourceType").doesNotExist());
        evaluate(BUNDLE, "entry[1].resource")
                .andExpect(jsonPath("$.items[0].type").value("Observation"))
                .andExpect(jsonPath("$.items[0].path").value("Bundle.entry[1].resource"))
                .andExpect(jsonPath("$.items[0].value.resourceType").value("Observation"))
                .andExpect(content().string(containsString("1.50")));
    }

    @Test
    void aComputedComplexValue_isItsJson() throws Exception {
        evaluate(PATIENT, "4 'mg'")
                .andExpect(jsonPath("$.items[0].type").value("Quantity"))
                .andExpect(jsonPath("$.items[0].value.value").value(4))
                .andExpect(jsonPath("$.items[0].value.code").value("mg"));
        evaluate(PATIENT, "birthDate.type()")
                .andExpect(jsonPath("$.items[0].value.name").value("date"));
    }

    @Test
    void resolve_findsAResourceOfTheBundle() throws Exception {
        evaluate(BUNDLE, "entry.resource.ofType(Observation).subject.resolve().birthDate")
                .andExpect(jsonPath("$.items[0].value").value("1965-09-21"));
    }

    @Test
    void conformsTo_checksAProfileOfTheLoadedPackage_asMatchboxDoes() throws Exception {
        String minimal = "{\"resourceType\":\"Patient\",\"id\":\"p\"}";
        String invalid = "{\"resourceType\":\"Patient\",\"id\":\"p\",\"birthDate\":\"not-a-date\"}";
        String expression =
                "conformsTo('https://aphp.github.io/IG-FHIR-EDSH-SOCLE-COMMUN/StructureDefinition/edsh-patient')";

        evaluate(minimal, expression).andExpect(jsonPath("$.items[0].value").value(true));
        evaluate(invalid, expression).andExpect(jsonPath("$.items[0].value").value(false));
        for (String patient : new String[] {minimal, invalid, PATIENT}) {
            String matchbox = holder.withEngine(engine -> engine.evaluateFhirPath(patient, true, expression));
            evaluate(patient, expression).andExpect(jsonPath("$.items[0].value").value(Boolean.valueOf(matchbox)));
        }
    }

    @Test
    void aLogicalModel_canBeTheInput() throws Exception {
        evaluate(CORPUS.resolve("inputs/test-ehr-Dupont-Jean.json").toAbsolutePath(), "patient.nom", Map.of())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].value").value("Dupont"));
    }

    // ---- variables ---------------------------------------------------------------

    @ParameterizedTest
    @CsvSource({
        "string,75001,'%v.substring(0, 2)',75",
        "integer,41,'%v + 1',42",
        "decimal,1.5,'%v * 2',3.0",
        "boolean,true,'%v.not()',false",
        "date,1965-09-21,'%v = @1965-09-21',true",
        "dateTime,2025-08-30T14:00:00Z,'%v < now()',true",
        "time,14:30:00,'%v = @T14:30:00',true",
        "code,female,'%v = ''female''',true",
    })
    void aVariable_hasTheTypeTheCallerGives(String type, String value, String expression, String expected)
            throws Exception {
        String json = evaluate(PATIENT, expression, Map.of("v", Map.of("type", type, "value", value)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(1)))
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(json).containsPattern("\"value\":\"?" + expected.replace(".", "\\."));
    }

    @Test
    void aVariableWithoutType_isAString() throws Exception {
        evaluate(PATIENT, "%zip", Map.of("zip", Map.of("value", "75001")))
                .andExpect(jsonPath("$.items[0].type").value("string"))
                .andExpect(jsonPath("$.items[0].value").value("75001"));
    }

    @Test
    void variablesWithoutValue_areAllNamed_evenInsideArguments() throws Exception {
        expectFhirPathProblem(evaluate(
                        PATIENT,
                        "name.where(family = %fam and given.exists($this = iif(true, %given, 'x'))) | %fam | %known",
                        Map.of("known", Map.of("value", "k"))))
                .andExpect(jsonPath("$.unboundVariables", contains("fam", "given")))
                .andExpect(jsonPath("$.detail", containsString("%fam")))
                .andExpect(jsonPath("$.detail", containsString("%given")));
        expectFhirPathProblem(evaluate(PATIENT, "'a' + %x + (%y).toString() + %`z z`"))
                .andExpect(jsonPath("$.unboundVariables", containsInAnyOrder("x", "y", "z z")));
    }

    @Test
    void aDelimitedName_isAVariableToo() throws Exception {
        evaluate(PATIENT, "%`z z`", Map.of("z z", Map.of("value", "k")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].value").value("k"));
    }

    @Test
    void aVariableTheExpressionDefines_needsNoValue() throws Exception {
        evaluate(PATIENT, "defineVariable('n', name.count()).select(%n)")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].value").value(2));
    }

    @ParameterizedTest
    @ValueSource(strings = {"%resource.id", "%rootResource.id", "%context.id", "%ucum", "%sct", "%loinc", "%`vs-x`"})
    void aStandardConstant_needsNoValue(String expression) throws Exception {
        evaluate(PATIENT, expression).andExpect(status().isOk()).andExpect(jsonPath("$.items", hasSize(1)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"resource", "context", "ucum", "ext-x"})
    void aStandardConstant_cannotBeRedefined(String name) throws Exception {
        expectFhirPathProblem(evaluate(PATIENT, "id", Map.of(name, Map.of("value", "x"))))
                .andExpect(jsonPath("$.detail", containsString("%" + name)))
                .andExpect(jsonPath("$.unboundVariables").doesNotExist());
    }

    @ParameterizedTest
    @CsvSource({
        "integer,abc",
        "integer,99999999999",
        "decimal,'1,5'",
        "boolean,yes",
        "date,21/09/1965",
        "date,1965-13-45",
        "dateTime,hier",
        "time,25:00:00",
        "code,' a'",
        "HumanName,Dupont",
    })
    void aValueThatDoesNotFitItsType_isRefused_namingTheVariable(String type, String value) throws Exception {
        expectFhirPathProblem(evaluate(PATIENT, "%v", Map.of("v", Map.of("type", type, "value", value))))
                .andExpect(jsonPath("$.detail", containsString("%v")))
                .andExpect(jsonPath("$.detail", containsString(type)));
    }

    // ---- problems ----------------------------------------------------------------

    @Test
    void aSyntaxError_hasItsPositionInTheExpression() throws Exception {
        expectFhirPathProblem(evaluate(PATIENT, "name.nofunc()"))
                .andExpect(jsonPath("$.detail").value("The name nofunc is not a known function name"))
                .andExpect(jsonPath("$.line").value(1))
                .andExpect(jsonPath("$.column").value(13));
    }

    @ParameterizedTest
    @ValueSource(strings = {"(1 | 2 | 3).single()", "conformsTo('http://example.org/none')"})
    void aFailedEvaluation_isAFhirPathProblem_withoutPosition(String expression) throws Exception {
        expectFhirPathProblem(evaluate(PATIENT, expression))
                .andExpect(jsonPath("$.detail").isNotEmpty())
                .andExpect(jsonPath("$.line").doesNotExist());
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "nope",
                "",
                "[]",
                "{\"resourceType\":\"Patient\",",
                "{\"city\":\"Paris\"}",
                "{\"resourceType\":1}",
                "{\"resourceType\":\"Patient\",\"contained\":[{\"resourceType\":\"NoSuchModel\"}]}"
            })
    void aDataFileTheEngineCannotParse_isADataInvalidProblem(String data) throws Exception {
        evaluate(data, "id")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:fhir-mapbuilder:problem:data-invalid"))
                .andExpect(jsonPath("$.detail").isNotEmpty());
    }

    @ParameterizedTest
    @ValueSource(strings = {"NoSuchModel", "http://example.org/StructureDefinition/NoSuchModel"})
    void aDataFileOfAnUnknownType_isADefinitionMissingProblem(String type) throws Exception {
        evaluate("{\"resourceType\":\"" + type + "\",\"id\":\"x\"}", "id")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:fhir-mapbuilder:problem:definition-missing"))
                .andExpect(
                        jsonPath("$.detail").value("StructureDefinition " + type + " is not in the loaded packages."))
                .andExpect(jsonPath("$.missingDefinitions", hasSize(1)))
                .andExpect(jsonPath("$.missingDefinitions[0].url").value(type))
                .andExpect(jsonPath("$.missingDefinitions[0].mode").value("source"));
    }

    @Test
    void aMissingDataFile_isAFileUnreadableProblem() throws Exception {
        evaluate(tmp.resolve("absent.json"), "id", Map.of())
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.type").value("urn:fhir-mapbuilder:problem:file-unreadable"));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{\"data\":\"x.json\"}",
                "{\"expression\":\"id\"}",
                "{\"expression\":\"id\",\"data\":\"x.json\",\"variables\":{\"v\":null}}",
                "{\"expression\":\"id\",\"data\":\"x.json\",\"variables\":{\"v\":{\"type\":\"string\"}}}"
            })
    void anIncompleteRequest_isABadRequest(String body) throws Exception {
        mockMvc.perform(post("/api/matchbox/evaluateFhirPath")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isBadRequest());
    }

    // ---- side effects ------------------------------------------------------------

    @Test
    void theLog_holdsNeitherTheExpressionNorTheValues(CapturedOutput output) throws Exception {
        Map<String, Object> secret = Map.of("v", Map.of("value", "secretvalue"));
        evaluate(PATIENT, "%v + 'secretexpression'", secret).andExpect(status().isOk());
        evaluate(PATIENT, "'secretexpression'.trace(%v)", secret).andExpect(status().isOk());
        evaluate(PATIENT, "name.secretexpression()", secret).andExpect(status().isUnprocessableEntity());
        evaluate(PATIENT, "(%v | 'secretexpression').single()", secret).andExpect(status().isUnprocessableEntity());
        evaluate(PATIENT, "%secretexpression", secret).andExpect(status().isUnprocessableEntity());
        evaluate(PATIENT, "%v", Map.of("v", Map.of("type", "integer", "value", "secretvalue")))
                .andExpect(status().isUnprocessableEntity());

        assertThat(output.getAll()).doesNotContain("secretexpression").doesNotContain("secretvalue");
    }

    @Test
    void anEvaluation_waitsForTheEngine() throws Exception {
        CompletableFuture<Void> evaluation;
        try (EngineHolder.Hold held = holder.hold()) {
            evaluation = CompletableFuture.runAsync(() -> {
                try {
                    evaluate(PATIENT, "id").andExpect(status().isOk());
                } catch (Exception failure) {
                    throw new IllegalStateException(failure);
                }
            });
            assertThatThrownBy(() -> evaluation.get(500, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
        }
        evaluation.get(30, TimeUnit.SECONDS);
    }

    @Test
    void nothing_isWritten() throws Exception {
        evaluate(PATIENT, "id").andExpect(status().isOk());

        try (Stream<Path> files = Files.list(tmp)) {
            assertThat(files).containsExactly(tmp.resolve("data.json"));
        }
    }

    private ResultActions evaluate(String data, String expression) throws Exception {
        return evaluate(data, expression, Map.of());
    }

    private ResultActions evaluate(String data, String expression, Map<String, ?> variables) throws Exception {
        return evaluate(write(data), expression, variables);
    }

    private ResultActions evaluate(Path data, String expression, Map<String, ?> variables) throws Exception {
        String body =
                new Gson().toJson(Map.of("expression", expression, "data", data.toString(), "variables", variables));
        return mockMvc.perform(post("/api/matchbox/evaluateFhirPath")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private Path write(String data) throws IOException {
        return Files.writeString(tmp.resolve("data.json"), data);
    }

    private static ResultActions expectFhirPathProblem(ResultActions result) throws Exception {
        return result.andExpect(status().isUnprocessableEntity())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:fhir-mapbuilder:problem:fhirpath"));
    }
}

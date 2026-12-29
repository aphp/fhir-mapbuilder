package fr.aphp.mapbuilder.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.google.gson.Gson;
import fr.aphp.mapbuilder.engine.EngineFactory;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.packages.TestPackages;
import fr.aphp.mapbuilder.service.MatchBoxService;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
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

/** The variables of a FHIRPath evaluation, inferred from the map (#382), over REST on a real, offline R4 engine. */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@ExtendWith(OutputCaptureExtension.class)
class FhirPathInferenceIntegrationTest {

    private static final String PATIENT = """
            {"resourceType":"Patient","id":"p1","gender":"female",
             "name":[{"use":"official","family":"Dupont","given":["Marie","Anne"]},{"use":"maiden","family":"Durand"}],
             "contact":[{"name":{"family":"Martin"},"telecom":[{"system":"phone","value":"01"},
                                                               {"system":"email","value":"m@example.org"}]}],
             "extension":[{"url":"http://e.org/a","valueString":"text"},{"url":"http://e.org/b","valueInteger":3}]}""";

    private static final String HEADER = """
            map "http://example.org/StructureMap/test" = "test"
            uses "http://hl7.org/fhir/StructureDefinition/Patient" alias Patient as source
            uses "http://hl7.org/fhir/StructureDefinition/HumanName" alias Nom as source
            uses "http://hl7.org/fhir/StructureDefinition/Bundle" alias Bundle as target
            """;

    private EngineHolder holder;
    private MatchBoxService service;
    private MockMvc mockMvc;

    @TempDir
    Path tmp;

    @BeforeAll
    void setUp() {
        holder = new EngineHolder(EngineFactory.r4(), TestPackages.noSource());
        service = new MatchBoxService(holder);
        mockMvc = MockMvcBuilders.standaloneSetup(new MatchBoxController(service))
                .setControllerAdvice(new ValidationServerProblems())
                .build();
    }

    // ---- one or several candidates -------------------------------------------------

    @Test
    void severalElements_areProposed_andTheChoiceGivesItsOwnValue() throws Exception {
        String map = main("src.name as nom -> tgt.id = (%nom.family) \"r\";");

        proposes(infer(map, "main", "%nom.family"), "nom", "Patient.name[0]", "Patient.name[1]")
                .andExpect(jsonPath("$.unboundVariables", contains("nom")))
                .andExpect(jsonPath("$.candidates.nom.elements[0].label").value("Dupont, Marie Anne"))
                .andExpect(jsonPath("$.candidates.nom.elements[0].type").value("HumanName"))
                .andExpect(jsonPath("$.candidates.nom.reason").doesNotExist());
        infer(map, "main", "%nom.family", Map.of("nom", Map.of("path", "Patient.name[1]")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(1)))
                .andExpect(jsonPath("$.items[0].value").value("Durand"))
                .andExpect(jsonPath("$.variables.nom.path").value("Patient.name[1]"));
    }

    @Test
    void oneElement_isUsedWithoutAsking_andTheAnswerNamesIt() throws Exception {
        infer(main("src.contact as c -> tgt.id = (%c.name.family) \"r\";"), "main", "%c.name.family")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].value").value("Martin"))
                .andExpect(jsonPath("$.variables.c.type").value("BackboneElement"))
                .andExpect(jsonPath("$.variables.c.path").value("Patient.contact[0]"));
        infer(main("src.id as i -> tgt.id = i \"r\";"), "main", "%src.gender")
                .andExpect(jsonPath("$.items[0].value").value("female"))
                .andExpect(jsonPath("$.variables.src.path").value("Patient"));
    }

    @Test
    void aTextStaysPossible_insteadOfAnElement() throws Exception {
        infer(main("src.name as nom -> tgt.id = 'x' \"r\";"), "main", "%nom", Map.of("nom", Map.of("value", "typed")))
                .andExpect(jsonPath("$.items[0].value").value("typed"))
                .andExpect(jsonPath("$.variables.nom.value").value("typed"))
                .andExpect(jsonPath("$.variables.nom.path").doesNotExist());
    }

    @Test
    void aChoiceElement_isFoundByItsPath() throws Exception {
        String map = main("src.extension as e then { e.value as v -> tgt.id = 'x' \"a\"; } \"r\";");
        proposes(infer(map, "main", "%v"), "v", "Patient.extension[0].value[x]", "Patient.extension[1].value[x]");
        infer(map, "main", "%v", Map.of("v", Map.of("path", "Patient.extension[1].value[x]")))
                .andExpect(jsonPath("$.items[0].value").value(3));
    }

    @Test
    void aPathTheDataFileDoesNotHave_isRefused() throws Exception {
        infer(null, null, "%nom", Map.of("nom", Map.of("path", "Patient.name[7]")))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.detail", containsString("%nom")));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{\"path\":\"Patient.name[0]\",\"value\":\"x\"}",
                "{\"path\":\"Patient.name[0]\",\"type\":\"string\"}",
                "{}"
            })
    void aVariable_isEitherATextOrAnElement(String variable) throws Exception {
        mockMvc.perform(post("/api/matchbox/evaluateFhirPath")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expression\":\"id\",\"data\":\"x.json\",\"variables\":{\"v\":" + variable + "}}"))
                .andExpect(status().isBadRequest());
    }

    // ---- the rules are followed as the engine does ------------------------------------

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {
                // A nested rule
                "src.contact as c then { c.telecom as t -> tgt.id = 'x' \"a\"; } \"r\";"
                        + "| Patient.contact[0].telecom[0],Patient.contact[0].telecom[1]",
                // The type
                "src.extension as e then { e.value : integer as t -> tgt.id = 'x' \"a\"; } \"r\";"
                        + "| Patient.extension[1].value[x]",
                // The list modes
                "src.name first as t -> tgt.id = 'x' \"r\"; | Patient.name[0]",
                "src.name last as t -> tgt.id = 'x' \"r\"; | Patient.name[1]",
                "src.name not_first as t -> tgt.id = 'x' \"r\"; | Patient.name[1]",
                "src.name not_last as t -> tgt.id = 'x' \"r\"; | Patient.name[0]",
                // The where of an outer rule
                "src.name as n where (use = 'maiden') then { n.family as t -> tgt.id = 'x' \"a\"; } \"r\";"
                        + "| Patient.name[1].family",
                "src.name as n where (%n.use = %src.name.first().use) then { n.family as t -> tgt.id = 'x' \"a\"; } \"r\";"
                        + "| Patient.name[0].family",
                // The where comes before the list mode
                "src.name first as n where (use = 'maiden') then { n.family as t -> tgt.id = 'x' \"a\"; } \"r\";"
                        + "| Patient.name[1].family",
                // A target variable that copies or evaluates
                "src.name first as n -> tgt.id = (%n.family) as t \"r\"; | Patient.name[0].family",
                "src.name last as n -> tgt.id = n as t \"r\"; | Patient.name[1]",
                // Below a value the map makes, the data is still followed
                "src -> tgt.entry as e then { src.gender as t -> e.id = 'x' \"a\"; } \"r\"; | Patient.gender",
            })
    void theRules_areFollowed(String rules, String paths) throws Exception {
        String[] expected = paths.trim().split(",");
        ResultActions answer = infer(main(rules), "main", "%t");
        if (expected.length == 1) {
            answer.andExpect(status().isOk())
                    .andExpect(jsonPath("$.variables.t.path").value(expected[0]));
        } else {
            proposes(answer, "t", expected);
        }
    }

    @Test
    void aCalledGroup_getsTheElementsItIsCalledWith_withoutAnyType() throws Exception {
        String map = main("src.name as n then each(n, tgt) \"r\";")
                + "group each(source it, target t) { it.family as f -> t.id = f \"f\"; }";
        proposes(infer(map, "each", "%it.given"), "it", "Patient.name[0]", "Patient.name[1]");
        proposes(infer(map, "each", "%f"), "f", "Patient.name[0].family", "Patient.name[1].family");
    }

    @Test
    void aRecursiveGroup_ends() throws Exception {
        String map = main("src.name as n then loop(n, tgt) \"r\";")
                + "group loop(source it, target t) { it then loop(it, t) \"again\"; }";
        infer(map, "loop", "%it")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.unboundVariables", contains("it")))
                .andExpect(jsonPath("$.mapNotUsed", containsString("too long")));
    }

    @Test
    void aGroupThatExtendsAnother_runsItToo() throws Exception {
        String map = main("src.contact as c then child(c, tgt) \"r\";")
                + "group base(source it, target t) { it.name as n -> t.id = 'x' \"n\"; }"
                + "group child(source it, target t) extends base { it.telecom as m -> t.id = 'x' \"m\"; }";
        infer(map, "base", "%n.family").andExpect(jsonPath("$.variables.n.path").value("Patient.contact[0].name"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://example.org/StructureMap/imported", "http://example.org/StructureMap/import*"})
    void aGroupOfAnImportedMap_isFollowed(String imported) throws Exception {
        service.parse(write("imported.fml", """
                map "http://example.org/StructureMap/imported" = "imported"
                imports "http://example.org/StructureMap/test"
                group shared(source person, target t) { person.name as n then local(n, t) "n"; }
                """).toString());
        String map = HEADER + "imports \"" + imported + "\"\n"
                + "group main(source src : Patient, target tgt : Bundle) { src then shared(src, tgt) \"r\"; }"
                + "group local(source it, target t) { it.family as f -> t.id = f \"f\"; }";

        // A group of the map, called by the imported one, then the imported group itself
        proposes(infer(map, "local", "%it.family"), "it", "Patient.name[0]", "Patient.name[1]");
        proposes(infer(map, "shared", "%n.family"), "n", "Patient.name[0]", "Patient.name[1]");
    }

    @Test
    void aGroupCalledByType_getsTheElementsOfItsType() throws Exception {
        String map = main("src.name -> tgt.entry;")
                + "group names(source n : Nom, target t : Bundle) <<types>> { n.family as f -> t.id = f \"f\"; }";
        proposes(infer(map, "names", "%n.family"), "n", "Patient.name[0]", "Patient.name[1]");
    }

    @Test
    void aConstantOfTheMap_hasItsValue() throws Exception {
        String map = HEADER + "let b = %a + '!';\nlet a = 'x';\n"
                + "group main(source src : Patient, target tgt : Bundle) { src.id as i -> tgt.id = i \"r\"; }";
        infer(map, "main", "%b")
                .andExpect(jsonPath("$.items[0].value").value("x!"))
                .andExpect(jsonPath("$.variables.b.value").value("x!"));
    }

    @Test
    void severalComputedValues_areProposedWithTheirText() throws Exception {
        String map = main("src.name as n -> tgt.id = (%n.family + '!') as v \"r\";");
        infer(map, "main", "%v")
                .andExpect(jsonPath("$.candidates.v.elements", hasSize(2)))
                .andExpect(jsonPath("$.candidates.v.elements[1].value").value("Durand!"))
                .andExpect(jsonPath("$.candidates.v.elements[1].type").value("string"))
                .andExpect(jsonPath("$.candidates.v.elements[1].path").doesNotExist());
    }

    // ---- the rule of the expression ---------------------------------------------------

    @Test
    void anUnchangedExpression_onlyHasTheElementsOfItsRules() throws Exception {
        String map = main("""
                src.name first as n -> tgt.id = (%n.family = 'a' and %n.use = 'b' or %n.id = 'c') "one";
                src.name as n -> tgt.type = 'x' "two";
                src.contact as c then { c.name as n -> tgt.id = (%n.text) "a"; } "three";
                """);
        infer(map, "main", " ( %n.family='a' and %n.use='b'\n or %n.id = 'c')")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.variables.n.path").value("Patient.name[0]"));
        infer(map, "main", "%n.text").andExpect(jsonPath("$.variables.n.path").value("Patient.contact[0].name"));
        proposes(infer(map, "main", "%n.family"), "n", "Patient.name[0]", "Patient.name[1]", "Patient.contact[0].name");
    }

    @Test
    void aCondition_seesTheElementsItRefuses() throws Exception {
        String map = main("src.name as n where (%n.use = 'maiden') -> tgt.id = (%n.family) \"r\";");
        proposes(infer(map, "main", "%n.use = 'maiden'"), "n", "Patient.name[0]", "Patient.name[1]");
        infer(map, "main", "%n.family").andExpect(jsonPath("$.variables.n.path").value("Patient.name[1]"));
    }

    @Test
    void anEditedCondition_canBeTriedOnTheElementsTheOldOneRefuses() throws Exception {
        String map = main("src.name as n where (%n.use = 'official') -> tgt.id = 'x' \"r\";");
        proposes(infer(map, "main", "%n.use = 'maiden'"), "n", "Patient.name[0]", "Patient.name[1]");
    }

    @Test
    void aDelimitedNameInTheGroup_isReadAsTheEngineDoes() throws Exception {
        String map = main("""
                src.name as n where (`a b`.empty()) then { n.family as f -> tgt.id = 'x' "a"; } "r";
                src.name as m where (`first-name`.exists()) -> tgt.id = 'x' "s";
                """);
        proposes(infer(map, "main", "%f"), "f", "Patient.name[0].family", "Patient.name[1].family");
    }

    @Test
    void theTargetOfACall_isNeverTheSourceOfTheSameName() throws Exception {
        String map = main("src.contact as x -> tgt.entry as x then child(x, x) \"r\";")
                + "group child(source s, target t) { s.name as n -> t.id = 'x' \"n\"; }";
        noCandidate(infer(map, "child", "%t"), "t", "produced-by-map");
        infer(map, "child", "%s").andExpect(jsonPath("$.variables.s.path").value("Patient.contact[0]"));
    }

    // ---- names without % ----------------------------------------------------------------

    @Test
    void aNameOfTheMapWithoutPercent_isItsVariable() throws Exception {
        String map = main("src.name as nom where (nom.use = 'maiden') -> tgt.id = 'x' \"r\";");
        proposes(infer(map, "main", "nom.use = 'maiden'"), "nom", "Patient.name[0]", "Patient.name[1]");
        infer(map, "main", "nom.use = 'maiden'", Map.of("nom", Map.of("path", "Patient.name[1]")))
                .andExpect(jsonPath("$.items[0].value").value(true));
        // After a dot, it is a field
        infer(map, "main", "Patient.nom").andExpect(status().isOk()).andExpect(jsonPath("$.items", hasSize(0)));
        // A type is not a variable
        infer(main("src.name as HumanName -> tgt.id = 'x' \"r\";"), "main", "Patient.name[0] is HumanName")
                .andExpect(jsonPath("$.items[0].value").value(true));
    }

    @Test
    void inTheArgumentOfAFunction_aFieldComesBeforeTheVariable_asInAMap() throws Exception {
        String map = main("""
                src.contact as c then { c.name as n then { n.family as family -> tgt.id = 'x' "a"; } "b"; } "c";
                src.gender as gender -> tgt.id = 'x' "d";
                """);
        infer(map, "main", "Patient.name.where(family = 'Durand').use")
                .andExpect(jsonPath("$.items[0].value").value("maiden"));
        infer(map, "main", "Patient.name.where(gender = 'female')").andExpect(jsonPath("$.items", hasSize(2)));
        // On the input resource, the variable comes first
        infer(map, "main", "iif(family.exists(), family, 'none')")
                .andExpect(jsonPath("$.items[0].value").value("Martin"));
    }

    @Test
    void aVariableNamedAsAStandardConstant_isUsableWithoutPercent() throws Exception {
        String map = main("src.name first as resource -> tgt.id = 'x' \"r\";");
        infer(map, "main", "resource.family")
                .andExpect(jsonPath("$.items[0].value").value("Dupont"));
        infer(map, "main", "%resource.gender")
                .andExpect(jsonPath("$.items[0].value").value("female"));
        infer(map, "main", "resource.family", Map.of("resource", Map.of("path", "Patient.name[1]")))
                .andExpect(jsonPath("$.items[0].value").value("Durand"));
    }

    // ---- no candidate -----------------------------------------------------------------------

    @Test
    void aVariableWithoutCandidates_hasAReason_andATextStillWorks() throws Exception {
        String map = main("""
                src.name as n -> tgt.entry as made then { made.id as madeId -> tgt.id = (%madeId) "a"; } "r";
                src.photo as photo -> tgt.id = 'x' "p";
                """);
        noCandidate(infer(map, "main", "%made"), "made", "produced-by-map");
        noCandidate(infer(map, "main", "%madeId"), "madeId", "produced-by-map");
        noCandidate(infer(map, "main", "%tgt"), "tgt", "produced-by-map");
        noCandidate(infer(map, "main", "%photo.url"), "photo", "no-element");
        noCandidate(infer(map, "main", "%typo"), "typo", "not-in-group");
        noCandidate(infer(map, "main", "photo.url"), "photo", "no-element");
        infer(map, "main", "'Patient/' + %madeId", Map.of("madeId", Map.of("value", "1")))
                .andExpect(jsonPath("$.items[0].value").value("Patient/1"));
    }

    @Test
    void aConditionOnAValueTheMapMakes_keepsTheElements() throws Exception {
        String map = main("""
                src -> tgt.entry as made then {
                  src.name as n where (%n.id = %made.id) then { n.family as f -> tgt.id = f "a"; } "b";
                } "r";
                """);
        proposes(infer(map, "main", "%f"), "f", "Patient.name[0].family", "Patient.name[1].family");
    }

    // ---- the suggestion ----------------------------------------------------------------------

    @Test
    void theSuggestion_isForAnUntypedGroupThatNothingCalls() throws Exception {
        String map = main("src.name as n then called(n, tgt) \"r\"; src.photo as p then empty(p, tgt) \"p\";")
                + "group called(source it, target t) { it.family as f -> t.id = f \"f\"; }"
                + "group empty(source it, target t) { it.url as u -> t.id = u \"u\"; }"
                + "group alone(source nom, target t) { nom.family as f -> t.id = f \"f\"; }";

        noCandidate(infer(map, "alone", "%nom.family"), "nom", "no-element")
                .andExpect(jsonPath("$.suggestion", containsString("`source nom : Patient`")));
        noCandidate(infer(map, "empty", "%u"), "u", "no-element")
                .andExpect(jsonPath("$.suggestion").doesNotExist());
        infer(map, "called", "%f").andExpect(jsonPath("$.suggestion").doesNotExist());
        // Once typed, by the alias of the map
        proposes(
                        infer(map.replace("source nom,", "source nom : Nom,"), "alone", "%nom.family"),
                        "nom",
                        "Patient.name[0]",
                        "Patient.name[1]",
                        "Patient.contact[0].name")
                .andExpect(jsonPath("$.suggestion").doesNotExist());
    }

    // ---- the map cannot be used ------------------------------------------------------------------

    @Test
    void aMapThatDoesNotParse_isSaid_andTheEvaluationGoesOn() throws Exception {
        String broken = HEADER + "group main(source src { ";
        infer(broken, "main", "gender")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].value").value("female"))
                .andExpect(jsonPath("$.mapNotUsed", containsString("does not parse")));
        infer(broken, "main", "%nom.family")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.unboundVariables", contains("nom")))
                .andExpect(jsonPath("$.candidates").doesNotExist())
                .andExpect(jsonPath("$.mapNotUsed", containsString("does not parse")));
        infer(broken, "main", "%nom", Map.of("nom", Map.of("value", "x"))).andExpect(status().isOk());
    }

    @Test
    void aGroupNotGiven_orNotInTheMap_isSaid() throws Exception {
        String map = main("src.name as n -> tgt.id = 'x' \"r\";");
        infer(map, null, "%n").andExpect(jsonPath("$.mapNotUsed", containsString("not given")));
        infer(map, "other", "%n").andExpect(jsonPath("$.mapNotUsed", containsString("no group other")));
    }

    @Test
    void withoutAMap_nothingIsInferred() throws Exception {
        infer(null, null, "%nom.family")
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.unboundVariables", contains("nom")))
                .andExpect(jsonPath("$.candidates").doesNotExist())
                .andExpect(jsonPath("$.mapNotUsed").doesNotExist());
        infer(null, null, "nom.family")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items", hasSize(0)))
                .andExpect(jsonPath("$.mapNotUsed").doesNotExist());
    }

    @Test
    void anUnreadableMap_isAFileUnreadableProblem() throws Exception {
        String body = new Gson()
                .toJson(Map.of(
                        "expression",
                        "id",
                        "data",
                        write("data.json", PATIENT).toString(),
                        "source",
                        tmp.resolve("absent.fml").toString(),
                        "group",
                        "main"));
        mockMvc.perform(post("/api/matchbox/evaluateFhirPath")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(jsonPath("$.type").value("urn:fhir-mapbuilder:problem:file-unreadable"));
    }

    // ---- side effects ----------------------------------------------------------------------------

    @Test
    void theInference_logsNoValue_writesNoFile_andRegistersNoMap(CapturedOutput output) throws Exception {
        String map = main("src.name as n where (use.trace('secretexpression').exists()) then {"
                        + " n.family as f -> tgt.id = (%f + 'x') as v \"a\"; } \"r\";")
                .replace("StructureMap/test\"", "StructureMap/unregistered\"");
        infer(map, "main", "%f + 'secretexpression'").andExpect(status().isUnprocessableEntity());
        infer(map, "main", "%v").andExpect(status().isUnprocessableEntity());

        assertThat(output.getAll()).doesNotContain("Dupont").doesNotContain("secretexpression");
        try (Stream<Path> files = Files.list(tmp)) {
            assertThat(files.map(file -> file.getFileName().toString()))
                    .contains("data.json", "map.fml")
                    .allMatch(name -> name.endsWith(".fml") || name.equals("data.json"));
        }
        boolean registered = holder.withEngine(engine -> engine.getContext()
                .hasResource(
                        org.hl7.fhir.model.fml.StructureMap.class, "http://example.org/StructureMap/unregistered"));
        assertThat(registered).isFalse();
    }

    // ---- helpers ---------------------------------------------------------------------------------

    private static String main(String rules) {
        return HEADER + "group main(source src : Patient, target tgt : Bundle) {\n" + rules + "\n}\n";
    }

    private static ResultActions proposes(ResultActions answer, String name, String... paths) throws Exception {
        return answer.andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.type").value("urn:fhir-mapbuilder:problem:fhirpath"))
                .andExpect(jsonPath("$.candidates." + name + ".elements[*].path", contains(paths)));
    }

    private static ResultActions noCandidate(ResultActions answer, String name, String reason) throws Exception {
        return answer.andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.unboundVariables", contains(name)))
                .andExpect(jsonPath("$.candidates." + name + ".elements", hasSize(0)))
                .andExpect(jsonPath("$.candidates." + name + ".reason").value(reason));
    }

    private ResultActions infer(String fml, String group, String expression) throws Exception {
        return infer(fml, group, expression, Map.of());
    }

    private ResultActions infer(String fml, String group, String expression, Map<String, ?> variables)
            throws Exception {
        Map<String, Object> request = new HashMap<>();
        request.put("expression", expression);
        request.put("data", write("data.json", PATIENT).toString());
        request.put("variables", variables);
        if (fml != null) {
            request.put("source", write("map.fml", fml).toString());
        }
        if (group != null) {
            request.put("group", group);
        }
        return mockMvc.perform(post("/api/matchbox/evaluateFhirPath")
                .contentType(MediaType.APPLICATION_JSON)
                .content(new Gson().toJson(request)));
    }

    private Path write(String name, String content) throws IOException {
        return Files.writeString(tmp.resolve(name), content);
    }
}

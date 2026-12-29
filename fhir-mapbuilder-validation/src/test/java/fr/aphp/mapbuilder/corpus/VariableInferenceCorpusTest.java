package fr.aphp.mapbuilder.corpus;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import ch.ahdis.matchbox.mappinglanguage.MatchboxFHIRPathHostServices;
import ch.ahdis.matchbox.mappinglanguage.MatchboxStructureMapUtilities;
import ch.ahdis.matchbox.mappinglanguage.TransformSupportServices;
import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import fr.aphp.mapbuilder.controller.MatchBoxController;
import fr.aphp.mapbuilder.controller.ValidationServerProblems;
import fr.aphp.mapbuilder.engine.EngineFactory;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.packages.TestPackages;
import fr.aphp.mapbuilder.service.MatchBoxService;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import org.assertj.core.api.SoftAssertions;
import org.hl7.fhir.model.Base;
import org.hl7.fhir.model.core.StructureDefinition;
import org.hl7.fhir.model.fml.StructureMap;
import org.hl7.fhir.model.utilities.formats.FhirFormat;
import org.hl7.fhir.services.elementmodel.Element;
import org.hl7.fhir.services.elementmodel.Manager;
import org.hl7.fhir.services.fhirpath.FHIRPathEngine;
import org.hl7.fhir.services.fml.Variable;
import org.hl7.fhir.services.fml.Variables;
import org.hl7.fhir.utilities.fhirpath.FHIRPathConstantEvaluationMode;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * The inferred elements of the variables (#382) against what the same variables hold in a real transformation, on the
 * two largest maps of the reference corpus: every element the engine puts under a name must be among the candidates of
 * that name. The inference is asked over REST; the transformation is observed through the engine's host services, which
 * see the variables of each expression.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class VariableInferenceCorpusTest {

    private EngineHolder holder;
    private MockMvc mockMvc;

    @BeforeAll
    void setUp() throws Exception {
        holder = new EngineHolder(EngineFactory.r4(), TestPackages.noSource());
        for (String ig : List.of("aphp.fhir.fr.dm.tgz", "aphp.fhir.fr.edsh.tgz")) {
            try (InputStream tgz = Files.newInputStream(
                    CorpusPackages.CORPUS.resolve("packages").resolve(ig))) {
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

    @ParameterizedTest(name = "{0}")
    @CsvSource({
        "StructureMap-EHR2FSL.fml, test-ehr-Dupont-Jean.json, 40, 49",
        "StructureMap-Q2FSL.fml, QuestionnaireResponse-cas-1-usage-core.json, 80, 36",
    })
    void theInferredElements_holdThoseOfTheTransformation(String mapFile, String dataFile, int atLeast, int identical)
            throws Exception {
        Path map = CorpusPackages.CORPUS.resolve("maps").resolve(mapFile);
        Path data = CorpusPackages.CORPUS.resolve("inputs").resolve(dataFile);
        Map<String, Map<String, Set<String>>> transformation =
                holder.withEngine(engine -> transform(engine, Files.readString(map), Files.readAllBytes(data)));

        SoftAssertions softly = new SoftAssertions();
        int compared = 0;
        int same = 0;
        for (Map.Entry<String, Map<String, Set<String>>> group : transformation.entrySet()) {
            for (Map.Entry<String, Set<String>> variable : group.getValue().entrySet()) {
                Set<String> inferred = inferred(map, data, group.getKey(), variable.getKey());
                softly.assertThat(inferred)
                        .as("%s, %%%s", group.getKey(), variable.getKey())
                        .containsAll(variable.getValue());
                compared++;
                same += inferred.equals(variable.getValue()) ? 1 : 0;
            }
        }
        softly.assertAll();
        assertThat(compared).as("variables compared").isGreaterThanOrEqualTo(atLeast);
        // The transformation only shows the variables where an expression runs, so it may show fewer elements
        assertThat(same)
                .as("variables with the very same elements, of %s", compared)
                .isGreaterThanOrEqualTo(identical);
    }

    // The paths of the candidates of the variable: one, used without asking, or those of the problem
    private Set<String> inferred(Path map, Path data, String group, String variable) throws Exception {
        String body = new Gson()
                .toJson(Map.of(
                        "expression",
                        "%" + variable,
                        "data",
                        data.toString(),
                        "source",
                        map.toString(),
                        "group",
                        group));
        JsonObject answer = JsonParser.parseString(mockMvc.perform(post("/api/matchbox/evaluateFhirPath")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(body))
                        .andReturn()
                        .getResponse()
                        .getContentAsString())
                .getAsJsonObject();
        Set<String> paths = new TreeSet<>();
        if (answer.has("items")) {
            path(answer.getAsJsonObject("variables").get(variable), paths);
        } else {
            answer.getAsJsonObject("candidates")
                    .getAsJsonObject(variable)
                    .getAsJsonArray("elements")
                    .forEach(candidate -> path(candidate, paths));
        }
        return paths;
    }

    private static void path(JsonElement candidate, Set<String> paths) {
        if (candidate.getAsJsonObject().has("path")) {
            paths.add(candidate.getAsJsonObject().get("path").getAsString());
        }
    }

    // ---- the real transformation -------------------------------------------------------

    /** The paths of the elements of the data file each variable holds, by group. */
    private static Map<String, Map<String, Set<String>>> transform(MatchboxEngine engine, String fml, byte[] data)
            throws Exception {
        StructureMap map = engine.parseMapR6(fml);
        Element input = Manager.parseSingle(engine.getContext(), new ByteArrayInputStream(data), FhirFormat.JSON);
        Set<Base> ofTheData = Collections.newSetFromMap(new IdentityHashMap<>());
        collect(input, ofTheData);
        CurrentGroup current = new CurrentGroup(engine, map);
        Map<String, Map<String, Set<String>>> held = new TreeMap<>();
        MatchboxStructureMapUtilities tools = new MatchboxStructureMapUtilities(engine.getContext(), current, engine);
        tools.setHostServices(new MatchboxFHIRPathHostServices(tools, engine) {
            @Override
            public List<Base> resolveConstant(
                    FHIRPathEngine fhirPath, Object context, String name, FHIRPathConstantEvaluationMode mode) {
                if (current.owns((Variables) context)) {
                    for (Variable variable : ((Variables) context).getVariables()) {
                        if (variable.getObject() instanceof Element element && ofTheData.contains(element)) {
                            held.computeIfAbsent(current.name, key -> new TreeMap<>())
                                    .computeIfAbsent(variable.getName(), key -> new TreeSet<>())
                                    .add(element.getPath());
                        }
                    }
                }
                return super.resolveConstant(fhirPath, context, name, mode);
            }
        });
        StructureDefinition target = engine.getContext()
                .fetchResource(StructureDefinition.class, "http://hl7.org/fhir/StructureDefinition/Bundle");
        tools.transform(null, input, map, Manager.build(engine.getContext(), target));
        return held;
    }

    private static void collect(Element element, Set<Base> elements) {
        elements.add(element);
        element.getChildList().forEach(child -> collect(child, elements));
    }

    /** Reads in the engine's log which group is running. */
    private static final class CurrentGroup extends TransformSupportServices {
        private final TreeMap<Integer, String> running = new TreeMap<>();
        private final Map<String, Set<String>> variables = new HashMap<>();
        private String name;

        private CurrentGroup(MatchboxEngine engine, StructureMap map) {
            super(engine.getContext(), new ArrayList<>());
            map.getGroupList().forEach(group -> {
                Set<String> names = new HashSet<>();
                group.getInputList().forEach(input -> names.add(input.getName()));
                collect(group.getRuleList(), names);
                variables.put(group.getName(), names);
            });
        }

        private static void collect(List<StructureMap.StructureMapGroupRuleComponent> rules, Set<String> names) {
            rules.forEach(rule -> {
                rule.getSourceList().forEach(source -> names.add(source.getVariable()));
                rule.getTargetList().forEach(target -> names.add(target.getVariable()));
                collect(rule.getRuleList(), names);
            });
        }

        // Back from a call, the log says nothing until the next rule: the variables tell
        private boolean owns(Variables seen) {
            return name != null
                    && seen.getVariables().stream().map(Variable::getName).allMatch(variables.get(name)::contains);
        }

        @Override
        public void log(String line) {
            String text = line.stripLeading();
            int indent = line.length() - text.length();
            boolean group = text.startsWith("Group : ");
            if (group || text.startsWith("rule : ")) {
                running.tailMap(indent, true).clear();
                if (group) {
                    running.put(indent, text.substring("Group : ".length(), text.indexOf(';')));
                }
                name = running.lastEntry().getValue();
            }
        }
    }
}

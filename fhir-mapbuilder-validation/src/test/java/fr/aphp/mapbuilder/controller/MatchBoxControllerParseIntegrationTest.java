package fr.aphp.mapbuilder.controller;

import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.ahdis.matchbox.engine.MatchboxEngine;
import fr.aphp.mapbuilder.packages.TestPackages;
import fr.aphp.mapbuilder.service.MatchBoxService;
import java.nio.file.Path;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * {@code /parse} answers the StructureMap the engine built from the FML (#312): the map diagram draws it. A real,
 * offline R4 engine parses a map of the reference corpus; parsing needs no IG package.
 */
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class MatchBoxControllerParseIntegrationTest {

    private static final Path PERSON_MAP = Path.of(
                    "src", "test", "resources", "reference-corpus", "maps", "StructureMap-CoreFHIR2OMOPPerson.fml")
            .toAbsolutePath();

    private MockMvc mockMvc;

    @BeforeAll
    void setUp() {
        MatchboxEngine engine = new MatchboxEngine.MatchboxEngineBuilder().getEngineR4();
        MatchBoxService service = new MatchBoxService(engine, TestPackages.noSource());
        mockMvc =
                MockMvcBuilders.standaloneSetup(new MatchBoxController(service)).build();
    }

    @Test
    void parse_answersTheStructureMapOfTheFml_asFhirJson() throws Exception {
        mockMvc.perform(get("/api/matchbox/parse").param("source", PERSON_MAP.toString()))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.valueOf("application/fhir+json")))
                .andExpect(jsonPath("$.resourceType").value("StructureMap"))
                .andExpect(
                        jsonPath("$.url").value("https://aphp.github.io/IG-fhir-dm/StructureMap/CoreFHIR2OMOPPerson"))
                .andExpect(jsonPath("$.group[*].name", contains("Person")))
                .andExpect(jsonPath("$.group[0].input[*].name", contains("src", "tgt")))
                .andExpect(jsonPath("$.group[0].rule[1].name").value("gender"))
                .andExpect(jsonPath("$.group[0].rule[2].name").value("birthDate"))
                .andExpect(jsonPath("$.group[0].rule[1].rule[*].name", contains("refConcept", "sourceGender")))
                .andExpect(jsonPath("$.group[0].rule[1].rule[0].rule[*].name", contains("ref")))
                .andExpect(jsonPath("$.group[0].rule[2].rule[*].name", contains("dateTime", "year", "month", "day")))
                .andExpect(jsonPath("$.group[0].rule[0].source[0].context").value("src"))
                .andExpect(jsonPath("$.group[0].rule[0].source[0].element").value("id"))
                .andExpect(jsonPath("$.group[0].rule[0].target[0].element").value("person_source_value"));
    }
}

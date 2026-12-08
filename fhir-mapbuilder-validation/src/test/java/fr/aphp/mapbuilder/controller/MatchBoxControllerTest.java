package fr.aphp.mapbuilder.controller;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import fr.aphp.mapbuilder.model.FileUnreadableError;
import fr.aphp.mapbuilder.model.PackageUnloadableError;
import fr.aphp.mapbuilder.model.ParsingError;
import fr.aphp.mapbuilder.model.TransformationError;
import fr.aphp.mapbuilder.model.ValidationError;
import fr.aphp.mapbuilder.packages.MissingPackage;
import fr.aphp.mapbuilder.packages.PackageId;
import fr.aphp.mapbuilder.packages.PackageLoad;
import fr.aphp.mapbuilder.service.MatchBoxService;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;
import org.hl7.fhir.r4.model.StructureMap;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

/**
 * Teste les codes HTTP et le mapping d'erreurs des endpoints, pas la logique de
 * {@link MatchBoxService} (mocké).
 */
@WebMvcTest(MatchBoxController.class)
@AutoConfigureMockMvc(addFilters = false) // authentication is covered by ApiTokenAuthenticationTest
class MatchBoxControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private MatchBoxService matchBoxService;

    // ---- /api/matchbox/validate -------------------------------------------------

    @Test
    void validate_returns200_whenCompileValidateAndTransformSucceed() throws Exception {
        when(matchBoxService.compile(anyString())).thenReturn(new StructureMap());

        mockMvc.perform(get("/api/matchbox/validate")
                        .param("source", "map.fml")
                        .param("data", "data.json")
                        .param("output", "out"))
                .andExpect(status().isOk())
                .andExpect(content().string("Validation and transformation are OK"));
    }

    @Test
    void validate_answers500WithAnInternalProblem_whenCompileReturnsNull() throws Exception {
        when(matchBoxService.compile(anyString())).thenReturn(null);

        expectInternalProblem(performValidate());
    }

    @Test
    void validate_answers500WithAnInternalProblem_whenTheValidationEngineFails() throws Exception {
        // A failing validation is an engine failure: the map's own findings go to qa.json, not to an error
        when(matchBoxService.compile(anyString())).thenReturn(new StructureMap());
        doThrow(new ValidationError("engine exploded", new IllegalStateException()))
                .when(matchBoxService)
                .validate(any());

        expectInternalProblem(performValidate()).andExpect(content().string(not(containsString("engine exploded"))));
    }

    @Test
    void validate_answers422WithATransformationProblem_whenTheEngineCannotTransformTheData() throws Exception {
        when(matchBoxService.compile(anyString())).thenReturn(new StructureMap());
        doThrow(new TransformationError("Rule \"r1\": no source", new IllegalStateException()))
                .when(matchBoxService)
                .transform(any(), anyString(), anyString());

        performValidate()
                .andExpect(status().isUnprocessableEntity())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:fhir-mapbuilder:problem:transformation"))
                .andExpect(jsonPath("$.detail").value("Rule \"r1\": no source"))
                .andExpect(jsonPath("$.line").doesNotExist());
    }

    @Test
    void validate_returns400_whenRequiredParamMissing() throws Exception {
        mockMvc.perform(get("/api/matchbox/validate").param("source", "map.fml").param("data", "data.json"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void validate_answers500WithAnInternalProblem_whenSetPathsThrows() throws Exception {
        doThrow(new IOException("disk full")).when(matchBoxService).setPaths(anyString());

        expectInternalProblem(performValidate()).andExpect(content().string(not(containsString("disk full"))));
    }

    @Test
    void validate_answers500WithAnInternalProblem_whenWritingTheResultFails() throws Exception {
        when(matchBoxService.compile(anyString())).thenReturn(new StructureMap());
        doThrow(new IOException("io boom")).when(matchBoxService).transform(any(), anyString(), anyString());

        expectInternalProblem(performValidate()).andExpect(content().string(not(containsString("io boom"))));
    }

    private ResultActions performValidate() throws Exception {
        return mockMvc.perform(get("/api/matchbox/validate")
                .param("source", "map.fml")
                .param("data", "data.json")
                .param("output", "out"));
    }

    private static ResultActions expectInternalProblem(ResultActions result) throws Exception {
        return result.andExpect(status().isInternalServerError())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:fhir-mapbuilder:problem:internal"))
                .andExpect(jsonPath("$.detail").value("Unexpected error. See the validation server logs."));
    }

    // ---- /api/matchbox/parse --------------------------------------------------

    @Test
    void parse_answers500WithAnInternalProblem_whenTheEngineCannotReadDuringTheParse() throws Exception {
        // The service turns an engine read failure into an UncheckedIOException: a server failure, not a map error
        when(matchBoxService.parse(anyString())).thenThrow(new UncheckedIOException(new IOException("io boom")));

        expectInternalProblem(mockMvc.perform(get("/api/matchbox/parse").param("source", "map.fml")))
                .andExpect(content().string(not(containsString("io boom"))));
    }

    @Test
    void parse_answersTheStructureMapAsFhirJson_whenServiceSucceeds() throws Exception {
        StructureMap map = new StructureMap();
        map.setUrl("http://example.org/StructureMap/tiny");
        map.addGroup().setName("Tiny");
        when(matchBoxService.parse(anyString())).thenReturn(map);

        mockMvc.perform(get("/api/matchbox/parse").param("source", "map.fml"))
                .andExpect(status().isOk())
                .andExpect(content().contentType("application/fhir+json;charset=UTF-8"))
                .andExpect(jsonPath("$.resourceType").value("StructureMap"))
                .andExpect(jsonPath("$.url").value("http://example.org/StructureMap/tiny"))
                .andExpect(jsonPath("$.group[0].name").value("Tiny"));
    }

    @Test
    void parse_answers500WithAnInternalProblem_whenParseReturnsNull() throws Exception {
        when(matchBoxService.parse(anyString())).thenReturn(null);

        expectInternalProblem(mockMvc.perform(get("/api/matchbox/parse").param("source", "map.fml")));
    }

    @Test
    void parse_answers422WithAnFmlSyntaxProblem_whenTheParserRejectsTheMap() throws Exception {
        when(matchBoxService.parse(anyString()))
                .thenThrow(new ParsingError(
                        "Error during parsing process: Error @7, 18: Found \"tgt\" expecting \";\"",
                        "Found \"tgt\" expecting \";\"",
                        7,
                        18,
                        new RuntimeException()));

        mockMvc.perform(get("/api/matchbox/parse").param("source", "map.fml"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:fhir-mapbuilder:problem:fml-syntax"))
                .andExpect(jsonPath("$.status").value(422))
                .andExpect(jsonPath("$.detail").value("Found \"tgt\" expecting \";\""))
                .andExpect(jsonPath("$.line").value(7))
                .andExpect(jsonPath("$.column").value(18));
    }

    @Test
    void parse_leavesThePositionOut_whenTheParserGivesNone() throws Exception {
        when(matchBoxService.parse(anyString()))
                .thenThrow(new ParsingError("Error during parsing process: boom", "boom", null, null, null));

        mockMvc.perform(get("/api/matchbox/parse").param("source", "map.fml"))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.detail").value("boom"))
                .andExpect(jsonPath("$.line").doesNotExist())
                .andExpect(jsonPath("$.column").doesNotExist());
    }

    @Test
    void parse_answers500WithAFileUnreadableProblem_withoutThePath() throws Exception {
        when(matchBoxService.parse(anyString()))
                .thenThrow(new FileUnreadableError(
                        "The FML file could not be read. See the validation server logs.",
                        new java.nio.file.NoSuchFileException("/home/alice/secret.fml")));

        mockMvc.perform(get("/api/matchbox/parse").param("source", "map.fml"))
                .andExpect(status().isInternalServerError())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:fhir-mapbuilder:problem:file-unreadable"))
                .andExpect(
                        jsonPath("$.detail").value("The FML file could not be read. See the validation server logs."))
                .andExpect(content().string(not(containsString("secret.fml"))));
    }

    @Test
    void parse_keepsSpringsOwnStatus_forASpringErrorThatIsNotAnErrorResponse() throws Exception {
        // TypeMismatchException is resolved to 400 by Spring; the catch-all must not turn it into a 500 "internal"
        when(matchBoxService.parse(anyString()))
                .thenThrow(new org.springframework.beans.TypeMismatchException("abc", Integer.class));

        mockMvc.perform(get("/api/matchbox/parse").param("source", "map.fml"))
                .andExpect(status().isBadRequest())
                .andExpect(content().string(not(containsString("urn:fhir-mapbuilder:problem:internal"))));
    }

    @Test
    void parse_returns400_whenSourceMissing() throws Exception {
        mockMvc.perform(get("/api/matchbox/parse")).andExpect(status().isBadRequest());
    }

    // ---- /api/matchbox/resetAndLoadEngine -----------------------------------------

    @Test
    void resetAndLoadEngine_answersTheLoadedAndTheMissingPackages() throws Exception {
        when(matchBoxService.resetAndLoadEngine("ig.tgz"))
                .thenReturn(new PackageLoad(
                        List.of(new PackageId("aphp.fhir.fr.dm", "0.1.0"), new PackageId("hl7.fhir.fr.core", "2.1.0")),
                        List.of(new MissingPackage(new PackageId("aphp.fhir.fr.edsh", "dev"), "Not found."))));

        mockMvc.perform(get("/api/matchbox/resetAndLoadEngine").param("path", "ig.tgz"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().json("""
                                {"loaded": ["aphp.fhir.fr.dm#0.1.0", "hl7.fhir.fr.core#2.1.0"],
                                 "missing": [{"package": "aphp.fhir.fr.edsh#dev", "reason": "Not found."}]}
                                """, true));
    }

    @Test
    void resetAndLoadEngine_answers500WithAPackageUnloadableProblem_whenTheIgPackageCannotBeLoaded() throws Exception {
        when(matchBoxService.resetAndLoadEngine(anyString()))
                .thenThrow(new PackageUnloadableError(
                        "The IG package could not be loaded. See the validation server logs.",
                        new IOException("/home/alice/ig/package.tgz is not a gzip")));

        mockMvc.perform(get("/api/matchbox/resetAndLoadEngine").param("path", "ig.tgz"))
                .andExpect(status().isInternalServerError())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:fhir-mapbuilder:problem:package-unloadable"))
                .andExpect(jsonPath("$.title").value("IG package unloadable"))
                .andExpect(jsonPath("$.detail")
                        .value("The IG package could not be loaded. See the validation server logs."))
                .andExpect(content().string(not(containsString("/home/alice"))));
    }

    @Test
    void resetAndLoadEngine_returns400_whenPathMissing() throws Exception {
        mockMvc.perform(get("/api/matchbox/resetAndLoadEngine")).andExpect(status().isBadRequest());
    }

    // ---- error exposure ---------------------------------------------------------

    @Test
    void validate_hidesUnexpectedExceptionDetails_fromTheResponse() throws Exception {
        doThrow(new IllegalStateException("/home/alice/secret.key is unreadable"))
                .when(matchBoxService)
                .setPaths(anyString());

        expectInternalProblem(performValidate()).andExpect(content().string(not(containsString("secret.key"))));
    }

    @Test
    void parse_hidesUnexpectedExceptionDetails_fromTheResponse() throws Exception {
        when(matchBoxService.parse(anyString())).thenThrow(new IllegalStateException("/home/alice/secret.key"));

        expectInternalProblem(mockMvc.perform(get("/api/matchbox/parse").param("source", "map.fml")))
                .andExpect(content().string(not(containsString("secret.key"))));
    }
}

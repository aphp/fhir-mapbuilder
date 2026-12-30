package fr.aphp.mapbuilder.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import fr.aphp.mapbuilder.config.ApiTokenFilter;
import fr.aphp.mapbuilder.core.Engine;
import fr.aphp.mapbuilder.core.FhirPathEvaluations;
import fr.aphp.mapbuilder.core.ValidationRuns;
import fr.aphp.mapbuilder.engine.EngineHolder;
import fr.aphp.mapbuilder.lifecycle.ServerConsumers;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.hl7.fhir.r4.model.StructureMap;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * The API token is the security boundary of the validation server: every endpoint
 * except {@code /health} must reject callers that do not present it.
 */
@ExtendWith(OutputCaptureExtension.class)
@WebMvcTest(
        controllers = {
            MatchBoxController.class,
            HealthController.class,
            ShutdownController.class,
            ConsumersController.class,
            ServerController.class
        },
        properties = {"mapbuilder.api.token=secret-token", "mapbuilder.launch-id=1.2.3+abc"})
class ApiTokenAuthenticationTest {

    private static final String HEADER = "X-MapBuilder-Token";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private ValidationRuns runs;

    @MockitoBean
    private FhirPathEvaluations evaluations;

    @MockitoBean
    private EngineHolder engineHolder;

    @MockitoBean
    private ServerConsumers consumers;

    @Test
    void api_returns401_whenTokenIsMissing() throws Exception {
        expectTokenRejected(mockMvc.perform(get("/api/matchbox/parse").param("source", "map.fml")));
    }

    @Test
    void api_returns401_whenTokenIsWrong() throws Exception {
        expectTokenRejected(mockMvc.perform(
                get("/api/matchbox/parse").param("source", "map.fml").header(HEADER, "not-the-token")));
    }

    @Test
    void evaluateFhirPath_returns401_whenTokenIsMissing() throws Exception {
        expectTokenRejected(mockMvc.perform(post("/api/matchbox/evaluateFhirPath")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"expression\":\"id\",\"data\":\"data.json\"}")));
    }

    @Test
    void mcp_returns401_whenTokenIsMissing() throws Exception {
        // /mcp is protected like every endpoint but /health (ADR 0011): the filter answers before any servlet
        expectTokenRejected(mockMvc.perform(post("/mcp")));
    }

    // ADR 0011: a problem+json body and no WWW-Authenticate header, so MCP clients report the rejected token instead
    // of starting an OAuth discovery
    private static void expectTokenRejected(ResultActions result) throws Exception {
        result.andExpect(status().isUnauthorized())
                .andExpect(header().doesNotExist("WWW-Authenticate"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.type").value("urn:fhir-mapbuilder:problem:token-rejected"))
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.title").value("API token rejected"))
                .andExpect(jsonPath("$.detail").value("The API token does not match the validation server's."));
    }

    @Test
    void api_returns200_whenTokenIsCorrect() throws Exception {
        Mockito.when(runs.parse("map.fml")).thenReturn(new StructureMap());

        mockMvc.perform(get("/api/matchbox/parse").param("source", "map.fml").header(HEADER, "secret-token"))
                .andExpect(status().isOk());
    }

    /**
     * The extension probes the token with a parameterless call: the token check must answer before parameter
     * binding, so 401 means a rejected token and anything else means an accepted one.
     */
    @Test
    void tokenProbe_isRejectedBeforeParameterBinding() throws Exception {
        mockMvc.perform(get("/api/matchbox/parse")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/matchbox/parse").header(HEADER, "not-the-token"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/matchbox/parse").header(HEADER, "secret-token"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void shutdown_returns401_whenTokenIsMissing() throws Exception {
        mockMvc.perform(get("/shutdown")).andExpect(status().isUnauthorized());
    }

    @Test
    void consumers_return401_whenTokenIsMissing_andDeclareNothing() throws Exception {
        expectTokenRejected(mockMvc.perform(put("/consumers/window")));
        expectTokenRejected(mockMvc.perform(delete("/consumers/window")));
        Mockito.verifyNoInteractions(consumers);
    }

    @Test
    void consumers_areDeclaredAndWithdrawn_withTheToken() throws Exception {
        mockMvc.perform(put("/consumers/window").header(HEADER, "secret-token")).andExpect(status().isNoContent());
        Mockito.verify(consumers).declare("window");
        mockMvc.perform(delete("/consumers/window").header(HEADER, "secret-token"))
                .andExpect(status().isNoContent());
        Mockito.verify(consumers).withdraw("window");
    }

    @Test
    void server_saysItsConsumersAndItsLaunch_onlyWithTheToken() throws Exception {
        Mockito.when(consumers.ids()).thenReturn(List.of("window"));

        expectTokenRejected(mockMvc.perform(get("/server")));
        mockMvc.perform(get("/server").header(HEADER, "secret-token"))
                .andExpect(status().isOk())
                .andExpect(content().json("{\"consumers\":[\"window\"],\"launchId\":\"1.2.3+abc\"}"));
    }

    @Test
    void aJarStartedByHand_hasNoLaunchId() throws Exception {
        MockMvc byHand = MockMvcBuilders.standaloneSetup(new ServerController(consumers, null))
                .build();
        byHand.perform(get("/server")).andExpect(jsonPath("$.launchId").value(org.hamcrest.Matchers.nullValue()));
    }

    @Test
    void health_isReachable_withoutToken() throws Exception {
        int status = mockMvc.perform(get("/health")).andReturn().getResponse().getStatus();

        // 200 or 503 depending on startup progress: anything but 401
        assertThat(status).isIn(200, 503);
    }

    @Test
    void generatedToken_isLoggedOnce_andAuthenticatesRequests(CapturedOutput output) throws Exception {
        ValidationRuns parser = Mockito.mock(ValidationRuns.class);
        Mockito.when(parser.parse("map.fml")).thenReturn(new StructureMap());
        MockMvc standalone = MockMvcBuilders.standaloneSetup(
                        new MatchBoxController(
                                parser, Mockito.mock(FhirPathEvaluations.class), Mockito.mock(Engine.class)),
                        new ShutdownController(Mockito.mock(ConfigurableApplicationContext.class)))
                .addFilters(new ApiTokenFilter(""))
                .build();

        Matcher logged =
                Pattern.compile("API token \\(generated\\): ([0-9a-f]{64})").matcher(output);
        assertThat(logged.find()).as("generated token is logged").isTrue();
        assertThat(logged.find()).as("generated token is logged only once").isFalse();
        logged.reset().find();

        standalone
                .perform(get("/api/matchbox/parse").param("source", "map.fml"))
                .andExpect(status().isUnauthorized());
        standalone
                .perform(get("/api/matchbox/parse").param("source", "map.fml").header(HEADER, logged.group(1)))
                .andExpect(status().isOk());
    }
}

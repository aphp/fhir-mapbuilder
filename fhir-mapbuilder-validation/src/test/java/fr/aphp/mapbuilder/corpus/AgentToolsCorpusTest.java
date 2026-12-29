package fr.aphp.mapbuilder.corpus;

import static org.assertj.core.api.Assertions.assertThat;

import fr.aphp.mapbuilder.mcp.TestAgentClient;
import io.modelcontextprotocol.client.McpSyncClient;
import io.modelcontextprotocol.spec.McpSchema;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The agent tools and their REST twins give the same answers on a map of the reference corpus (ADR 0011): each tool
 * is an adapter over the same module. Both are called on one running validation server, with the case's IG package.
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "mapbuilder.api.token=" + AgentToolsCorpusTest.TOKEN)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AgentToolsCorpusTest {

    static final String TOKEN = "agent-tools-corpus-token";

    private static final Path PACKAGE = CorpusPackages.CORPUS.resolve("packages/aphp.fhir.fr.dm.tgz");
    private static final Path MAP = CorpusPackages.CORPUS.resolve("maps/StructureMap-CoreFHIR2OMOPPerson.fml");
    private static final Path DATA = CorpusPackages.CORPUS.resolve("inputs/Patient-cas1-pat-01.json");
    private static final JsonMapper JSON = JsonMapper.builder().build();

    @LocalServerPort
    int port;

    @TempDir
    Path tmp;

    private McpSyncClient client;

    @DynamicPropertySource
    static void packageCache(DynamicPropertyRegistry registry) {
        registry.add("mapbuilder.packages.cache", CorpusPackages.CACHE::toString);
    }

    // The engine configuration takes the port from the server.port system property (the extension's -Dserver.port):
    // a random one keeps the test off the 9031 of a server that may be running on this machine. Set when the class is
    // loaded, before the Spring context starts
    static {
        System.setProperty("server.port", "0");
    }

    @BeforeAll
    static void installTheEdshPackageAsDev() throws IOException {
        CorpusPackages.installTheEdshPackageAsDev();
    }

    @AfterAll
    static void clearThePort() {
        System.clearProperty("server.port");
    }

    @BeforeAll
    void connect() {
        client = TestAgentClient.connect(port, TOKEN);
    }

    @AfterAll
    void disconnect() {
        client.close();
    }

    @Test
    void theAgentToolsAnswerAsTheirRestTwins() throws Exception {
        JsonNode restLoad = JSON.readTree(rest("/api/matchbox/resetAndLoadEngine", Map.of("path", PACKAGE.toString())));
        McpSchema.CallToolResult load = tool("load_ig_package", Map.of("path", PACKAGE.toString()));
        assertThat(tree(TestAgentClient.structured(load))).isEqualTo(restLoad);

        JsonNode restParse = JSON.readTree(rest("/api/matchbox/parse", Map.of("source", MAP.toString())));
        McpSchema.CallToolResult parse = tool("parse_structure_map", Map.of("source", MAP.toString()));
        assertThat(tree(TestAgentClient.structured(parse))).isEqualTo(restParse);

        Path restOutput = tmp.resolve("rest");
        Map<String, Object> restRun = JSON.readValue(
                rest(
                        "/api/matchbox/validate",
                        Map.of("source", MAP.toString(), "data", DATA.toString(), "output", restOutput.toString())),
                new TypeReference<>() {});
        McpSchema.CallToolResult validate = tool(
                "validate_structure_map",
                Map.of(
                        "source",
                        MAP.toString(),
                        "data",
                        DATA.toString(),
                        "output",
                        tmp.resolve("mcp").toString()));
        Map<String, Object> run = TestAgentClient.structured(validate);
        assertThat(tree(run.get("transformationResult"))).isEqualTo(JSON.readTree(file(restOutput, "_result.json")));
        assertThat(tree(run.get("qualityReport"))).isEqualTo(JSON.readTree(file(restOutput, "_qa.json")));
        assertThat(tree(run.get("resultReport"))).isEqualTo(JSON.readTree(file(restOutput, "_result-report.json")));
        // The same object, but for the paths: each run has its own output folder
        assertThat(run.keySet()).isEqualTo(restRun.keySet());
        for (String field : List.of("transformationResult", "qualityReport", "resultReport")) {
            assertThat(tree(run.get(field))).as(field).isEqualTo(tree(restRun.get(field)));
        }
    }

    private McpSchema.CallToolResult tool(String name, Map<String, Object> arguments) {
        McpSchema.CallToolResult result = TestAgentClient.call(client, name, arguments);
        assertThat(result.isError()).as(name).isNotEqualTo(Boolean.TRUE);
        return result;
    }

    private String rest(String path, Map<String, String> parameters) throws Exception {
        String query = parameters.entrySet().stream()
                .map(parameter ->
                        parameter.getKey() + "=" + URLEncoder.encode(parameter.getValue(), StandardCharsets.UTF_8))
                .collect(Collectors.joining("&"));
        HttpResponse<String> response = HttpClient.newHttpClient()
                .send(
                        HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path + "?" + query))
                                .header(TestAgentClient.HEADER, TOKEN)
                                .build(),
                        HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        assertThat(response.statusCode()).as(path).isEqualTo(200);
        return response.body();
    }

    private static JsonNode tree(Object value) {
        return JSON.valueToTree(value);
    }

    private static String file(Path folder, String suffix) throws IOException {
        try (Stream<Path> files = Files.list(folder)) {
            Path file = files.filter(f -> f.getFileName().toString().endsWith(suffix))
                    .findFirst()
                    .orElseThrow();
            return Files.readString(file, StandardCharsets.UTF_8);
        }
    }
}

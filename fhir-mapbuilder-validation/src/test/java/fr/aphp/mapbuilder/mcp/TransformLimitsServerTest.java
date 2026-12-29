package fr.aphp.mapbuilder.mcp;

import static org.assertj.core.api.Assertions.assertThat;

import fr.aphp.mapbuilder.packages.TestPackages;
import io.modelcontextprotocol.client.McpSyncClient;
import io.modelcontextprotocol.spec.McpSchema;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.stream.Collectors;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** A running server with a limit of one rule (#378): the same problem over REST and from the agent tool. */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "mapbuilder.api.token=" + TransformLimitsServerTest.TOKEN,
            "mapbuilder.packages.cache=target/package-cache-test",
            "mapbuilder.transform.max-rules=1"
        })
class TransformLimitsServerTest {

    static final String TOKEN = "transform-limits-token";

    @LocalServerPort
    int port;

    @TempDir
    Path tmp;

    // A random port, as in AgentToolsIntegrationTest: the engine configuration reads this system property
    static {
        System.setProperty("server.port", "0");
    }

    @AfterAll
    static void clearThePort() {
        System.clearProperty("server.port");
    }

    @Test
    void theRuleLimit_isATransformationProblem_thatNamesTheProperty_alsoAfterAPackageLoad() throws Exception {
        Map<String, Object> run = Map.of(
                "source", resource("tiny.map"),
                "data", resource("input.json"),
                "output", tmp.resolve("out").toString());
        Path ig = Files.write(
                tmp.resolve("ig.tgz"),
                TestPackages.tgz(Map.of("package.json", TestPackages.manifest("my.ig", "0.1.0"))));

        try (McpSyncClient client = TestAgentClient.connect(port, TOKEN)) {
            assertRuleLimit(client, run);

            assertThat(TestAgentClient.call(client, "load_ig_package", Map.of("path", ig.toString()))
                            .isError())
                    .isNotEqualTo(Boolean.TRUE);
            assertRuleLimit(client, run);
        }
    }

    private void assertRuleLimit(McpSyncClient client, Map<String, Object> run) throws Exception {
        McpSchema.CallToolResult tool = TestAgentClient.call(client, "validate_structure_map", run);
        assertThat(tool.isError()).isTrue();
        Map<String, Object> problem = TestAgentClient.structured(tool);
        assertThat(problem).containsEntry("type", "urn:fhir-mapbuilder:problem:transformation");
        assertThat((String) problem.get("detail"))
                .startsWith("The transform ran more than 1 rules")
                .contains("mapbuilder.transform.max-rules")
                .doesNotContain("max-millis");

        HttpResponse<String> rest = rest(run);
        assertThat(rest.statusCode()).isEqualTo(422);
        JsonNode body = JsonMapper.builder().build().readTree(rest.body());
        assertThat(body.path("type").asString()).isEqualTo(problem.get("type"));
        assertThat(body.path("detail").asString()).isEqualTo(problem.get("detail"));
    }

    private HttpResponse<String> rest(Map<String, Object> run) throws Exception {
        String query = run.entrySet().stream()
                .map(parameter -> parameter.getKey() + "="
                        + URLEncoder.encode((String) parameter.getValue(), StandardCharsets.UTF_8))
                .collect(Collectors.joining("&"));
        return HttpClient.newHttpClient()
                .send(
                        HttpRequest.newBuilder(
                                        URI.create("http://127.0.0.1:" + port + "/api/matchbox/validate?" + query))
                                .header(TestAgentClient.HEADER, TOKEN)
                                .build(),
                        HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    }

    private String resource(String name) throws Exception {
        try (InputStream in = getClass().getClassLoader().getResourceAsStream("integration/" + name)) {
            assertThat(in).as(name).isNotNull();
            return Files.write(tmp.resolve(name), in.readAllBytes()).toString();
        }
    }
}

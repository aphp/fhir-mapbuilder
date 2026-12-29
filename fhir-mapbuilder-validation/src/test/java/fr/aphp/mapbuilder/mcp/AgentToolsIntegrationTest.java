package fr.aphp.mapbuilder.mcp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonParser;
import fr.aphp.mapbuilder.packages.TestPackages;
import io.modelcontextprotocol.client.McpSyncClient;
import io.modelcontextprotocol.spec.McpError;
import io.modelcontextprotocol.spec.McpSchema;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.assertj.core.api.InstanceOfAssertFactories;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

/**
 * The agent tools, served on {@code /mcp} of a running validation server and called through the MCP client of the
 * SDK, as an agent calls them (ADR 0011).
 */
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "mapbuilder.api.token=" + AgentToolsIntegrationTest.TOKEN,
            "mapbuilder.packages.cache=target/package-cache-test"
        })
class AgentToolsIntegrationTest {

    static final String TOKEN = "agent-tools-token";

    @LocalServerPort
    int port;

    McpSyncClient client;

    @TempDir
    Path tmp;

    // The engine configuration takes the port from the server.port system property (the extension's -Dserver.port):
    // a random one keeps the test off the 9031 of a server that may be running on this machine. Set when the class is
    // loaded, before the Spring context starts
    static {
        System.setProperty("server.port", "0");
    }

    @AfterAll
    static void clearThePort() {
        System.clearProperty("server.port");
    }

    @BeforeEach
    void connect() {
        client = TestAgentClient.connect(port, TOKEN);
    }

    @AfterEach
    void disconnect() {
        client.close();
    }

    @Test
    void mcp_answers401_withoutTheToken() throws Exception {
        HttpResponse<String> response = HttpClient.newHttpClient()
                .send(
                        HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/mcp"))
                                .header("Content-Type", "application/json")
                                .header("Accept", "application/json, text/event-stream")
                                .POST(HttpRequest.BodyPublishers.ofString(
                                        "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}"))
                                .build(),
                        HttpResponse.BodyHandlers.ofString());

        assertThat(response.statusCode()).isEqualTo(401);
        assertThat(response.headers().firstValue("WWW-Authenticate")).isEmpty();
        assertThat(response.body()).contains("urn:fhir-mapbuilder:problem:token-rejected");
    }

    @Test
    void toolsList_givesTheAgentTools_withTheirSchemasAndHints() {
        Map<String, McpSchema.Tool> tools = client.listTools().tools().stream()
                .collect(Collectors.toMap(McpSchema.Tool::name, Function.identity()));

        assertThat(tools)
                .containsOnlyKeys(
                        "parse_structure_map", "validate_structure_map", "evaluate_fhirpath", "load_ig_package");

        McpSchema.Tool parse = tools.get("parse_structure_map");
        assertThat(parse.annotations().readOnlyHint()).isTrue();
        assertThat(required(parse)).containsExactly("source");

        McpSchema.Tool validate = tools.get("validate_structure_map");
        assertThat(validate.annotations().readOnlyHint()).isFalse();
        assertThat(validate.annotations().destructiveHint()).isFalse();
        assertThat(required(validate)).containsExactlyInAnyOrder("source", "data", "output");
        assertThat(description(validate, "output")).contains("fml-generated");
        assertThat(validate.description()).contains("result report");
        assertThat(validate.outputSchema().get("required"))
                .asInstanceOf(InstanceOfAssertFactories.LIST)
                .contains("resultReport", "resultReportFile");

        McpSchema.Tool evaluate = tools.get("evaluate_fhirpath");
        assertThat(evaluate.annotations().readOnlyHint()).isTrue();
        assertThat(required(evaluate)).containsExactlyInAnyOrder("expression", "data");
        assertThat(evaluate.description()).contains("input resource").contains("not on the current element of a rule");
        assertThat(evaluate.description()).contains("`source`", "`group`", "`path`", "produced-by-map");
        assertThat(description(evaluate, "source")).contains("FML file");

        McpSchema.Tool load = tools.get("load_ig_package");
        assertThat(load.annotations().destructiveHint()).isTrue();
        assertThat(required(load)).containsExactly("path");
        assertThat(load.description()).contains("every VS Code window").contains("every agent");

        for (McpSchema.Tool tool : tools.values()) {
            assertThat(tool.title()).as(tool.name()).isNotBlank();
            assertThat(tool.outputSchema()).as(tool.name()).isNotNull();
        }
    }

    @Test
    void parseStructureMap_givesTheStructureMapAsFhirJson() throws Exception {
        McpSchema.CallToolResult result = call("parse_structure_map", Map.of("source", resource("tiny.map")));

        assertThat(result.isError()).isNotEqualTo(Boolean.TRUE);
        assertThat(structured(result))
                .containsEntry("resourceType", "StructureMap")
                .containsEntry("url", "http://aphp.fr/fhir/StructureMap/tiny");
    }

    @Test
    void validateStructureMap_givesTheResultAndTheReports_andThePathsOfTheFilesWritten() throws Exception {
        Path output = tmp.resolve("fml-generated");

        McpSchema.CallToolResult result = call(
                "validate_structure_map",
                Map.of("source", resource("tiny.map"), "data", resource("input.json"), "output", output.toString()));

        assertThat(result.isError()).isNotEqualTo(Boolean.TRUE);
        Map<String, Object> run = structured(result);
        assertThat(run.get("transformationResult"))
                .asInstanceOf(InstanceOfAssertFactories.MAP)
                .containsEntry("resourceType", "Patient")
                .containsEntry("gender", "female");
        assertThat(run.get("qualityReport")).isInstanceOf(List.class);
        assertThat(run.get("resultReport"))
                .asInstanceOf(InstanceOfAssertFactories.MAP)
                .containsEntry("status", "checked")
                .containsKey("findings");
        assertThat(Path.of((String) run.get("resultReportFile")))
                .hasParent(output)
                .exists();
        assertThat(Path.of((String) run.get("resultFile"))).hasParent(output).exists();
        assertThat(Path.of((String) run.get("paramsLogFile"))).hasParent(output).exists();
    }

    @Test
    void evaluateFhirPath_givesTheSameItemsAsRest() throws Exception {
        Map<String, Object> request = Map.of(
                "expression", "gender | %other | name | 1.50",
                "data", resource("input.json"),
                "variables", Map.of("other", Map.of("value", "x")));

        McpSchema.CallToolResult result = call("evaluate_fhirpath", request);

        assertThat(result.isError()).isNotEqualTo(Boolean.TRUE);
        HttpResponse<String> rest = HttpClient.newHttpClient()
                .send(
                        HttpRequest.newBuilder(
                                        URI.create("http://127.0.0.1:" + port + "/api/matchbox/evaluateFhirPath"))
                                .header("Content-Type", "application/json")
                                .header(TestAgentClient.HEADER, TOKEN)
                                .POST(HttpRequest.BodyPublishers.ofString(new Gson().toJson(request)))
                                .build(),
                        HttpResponse.BodyHandlers.ofString());
        assertThat(rest.statusCode()).isEqualTo(200);
        String tool = new Gson().toJson(structured(result));
        assertThat(JsonParser.parseString(tool)).isEqualTo(JsonParser.parseString(rest.body()));
        assertThat(tool).contains("\"value\":\"x\"");
    }

    @Test
    void variablesWithoutValue_areAToolError_thatNamesThem() throws Exception {
        McpSchema.CallToolResult result =
                call("evaluate_fhirpath", Map.of("expression", "%src.id", "data", resource("input.json")));

        assertThat(result.isError()).isTrue();
        assertThat(structured(result))
                .containsEntry("type", "urn:fhir-mapbuilder:problem:fhirpath")
                .containsEntry("unboundVariables", List.of("src"));
        assertThat(text(result)).contains("%src");
    }

    @Test
    void theCandidatesOfAVariable_areTheSameAsRest_andTheChoiceIsEvaluated() throws Exception {
        Path map = Files.writeString(tmp.resolve("names.fml"), """
                map "http://example.org/StructureMap/names" = "names"
                group names(source src, target tgt) { src.name as nom -> tgt.id = (%nom.family) "r"; }
                """);
        Path data = Files.writeString(
                tmp.resolve("names.json"),
                "{\"resourceType\":\"Patient\",\"name\":[{\"family\":\"A\"},{\"family\":\"B\"}]}");
        Map<String, Object> request = new HashMap<>(Map.of(
                "expression", "%nom.family", "data", data.toString(), "source", map.toString(), "group", "names"));

        McpSchema.CallToolResult asked = call("evaluate_fhirpath", request);

        assertThat(asked.isError()).isTrue();
        assertThat(text(asked)).contains("Patient.name[1]");
        assertThat(tree(structured(asked).get("candidates")))
                .isEqualTo(tree(rest(request)).getAsJsonObject().get("candidates"));

        request.put("variables", Map.of("nom", Map.of("path", "Patient.name[1]")));
        McpSchema.CallToolResult answered = call("evaluate_fhirpath", request);

        assertThat(answered.isError()).isNotEqualTo(Boolean.TRUE);
        assertThat(tree(structured(answered))).isEqualTo(tree(rest(request)));
        assertThat(text(answered)).contains("\"B\"");
    }

    private Object rest(Map<String, Object> request) throws Exception {
        HttpResponse<String> answer = HttpClient.newHttpClient()
                .send(
                        HttpRequest.newBuilder(
                                        URI.create("http://127.0.0.1:" + port + "/api/matchbox/evaluateFhirPath"))
                                .header("Content-Type", "application/json")
                                .header(TestAgentClient.HEADER, TOKEN)
                                .POST(HttpRequest.BodyPublishers.ofString(new Gson().toJson(request)))
                                .build(),
                        HttpResponse.BodyHandlers.ofString());
        return JsonParser.parseString(answer.body());
    }

    private static JsonElement tree(Object value) {
        return JsonParser.parseString(new Gson().toJson(value));
    }

    @Test
    void aFhirPathSyntaxError_andInvalidData_areToolErrors() throws Exception {
        McpSchema.CallToolResult syntax =
                call("evaluate_fhirpath", Map.of("expression", "id.nofunc()", "data", resource("input.json")));
        McpSchema.CallToolResult data =
                call("evaluate_fhirpath", Map.of("expression", "id", "data", resource("input-not-json.json")));

        assertThat(syntax.isError()).isTrue();
        assertThat(structured(syntax))
                .containsEntry("type", "urn:fhir-mapbuilder:problem:fhirpath")
                .containsEntry("line", 1)
                .containsKey("column")
                .doesNotContainKey("unboundVariables");
        assertThat(data.isError()).isTrue();
        assertThat(structured(data)).containsEntry("type", "urn:fhir-mapbuilder:problem:data-invalid");
    }

    @Test
    void loadIgPackage_givesThePackagesLoadedAndMissing() throws Exception {
        Path ig = Files.write(
                tmp.resolve("ig.tgz"),
                TestPackages.tgz(Map.of("package.json", TestPackages.manifest("my.ig", "0.1.0"))));

        McpSchema.CallToolResult result = call("load_ig_package", Map.of("path", ig.toString()));

        assertThat(result.isError()).isNotEqualTo(Boolean.TRUE);
        assertThat(structured(result))
                .containsEntry("loaded", List.of("my.ig#0.1.0"))
                .containsEntry("missing", List.of());
    }

    @Test
    void anFmlSyntaxError_isAToolError_withItsTypeAndPosition() throws Exception {
        McpSchema.CallToolResult result = call("parse_structure_map", Map.of("source", resource("broken-syntax.map")));

        assertThat(result.isError()).isTrue();
        assertThat(structured(result))
                .containsEntry("type", "urn:fhir-mapbuilder:problem:fml-syntax")
                .containsEntry("detail", "Found \"tgt\" expecting \";\"")
                .containsEntry("line", 7)
                .containsEntry("column", 18);
        assertThat(text(result)).contains("line 7, column 18");
    }

    @Test
    void aTransformationFailure_isAToolError_withItsType() throws Exception {
        McpSchema.CallToolResult result = call(
                "validate_structure_map",
                Map.of(
                        "source", resource("tiny.map"),
                        "data", resource("input-not-json.json"),
                        "output", tmp.resolve("out").toString()));

        assertThat(result.isError()).isTrue();
        assertThat(structured(result))
                .containsEntry("type", "urn:fhir-mapbuilder:problem:transformation")
                .doesNotContainKey("line");
    }

    @Test
    void aMissingDefinition_isAToolError_thatNamesEveryMissingDefinition() throws Exception {
        Path map = Files.writeString(tmp.resolve("missing.map"), """
                map "http://example.org/StructureMap/missing" = "missing"

                uses "http://example.org/StructureDefinition/A" as source
                uses "http://example.org/StructureDefinition/B" as target

                group main(source src, target tgt) {
                  src.id as i -> tgt.id = i "id";
                }
                """);

        McpSchema.CallToolResult result = call(
                "validate_structure_map",
                Map.of(
                        "source", map.toString(),
                        "data", resource("input.json"),
                        "output", tmp.resolve("out").toString()));

        assertThat(result.isError()).isTrue();
        assertThat(structured(result))
                .containsEntry("type", "urn:fhir-mapbuilder:problem:definition-missing")
                .containsEntry(
                        "missingDefinitions",
                        List.of(
                                Map.of("url", "http://example.org/StructureDefinition/A", "mode", "source"),
                                Map.of("url", "http://example.org/StructureDefinition/B", "mode", "target")));
        assertThat(text(result))
                .contains("http://example.org/StructureDefinition/A")
                .contains("http://example.org/StructureDefinition/B");
    }

    @Test
    void anUnreadableFile_isAToolError_withoutItsPath() {
        String absent = tmp.resolve("absent.map").toString();

        McpSchema.CallToolResult result = call("parse_structure_map", Map.of("source", absent));

        assertThat(result.isError()).isTrue();
        assertThat(structured(result)).containsEntry("type", "urn:fhir-mapbuilder:problem:file-unreadable");
        assertThat(text(result)).doesNotContain(absent);
    }

    @Test
    void anUnloadablePackage_isAToolError_withItsType() {
        McpSchema.CallToolResult result =
                call("load_ig_package", Map.of("path", tmp.resolve("absent.tgz").toString()));

        assertThat(result.isError()).isTrue();
        assertThat(structured(result)).containsEntry("type", "urn:fhir-mapbuilder:problem:package-unloadable");
    }

    @Test
    void anInternalFault_isAProtocolError_withTheGenericMessageOnly() throws Exception {
        // An output "folder" that is a file: the run cannot write its files, a failure of the server (ADR 0004)
        Path notAFolder = Files.writeString(tmp.resolve("not-a-folder"), "");

        assertThatThrownBy(() -> call(
                        "validate_structure_map",
                        Map.of(
                                "source", resource("tiny.map"),
                                "data", resource("input.json"),
                                "output", notAFolder.toString())))
                .isInstanceOfSatisfying(McpError.class, error -> {
                    assertThat(error.getJsonRpcError().code()).isEqualTo(McpSchema.ErrorCodes.INTERNAL_ERROR);
                    assertThat(error.getJsonRpcError().message())
                            .isEqualTo("Unexpected error. See the validation server logs.");
                });
    }

    @Test
    void aMissingParameter_isAToolError() {
        McpSchema.CallToolResult result = call("validate_structure_map", Map.of("source", "map.fml"));

        assertThat(result.isError()).isTrue();
    }

    private McpSchema.CallToolResult call(String tool, Map<String, Object> arguments) {
        return TestAgentClient.call(client, tool, arguments);
    }

    private static Map<String, Object> structured(McpSchema.CallToolResult result) {
        return TestAgentClient.structured(result);
    }

    private static String text(McpSchema.CallToolResult result) {
        return ((McpSchema.TextContent) result.content().get(0)).text();
    }

    // A test resource, copied where the server can read it
    private String resource(String name) throws IOException {
        try (InputStream in = getClass().getClassLoader().getResourceAsStream("integration/" + name)) {
            assertThat(in).as(name).isNotNull();
            return Files.write(tmp.resolve(name), in.readAllBytes()).toString();
        }
    }

    @SuppressWarnings("unchecked")
    private static List<String> required(McpSchema.Tool tool) {
        return (List<String>) tool.inputSchema().get("required");
    }

    @SuppressWarnings("unchecked")
    private static String description(McpSchema.Tool tool, String parameter) {
        Map<String, Object> properties =
                (Map<String, Object>) tool.inputSchema().get("properties");
        return (String) ((Map<String, Object>) properties.get(parameter)).get("description");
    }
}

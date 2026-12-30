package fr.aphp.mapbuilder.mcp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;

import fr.aphp.mapbuilder.core.Engine;
import fr.aphp.mapbuilder.core.FhirPathEvaluations;
import fr.aphp.mapbuilder.core.ValidationRuns;
import fr.aphp.mapbuilder.core.model.ParsingError;
import io.modelcontextprotocol.json.McpJsonDefaults;
import io.modelcontextprotocol.server.McpStatelessServerFeatures.SyncToolSpecification;
import io.modelcontextprotocol.spec.McpError;
import io.modelcontextprotocol.spec.McpSchema;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** The failures the engine lets through as errors, not exceptions, on a mocked core. */
class AgentToolsTest {

    private final ValidationRuns runs = mock(ValidationRuns.class);
    private final AgentTools tools =
            new AgentTools(runs, mock(FhirPathEvaluations.class), mock(Engine.class), McpJsonDefaults.getMapper());

    @Test
    void anErrorOfTheServer_isAProtocolError_withTheGenericMessageOnly() throws Exception {
        // The run lets an AssertionError, a LinkageError or a VirtualMachineError through as the server's failure
        // (ADR 0008, #296): the SDK would send its message to the client, or never answer for a fatal one
        for (Throwable failure : new Throwable[] {
            new AssertionError("/home/alice/secret"),
            new NoClassDefFoundError("org/hl7/fhir/Missing"),
            new StackOverflowError()
        }) {
            doThrow(failure).when(runs).run(anyString(), anyString(), anyString());

            assertThatThrownBy(() -> call("validate_structure_map", Map.of("source", "a", "data", "b", "output", "c")))
                    .as(failure.getClass().getSimpleName())
                    .isInstanceOfSatisfying(
                            McpError.class,
                            error -> assertThat(error.getJsonRpcError().message())
                                    .isEqualTo("Unexpected error. See the validation server logs."));
        }
    }

    @Test
    void aDomainProblem_isAToolResult_withoutTheHttpStatus() throws Exception {
        doThrow(new ParsingError("m", "Found \"tgt\"", 7, 18, null)).when(runs).parse("a");

        McpSchema.CallToolResult result = call("parse_structure_map", Map.of("source", "a"));

        assertThat(result.isError()).isTrue();
        assertThat(result.structuredContent())
                .isEqualTo(Map.of(
                        "type",
                        "urn:fhir-mapbuilder:problem:fml-syntax",
                        "title",
                        "FML syntax error",
                        "detail",
                        "Found \"tgt\"",
                        "line",
                        7,
                        "column",
                        18));
    }

    private McpSchema.CallToolResult call(String name, Map<String, Object> arguments) {
        SyncToolSpecification tool = tools.specifications().stream()
                .filter(specification -> specification.tool().name().equals(name))
                .findFirst()
                .orElseThrow();
        return tool.callHandler().apply(null, new McpSchema.CallToolRequest(name, arguments));
    }
}

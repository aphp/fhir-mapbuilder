package fr.aphp.mapbuilder.mcp;

import io.modelcontextprotocol.client.McpClient;
import io.modelcontextprotocol.client.McpSyncClient;
import io.modelcontextprotocol.client.transport.HttpClientStreamableHttpTransport;
import io.modelcontextprotocol.spec.McpSchema;
import java.time.Duration;
import java.util.Map;

/** An MCP client of the SDK on a running validation server, as an agent connects to it (ADR 0011). */
public final class TestAgentClient {

    public static final String HEADER = "X-MapBuilder-Token";

    private TestAgentClient() {}

    /** An initialised client of {@code /mcp} on the port, which sends the API token. */
    public static McpSyncClient connect(int port, String token) {
        McpSyncClient client = McpClient.sync(HttpClientStreamableHttpTransport.builder("http://127.0.0.1:" + port)
                        .endpoint("/mcp")
                        .httpRequestCustomizer((request, method, uri, body, context) -> request.header(HEADER, token))
                        .build())
                .requestTimeout(Duration.ofMinutes(5))
                .build();
        client.initialize();
        return client;
    }

    public static McpSchema.CallToolResult call(McpSyncClient client, String tool, Map<String, Object> arguments) {
        return client.callTool(new McpSchema.CallToolRequest(tool, arguments));
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> structured(McpSchema.CallToolResult result) {
        return (Map<String, Object>) result.structuredContent();
    }
}

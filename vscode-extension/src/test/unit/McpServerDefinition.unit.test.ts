/**
 * Unit suite for `src/McpServerDefinition.ts` (#339, ADR 0011): how VS Code and external MCP clients reach the agent
 * tools.
 */
import * as assert from "assert";
import { mcpServerConfiguration, mcpServerDefinition } from "../../McpServerDefinition";
import { serverAddress } from "../../ServerAddress";

suite("McpServerDefinition", () => {
    const address = serverAddress(9555, "the-token");

    test("the definition for VS Code points at /mcp of the validation server, with the token header", () => {
        assert.deepStrictEqual(mcpServerDefinition(address), {
            label: "FHIR MapBuilder",
            uri: "http://127.0.0.1:9555/mcp",
            headers: { "X-MapBuilder-Token": "the-token" },
        });
    });

    test("the copied configuration is JSON an MCP client reads: name, http type, URL and header", () => {
        assert.deepStrictEqual(JSON.parse(mcpServerConfiguration(address)), {
            mcpServers: {
                "fhir-mapbuilder": {
                    type: "http",
                    url: "http://127.0.0.1:9555/mcp",
                    headers: { "X-MapBuilder-Token": "the-token" },
                },
            },
        });
    });
});

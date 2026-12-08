import type { ServerAddress } from "./ServerAddress";

/** The name an MCP client gives the validation server's agent tools. */
export const MCP_SERVER_NAME = "fhir-mapbuilder";

// The label of the provider in package.json (contributes.mcpServerDefinitionProviders) says the same
const MCP_SERVER_LABEL = "FHIR MapBuilder";
const MCP_PATH = "/mcp";

/**
 * What VS Code needs to reach the agent tools (ADR 0011): the `/mcp` URL of the validation server and the API token
 * header. Both are known without starting the server. The extension turns it into a `McpHttpServerDefinition`.
 */
export interface McpServerDefinitionData {
    label: string;
    uri: string;
    headers: Record<string, string>;
}

export function mcpServerDefinition(address: ServerAddress): McpServerDefinitionData {
    return { label: MCP_SERVER_LABEL, uri: address.url(MCP_PATH), headers: address.headers };
}

/** The configuration of an external MCP client (`.mcp.json` and the like), as JSON ready to paste. */
export function mcpServerConfiguration(address: ServerAddress): string {
    const { uri, headers } = mcpServerDefinition(address);
    const configuration = { mcpServers: { [MCP_SERVER_NAME]: { type: "http", url: uri, headers } } };
    return JSON.stringify(configuration, null, 2);
}

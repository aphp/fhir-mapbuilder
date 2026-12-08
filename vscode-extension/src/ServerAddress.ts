import { API_TOKEN_HEADER } from "./ApiToken";

/**
 * Where the validation server answers and what every call to it sends: its URLs on the loopback address it binds,
 * and the API token header. The REST calls, the MCP server definition and the copied MCP configuration all use it.
 */
export interface ServerAddress {
    /** The URL of a path, such as `/health` or `/mcp`. */
    url(path: string): string;
    readonly headers: Record<string, string>;
}

export function serverAddress(port: number, apiToken: string): ServerAddress {
    return {
        url: (path) => `http://127.0.0.1:${port}${path}`,
        headers: { [API_TOKEN_HEADER]: apiToken },
    };
}

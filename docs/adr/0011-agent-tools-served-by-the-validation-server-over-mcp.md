# 11. Agent tools are served by the validation server over MCP

Date: 2026-12-08

## Status

Accepted.

## Context

AI agents should call the validation server's operations on their own, both from
chat extensions inside VS Code (Copilot agent mode, Claude Code, Cline…) and
from clients outside it (Claude Code CLI, Cursor…). The Model Context Protocol
(MCP) is what all of them understand. The operations already exist as the
loopback-only, token-protected REST API of the validation server (ADR 0004),
and their inputs are filesystem paths.

## Decision

- The validation server serves the **agent tools** itself, on a `/mcp` endpoint
  of its existing port, with the stateless HTTP transport of the plain MCP Java
  SDK (`io.modelcontextprotocol.sdk:mcp`), registered as a servlet.
- Three agent tools mirror the REST endpoints and take paths, like them:
  `parse_structure_map`, `validate_structure_map` (compile, validate and
  transform; the data file and the output folder are required) and
  `load_ig_package`. `/shutdown` is not exposed.
  _Amended 2026-12-29:_ a validation run now also checks the transformation
  result, and both protocols answer it as the same JSON object (#375).
  _Amended 2026-12-29:_ a fourth agent tool, `evaluate_fhirpath`, evaluates an
  expression on a data file (#376). Its REST twin is a POST, unlike the others:
  the extension logs the URLs it calls, and the expression or the values of the
  variables may hold patient data. Its problems (`fhirpath`, `data-invalid`)
  come back with `isError` too.
  _Amended 2026-12-29:_ `evaluate_fhirpath` also takes the FML file and the
  group, to infer the variables (#382). It stays read-only: the map is not
  registered in the engine. The candidates to choose from are also in the text
  of the error, since many clients show the agent nothing else.
- Domain problems (ADR 0008: `fml-syntax`, `transformation`, `file-unreadable`,
  `package-unloadable`) come back as tool results with `isError`, so the agent
  can correct itself; internal faults stay protocol errors.
  _Amended 2026-12-29:_ `definition-missing` too, with every missing definition
  in its text (#377).
- `/mcp` sits behind the same `ApiTokenFilter` as the rest of the API. No
  `Origin` check is added: a browser cannot send `X-MapBuilder-Token` without a
  CORS preflight, which the server does not allow, so DNS rebinding cannot reach
  it.
- The extension declares the server to VS Code with a complete
  `McpHttpServerDefinition` (URL from the port setting, token header from
  `SecretStorage`) and starts the server in `resolveMcpServerDefinition` when it
  can. Outside VS Code nothing starts the server: VS Code or the standalone jar
  must be running.

## Considered options

- **MCP server in the extension (TypeScript, stdio, proxying REST).** Rejected:
  a second implementation to keep in step, and no access for clients outside
  VS Code unless they start Node with the token themselves.
- **A stdio mode of the jar.** Rejected: one JVM and one engine per client,
  each loading its own packages.
- **Spring AI MCP server starter (2.1).** Rejected: annotations do not pay for
  `spring-ai-model` (antlr, StringTemplate, victools, swagger,
  spring-messaging) in a jar bundled in the VSIX, nor for the extra dependency
  alerts, with only three tools.
- **Streamable transport with sessions, or the 2026-07-28 "modern" transport.**
  Rejected for now: no tool needs a session; the cost is no progress
  notifications while a package loads.
- **VS Code language model tools (`vscode.lm.registerTool`).** Rejected: only
  VS Code chat sees them.

## Consequences

- Agents and the editor share one engine. Engine operations must not interleave:
  a validation run keeps its state to itself, and one exclusive lock serialises
  every engine operation. A read/write lock was rejected: parsing registers the
  map in the engine (check, drop, add), so even "reads" write.
- REST and MCP share one validation run module and one framework-free mapping
  from failures to problems (ADR 0008); each protocol only adapts the result.
- A rejected token answers `401` with a problem+json body and no
  `WWW-Authenticate` header, so that MCP clients report it instead of starting
  an OAuth discovery.
- `load_ig_package` resets the engine for every VS Code window; its description
  says so, so that clients ask the user first.
- External clients need the API token: the extension offers a command that
  copies a ready-made MCP configuration (URL and header).
- On the Copilot forwarding path the resolver may not run; until the server is
  started (opening an FML file starts it), the agent tools fail.

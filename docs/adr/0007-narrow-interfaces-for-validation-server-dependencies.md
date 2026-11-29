# 7. Narrow interfaces for ValidationServer dependencies

Date: 2026-11-29

## Status

Accepted.

Comes from the wayfinder map #25 and the spec #280. Rewrites a record lost with
the deleted `dou-refacto` branch.

## Context

`ValidationServer` holds the whole lifecycle of the validation server as the
extension sees it: check that it runs, launch it, wait for `/health`, test the
**API token**, call the endpoints, stop it. To test that lifecycle without
VS Code, it receives its I/O from outside: an HTTP client, a process launcher
and a logger.

The obvious types to inject are those of the libraries already in use:
`AxiosInstance`, `child_process.spawn` / `ChildProcess` and VS Code's
`OutputChannel`.

## Decision

`ValidationServer` depends on three interfaces of its own, each cut to what it
uses:

- `HttpClient.get(url, headers?, timeoutMs?)` resolves `{ status, data }` for
  every HTTP status and rejects only when no answer came;
- `ProcessLauncher.spawn(command, args, env)` returns a handle with `onStdout`,
  `onStderr`, `onExit` and `onError`; `env` holds only the extra variables;
- `Logger.log(line)`.

No `axios`, `child_process` or `vscode` type crosses these interfaces. The
production adapters (`ValidationServerAdapters.ts`) are a few lines each:
`axios` with `validateStatus` always true, `spawn` with `shell: true` and the
merged environment, and `logData` on the details `OutputChannel`.

The Java path check (`fs`, `spawnSync`) stays a direct call: it is synchronous,
local, and stubbed in the tests like before.

## Considered options

- **Inject `AxiosInstance` and `ChildProcess`.** Rejected: a fake must
  imitate a wide surface (interceptors, config objects, streams, events) that the
  module does not use, and the library types leak into the module's interface.
  Axios also throws on non-2xx by default, which would put error handling in two
  places.
- **No injection, stub the modules with sinon.** Rejected as the main seam:
  that is what the old `MapBuilderJavaProcess` / `MapBuilderValidationApi`
  tests did, and they had to stub `vscode`, `axios` and `child_process` at the
  same time. That seam is kept only for `activate()`, where it also exercises
  the real adapters.

## Consequences

- The fakes in `ValidationServer.unit.test.ts` are short classes, and each test
  reads what an adapter would see: URLs, headers, spawn arguments and
  environment.
- Replacing `axios` or the way the process is spawned only touches an adapter.
- An adapter has no logic to test on its own; `extension.unit.test.ts` covers
  the adapters through activation.
- A new need (a timeout, an environment variable) widens the interface on
  purpose and in one place, as `timeoutMs` did for the token probe.

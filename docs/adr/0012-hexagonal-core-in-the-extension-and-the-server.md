# 12. A hexagonal core in the extension and in the validation server

Date: 2026-12-30

## Status

Accepted.

Comes from the architecture review in #394 and the grilling session on #397. The
tickets #398 to #406 apply it.

## Context

Parts of the code already keep their logic apart from the tools around it: the
`ValidationServer` interfaces (ADR 0007), the framework-free problems (ADR 0008),
the package source (ADR 0009), the map diagram session and the map parse (ADR 0010).
The rest does not:

- In the extension, 13 modules take their types from `ValidationServer.ts`, which
  also holds the HTTP calls and the server process. Even those that do not import
  `vscode` depend on `child_process` and `fs` through it.
- On the server, `MatchBoxService` holds the steps of a validation run, its files,
  the calls to the engine and the sorting of the engine's exceptions. Its unit tests
  mock Matchbox's concrete class.

We want each side to have a **core** that knows neither VS Code nor the engine, with
adapters around it. REST stays the link between the two sides.

## Decision

### Where the core is

- The extension's core is `vscode-extension/src/core/`, one flat folder. The server's
  is the package `fr.aphp.mapbuilder.core`.
- A port is an interface declared in the core, beside the module that uses it and cut
  to that use, as in `MapDiagramSession.ts`.
- Adapters stay where they are. `ValidationServer.ts` is one: it stays out of the core.
- On the server, `engine` becomes the only package that uses Matchbox, and `service`
  empties as the tickets go.
- Each ticket moves the modules it works on. #398 also moves the extension's modules
  that are already pure, without adding ports to them.

### What the core may use

The rule is a list of what is allowed, not of what is forbidden:

| | Allowed in the core |
|---|---|
| Extension | the core itself, `elkjs`, `path`, `semver`, `yaml` |
| Server | the core itself, the JDK, `org.hl7.fhir.r4.model`, `org.hl7.fhir.r4.formats`, `org.hl7.fhir.utilities.validation` (`ValidationMessage`), Gson, SLF4J |

A new entry is a change to this list, seen in review. `semver` and `yaml` came with the
definition catalogue (#405): it reads the SUSHI configuration and chooses the versions,
and both libraries only compute.

- **FHIR data, never an object tied to an engine.** The core may hold an R4
  `StructureMap`. It may not hold an `Element`, a `FHIRPathEngine` or an
  `IWorkerContext` (`org.hl7.fhir.services`), which need a live engine, nor the
  engine's own model (`org.hl7.fhir.model`), which has a second `StructureMap`.
- **Files.** The server's core reads and writes files with `java.nio`: paths are the
  input of its API, and the output folder is part of a validation run. The extension's
  core does not use `fs`: the text of a map comes from an editor, saved or not, and the
  packages come through a port (#405).
- **No Spring and no Jackson** in the server's core: `config` builds its objects.

### The engine port

The port opens a session, and the engine operations exist on the session only:

```java
try (EngineSession session = engine.open()) {
    StructureMap map = session.parse(fml);
    List<ValidationMessage> findings = session.validate(json);
    String result = session.transform(data, map);
}
```

- An open session keeps the engine: every operation sees the same one, and a package
  load waits until the session is closed (ADR 0011).
- Loading a package is an operation of the port itself, not of a session, since it
  replaces the engine.
- The adapter owns the lock, the registration of a parsed map, the lookup of missing
  definitions, the hint about the transformation limits, and the sorting of the
  engine's exceptions into domain errors. These errors keep the engine's failure as
  their cause, which the run writes to its result file. The server's own failures
  (exhausted JVM, broken classpath, failed assertion) pass through unchanged and stay
  `internal` (ADR 0008).
- A FHIRPath evaluation is one operation of the session. Its modules follow Matchbox's
  internals, so they move into the adapter. It returns values of the core: a type, a
  path, and a value already turned into a Gson tree while the engine is held. One
  module of the core then writes the JSON that REST and the agent tools share.
- The core sees a package load as one operation and holds only its result
  (`PackageLoad`, `PackageId`, `MissingPackage`). `PackageLoader` moves to `engine`;
  `PackageResolver` and `PackageSource` stay in `packages`, with `NpmPackage`.

### How it is enforced

- **Extension**: ESLint's `no-restricted-imports` on `src/core/`, as an `error`
  (ADR 0005), from #398. It also covers type imports.
- **Server**: ArchUnit, a test dependency, called from a plain `@Test`, from #401. One
  rule holds the list above; another lets only `engine` use `ch.ahdis.matchbox`, with
  `service` as an exception until #402.

### What stays as it is

- No port around pure modules (map diagram, source locator), nor around modules that
  are already adapters (map diagram panel, token mismatch).
- No generic "file system" or "notification" port.
- The direct Java check of ADR 0007.
- The extension and the server each resolve their own packages (ADR 0009).
- `/health`, `/shutdown` and the load at startup do not go through the core: they are
  about the life of the process, not about maps.

## Considered options

- **Every FHIR type but `MatchboxEngine`.** Rejected: `Element` and the FHIRPath engine
  would bring the engine back in without its name.
- **Our own copies of the FHIR types.** Rejected: a shallow module, and a conversion to
  maintain, to hide types that are the language of the domain.
- **Isolated engine calls with a separate `hold()`**, as today. Rejected: nothing stops
  a caller from forgetting the hold, and a package load may then replace the engine in
  the middle of a run.
- **A function passed to the port** (`withSession(session -> …)`). Rejected: a run throws
  several checked exceptions, which go through a lambda badly.
- **A full `core/`, `ports/`, `adapters/` tree.** Rejected: it moves every file, and
  takes a port away from the module that explains it.
- **No move, with the core's files listed in the rule.** Rejected: the place of a file
  would not say which rule it follows, and a new file would follow none.
- **A list of forbidden imports.** Rejected: a core module could import an adapter,
  which imports `vscode`, unseen.
- **A test of our own that reads the `import` lines.** Rejected: it misses names written
  in full, which this code uses. ArchUnit reads the bytecode.
- **A Maven module for the core.** Rejected: stricter, but it complicates the build and
  the release for one jar.
- **The package resolution in the core.** Rejected: it works on `NpmPackage`, alternates
  with calls to the engine, and is already tested without one.

## Consequences

- Tests of the core use short fakes: no `vscode` stub, no mock of `MatchboxEngine`.
- An upgrade of Matchbox touches `engine`, unless it changes the R4 model.
- Moving a class also means updating the paths that name it, such as
  `spotbugs-exclude.xml`.
- `no-restricted-imports` does not see a dynamic `import()`: review has to.
- ArchUnit must support the Java version we compile for. Its documentation gives Java 8
  to 25; we are on 17 (ADR 0006).

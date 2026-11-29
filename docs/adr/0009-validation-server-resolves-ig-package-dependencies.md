# 9. The validation server resolves the dependencies of IG packages

Date: 2026-11-29

## Status

Accepted.

Comes from #292. It was found while starting the reference corpus (#246), part
of the wayfinder map #245.

## Context

The validation server knew the R4 core and **one** `package.tgz`, never the
packages that IG depends on, such as `hl7.fhir.fr.core` or `hl7.fhir.uv.sdc`.
Maps were validated and run without the profiles, extensions and terminology of
those packages. There were two causes:

- in matchbox-engine 4.1.21, `MatchboxEngine.loadPackage(InputStream)` empties
  the package's `dependencies` before loading it. Its Javadoc says so: "no
  recursive loading will be performed";
- `/api/matchbox/resetAndLoadEngine` takes a single `path`. The `-ig` arguments
  at startup go through the same code.

The extension already downloads the dependencies listed in `sushi-config.yaml`
into `~/.fhir/packages`, for completion. It uses the package servers of
`~/.fhir/fhir-settings.json` and the default ones, as the engine's
`FilesystemPackageCacheManager` does.

## Decision

The server resolves the dependencies of the package it loads:

- **Source of truth**: the `dependencies` of the `package.json` inside the
  package, not `sushi-config.yaml`. This applies to `/resetAndLoadEngine` and
  to `-ig` at startup alike. The API does not change: it still takes one
  `path`.
- **Scope**: the transitive closure, breadth first. Each package is loaded
  once. The packages the engine embeds are skipped, whatever version an IG asks
  for: `hl7.fhir.r4.core`, `hl7.terminology`(`.r4`),
  `hl7.fhir.uv.extensions`(`.r4`) and `hl7.fhir.uv.xver*`.
- **Where packages come from**: the package cache, through a narrow
  `PackageSource` interface. Its production adapter is
  `FilesystemPackageCacheManager`, which looks in the cache folder first, then
  on the package servers, and adds what it fetches to the cache. The folder is
  the `mapbuilder.packages.cache` property, `~/.fhir/packages` by default. It
  is the extension's cache, so a project opened once with network access also
  works offline.
- **`dev` and `current`**: no special case. The cache resolves them (`#dev`,
  then `#current`, then build.fhir.org).
- **Two versions of a package**: the nearest to the IG wins, since the
  traversal is breadth first. The conflict is logged, not reported.
- **A dependency that cannot be found or loaded does not fail the load.** It is
  reported in the response with a generic reason. Its cause goes to the log
  (ADR 0004). Only the IG package itself failing fails the load.
- **Loading**: every dependency goes through `MatchboxEngine.loadPackage`, like
  the IG package. That keeps the lazy loading of terminology and the Windows fix
  of #276. A package read from the cache folder is turned back into a tgz first;
  its files must be read (`loadAllFiles`) before `save`, which otherwise writes
  only the manifest and the index.
- **Response** of `/resetAndLoadEngine` on success: `200 application/json`,
  `{"loaded": ["id#version", …], "missing": [{"package": "id#version",
  "reason": "…"}]}`. `loaded` starts with the IG package and does not list the
  embedded packages. When the IG package itself cannot be loaded, the answer is
  a `package-unloadable` problem (ADR 0008).
- **Extension**: it reads that body. When `missing` is not empty, it shows a
  non-modal warning naming the packages, and writes each reason to the output
  channel.

## Considered options

- **The extension resolves and sends several `path` values.** Rejected: the
  extension would read `sushi-config.yaml`, which the built package may not
  match. The standalone jar (`-ig`) would get nothing. The resolution logic
  would be written again in TypeScript, when the engine's cache already resolves
  versions and fetches packages.
- **Fail the load when a dependency is missing.** Rejected: an IG that depends
  on a `#dev` package absent from the cache, such as `aphp.fhir.fr.dm` on
  `aphp.fhir.fr.edsh#dev`, could no longer be loaded at all. Before, it loaded
  without any dependency.
- **An offline mode.** Not done: the cache already answers without network for
  what the extension downloaded.
- **Load the dependencies with the engine's `IgLoader`**, which loads
  recursively. Rejected: it bypasses `MatchboxEngine.loadPackage`, and with it
  the lazy terminology loading and the Windows fix.

## Consequences

- Validation findings change for maps that use profiles of dependencies: the
  engine now knows them. The release notes say so.
- The server may reach the package servers when `/resetAndLoadEngine` is
  called. The first load of a project can take longer. The extension sets no
  timeout on that call.
- Tests never reach the network. They use a fake `PackageSource`, or a
  temporary cache folder with no package server configured.
- At the Matchbox 5 migration (#248), check that `MatchboxEngine.loadPackage`
  still empties the dependencies. If it starts loading them, this resolution
  becomes redundant.

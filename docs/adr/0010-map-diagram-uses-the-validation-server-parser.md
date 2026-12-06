# 10. The map diagram is built from the validation server's parser

Date: 2026-12-05

## Status

Accepted.

Comes from the grilling session on a graphical FML viewer, inspired by TermX's
FML editor (https://github.com/termx-health/termx-fml).

## Context

We want a **map diagram**: a read-only graphical view of a StructureMap, beside
its FML file, made of a **group overview** and one **group diagram** per group
(see `CONTEXT.md`). Something has to turn FML text into the structure the
diagram draws.

- The extension has no FML parser. Its completion and syntax highlighting do
  not build a syntax tree.
- The validation server already parses FML with Matchbox's
  `StructureMapUtilities`, through `/api/matchbox/parse`, but answers only
  "structureMap is parsed!".
  _Amended 2026-12-05:_ no longer true: per the decision below, `/parse`
  answers the StructureMap as `application/fhir+json` (#312).
- That parser keeps no source positions: groups and rules carry no line or
  column, only the lexer's error carries one.
- termx-fml is an MIT Angular 21 application, built on Drawflow, that edits
  StructureMap JSON (never FML text) and stores its own layout in an
  `fml-export` extension. It can be embedded in an iframe and talked to with
  `postMessage`. It is not published as a package.

## Decision

- **One parser, the engine's.** `/api/matchbox/parse` returns the parsed
  StructureMap as JSON. The extension builds the map diagram from that JSON
  only. There is no FML parser in TypeScript.
- **Refresh on save.** The diagram follows the active FML file and is rebuilt
  when the file is saved, since the server reads the file from disk. Opening the
  diagram starts the validation server if it is not running.
- **Errors replace the diagram.** When the map does not parse, the view shows
  the parser's error and its position, not a stale diagram.
- **Back to the source by name.** Without positions, a node leads to the text by
  searching for its group's name, or its rule's explicit name. A rule without a
  name leads to its group.
  _Amended 2026-12-05:_ the parser invents a name for every rule written in the
  simple syntax (`fixName`, the literal `vvv`), so in the StructureMap every
  rule has a name and an explicit one cannot be told from a generated one. A
  rule is therefore searched for only as a name **between double quotes**, the
  syntax of an explicit name, and only inside its group's text; otherwise the
  node leads to its group. One module, the source locator, holds this rule
  (#316).
- **One parse per change.** `/parse` also registers the map in the engine, so it
  is not a pure read. The extension parses each file once per change and
  publishes the result to the diagnostics and to the diagram; the diagram never
  calls the server itself (#312). _Added 2026-12-05._
- **Our own renderer.** A light webview: layout with elkjs, drawn in SVG,
  coloured with VS Code's theme variables. _Amended 2026-12-05:_ elkjs runs in
  the extension host, inside the map diagram module, which hands the webview a
  laid-out scene; the webview only paints it, so the step from StructureMap to
  layout is tested (#313). termx-fml is a source of ideas for
  the node model, not a dependency.
- **A group diagram follows the map's own names.** _Added 2026-12-06:_ a
  variable named by `… as name` is a box named `name` that stands for the
  element it names (`= src.a`), between that element and the transforms that use
  it. A rule that only names its sources has no box: its variables carry its
  name. A rule gives one box per target, named by its transform and carrying the
  rule's name; its sources, with their where, check and log, go to the first.
  A parameter that names a variable joins that variable to its transform, so the
  targets of a rule chain. A variable named only inside a FHIRPath expression
  (`evaluate`, `%name`) is not joined.
- **A group call is joined to its arguments.** _Added 2026-12-06:_ each
  variable a `then g(…)` call passes is joined according to the mode of the
  matching input of `g`. A target variable the rule makes is passed by
  reference: the rule creates it, it feeds the call, and the call, not the
  variable, leads to the element it stands for (`create → hopital → Hopital →
  tgt.partOf`). The call feeds any other variable passed as a target, since `g`
  fills it (`Ufr(structure, tgt)` → `tgt`). A variable passed as a source, when
  the rule's own targets make it (`-> (…) as etab`), feeds the call. Otherwise
  the source reaches the call through the rule, which carries its where. The rule leads to the call unless the call reads only variables the
  rule makes. For a group of an imported map, whose inputs are unknown, a target
  input or a target variable is taken as a target, and anything else as a
  source.

## Considered options

- **An FML parser in TypeScript.** It would give a live, offline diagram, even
  of a map that does not compile, and source positions for every node.
  Rejected: a second parser can disagree with the engine, and the diagram would
  then show a map the engine does not run. That is the kind of difference the
  extension exists to avoid.
- **Both parsers**, TypeScript for the live view and the server to check.
  Rejected: all the cost of the TypeScript parser, and two answers to reconcile.
- **Embed termx-fml in the webview.** Rejected: it brings Angular, ng-zorro and
  Drawflow for a view we want read-only, its editing does not write FML, and its
  layout state (`fml-export`) would be one more thing to keep beside the file.
- **Keep source positions by patching Matchbox.** Rejected: a fork to maintain
  for navigation that name search mostly gives.

## Consequences

- The diagram needs the validation server, and a map that parses. A map being
  typed is not drawn until it is saved and parses.
- Navigation to a rule without an explicit quoted name is only as precise as its
  group.
- elkjs is part of the extension's bundle, not only of the webview.
- The diagram model depends on the StructureMap shape that Matchbox produces.
  At the Matchbox 5 migration (#248), check that `/parse` still returns the same
  structure.
  _Amended 2026-12-06:_ with 5.0.0, targets lose `contextType: "variable"` and
  the narrative keeps comments; nothing else changes. The diagram does not read
  either, and its corpus tests pass on the regenerated `parse.json`.
- Turning StructureMap JSON into the diagram model is a pure function, tested
  without VS Code or the server.

# FHIR MapBuilder

A VS Code extension for authoring FHIR Mapping Language (FML) files, backed by a local service that compiles, validates and transforms them with the Matchbox engine.

## Language

**Validation server**:
The local service bundled with the extension that compiles, validates and transforms a StructureMap on the extension's behalf.
_Avoid_: Backend, API server, Matchbox

**API token**:
The secret that proves a request to the validation server comes from whoever started it: the extension, or the operator of a standalone jar.
_Avoid_: API key, password, session

**Mismatched server**:
A validation server that answers `/health` but rejects the extension's API token, because whoever started it used a different one.
_Avoid_: Stale server, foreign server

**Output folder**:
The per-run folder that receives the parameters log, the transformation result and the quality report.
_Avoid_: Results directory, generated folder

**Wrong result**:
The extension reports a validation verdict or a transformation result that differs from what the engine should give for the same StructureMap and inputs: a false success, a false error or a wrong output, whatever the root cause (ours or Matchbox's). Crashes, hangs and UI problems are ordinary bugs.
_Avoid_: Incorrect output, false positive

**Reference corpus**:
The StructureMaps and inputs, with the outputs captured on a known engine version, against which a change of engine or platform is checked for wrong results.
_Avoid_: Golden files, snapshot tests, fixtures

**Map diagram**:
The read-only graphical view of a StructureMap, shown beside its FML file; the FML text stays the only thing the user edits.
_Avoid_: Visual editor, graph, preview

**Group overview**:
The part of a map diagram that shows the map's groups and which group calls which.
_Avoid_: Map graph, call graph

**Group diagram**:
The part of a map diagram that shows, inside one group, how data flows from its variables through its rules to other variables and to the groups it calls.
_Avoid_: Rule graph, flow chart

**Source locator**:
What finds, in the FML text, the group or rule a map diagram box stands for, so a click on the box can select it in the editor.
_Avoid_: Source map, position index

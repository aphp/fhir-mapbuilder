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

**Server consumer**:
A VS Code window that has declared that it uses the **validation server**, and so keeps it running. An AI agent outside VS Code is not one, even while it calls an **agent tool**.
_Avoid_: Client (anything that sends a request), subscriber, session

**Validation run**:
One compilation, validation and transformation of a StructureMap on a data file, which leaves its files in an **output folder**.
_Avoid_: Execution, job

**Output folder**:
The folder that receives the files of each **validation run** (parameters log, transformation result, **quality report**, **result report**), each prefixed with the run's timestamp.
_Avoid_: Results directory, generated folder

**Quality report**:
The validator's findings on the StructureMap of a **validation run**.
_Avoid_: QA, validation report

**Result report**:
The validator's findings on the transformation result of a **validation run**, with how much of the result could be checked. A checked result may still have errors.
_Avoid_: Result QA

**FHIRPath evaluation**:
One FHIRPath expression evaluated on a data file, with values for the map's variables: elements inferred from the rules of the map, or what the user gives. It runs no map and leaves no file, unlike a **validation run**.
_Avoid_: FHIRPath run, expression test

**Missing definition**:
A StructureDefinition that is not in the loaded packages, and that a StructureMap declares as a source or a target, or that is the type of the data file of a **FHIRPath evaluation**. The evaluation cannot start without it. In a map, it is blocking when it is the map's first source or first target: the transformation cannot start without it. A map that lacks only other ones may still run.
_Avoid_: Missing profile, unknown structure, missing dependency (a package, not a definition)

**Definition catalogue**:
What the extension knows of the StructureDefinitions in the packages of the project, so that completion can propose the elements of a map's source or target. It is separate from the packages loaded in the **validation server**: a definition may be in one and not in the other.
_Avoid_: Definition provider, FHIR entities, package cache (where the packages are stored)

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

**Source input**:
A `source` parameter of the group a **group diagram** shows.
_Avoid_: Source (alone: a rule's sources are something else)

**Target input**:
A `target` parameter of the group a **group diagram** shows.
_Avoid_: Target (alone: a rule's targets are something else)

**Source locator**:
What finds, in the FML text, the group or rule a map diagram box stands for, so a click on the box can select it in the editor; and the groups of the text, with the one a position is in, for a **FHIRPath evaluation**.
_Avoid_: Source map, position index

**Agent tool**:
An operation of the **validation server** that an AI agent can call on its own, from VS Code or from another client.
_Avoid_: MCP tool, LM tool, command

## Overview
FHIR MapBuilder is a Visual Studio Code extension designed to facilitate the edition of FHIR StructureMap resources
using FHIR Mapping Language (FML).

FHIR® is the registered trademark of HL7 and is used with the permission of HL7.
Use of the FHIR trademark does not constitute endorsement of the contents of this repository by HL7

This extension assists users by offering the following features:
- Syntax highlighting
- Autocompletion
- FML templates
- StructureMap validation on test data
- A read-only map diagram beside the FML file

### Java 17 or later
This application requires a Java Development Kit (JDK), version 17 or later, to run.
Please ensure that Java 17 or later is installed and correctly added to your system's PATH.
#### Installation Tips:
You can download Java 17 or later from the official Oracle JDK website or use OpenJDK 17 or later.

After installation, run java -version in your terminal to verify that the correct version is active.

## FML execution on test data
This function works thanks to the java package fhir-mapbuilder-validation.jar: the springboot REST API based on
[the matchbox-engine](https://github.com/ahdis/matchbox), provided in the target folder. This release bundles
matchbox-engine 5.0.4.

There is only one engine running, regardless the number of VSCode instance running. It is therefor strongly discouraged to have two FHIR IG oppened in two VSCode instances simultaneously.

This function have 3 inputs:
- **FML file** to test (required)
- **JSON file**, that is an instance of the source StructureDefinition - as defined in the fml file to test (required)
- **Implementation Guide (IG) package** that contains the StructureDefinition (logical model) that are declared `as sources` in the fml `uses` (optional).

It may generate 4 files in the **fml-generated** folder:
- YYYY_MM_DD_HH_MM_SS_result.json: Stores the transformation result of the FML with the dataset (the output of the $transform operation).
- YYYY_MM_DD_HH_MM_SS_result-report.json: The result report, that is the validator's findings on the transformation result, written after every successful transformation. The result is checked against its own type (FHIR resource or logical model) and against the profiles of its `meta.profile`.
- YYYY_MM_DD_HH_MM_SS_qa.json: The quality report, that is the validator's findings on the FML, when there are any.
- YYYY_MM_DD_HH_MM_SS_params.log: Logs the files used during the process, including the FML file and the test instance.

When the transformation succeeds, a message sums up the result report, and its "Open result report" button opens the
file. The `status` of the report says how much of the result was checked: `checked`, `partially-checked` (a profile was
not found, for example) or `not-checked` (the type of the result is unknown, for example). Errors on the result do not
prevent the result file from being written.

Additional information is also displayed in the FHIR MapBuilder Validation output channel of Visual Studio Code.

This function is called from an open fml file by right-clicking anywhere in the editor. Three options are available:

### Validate StructureMap (With input selection)

1. Select the "Validate StructureMap (With input selection)" option.
2. Select the json test file

The file is kept in the `FhirMapBuilder.dataFile` setting for the next commands: in your user settings, or in the
workspace settings when they already define it. In that case `.vscode/settings.json` changes, which shows in git if the
file is versioned.

After few seconds, the results are available in the **fml-generated** folder.

![Validate StructureMap](ext-images/validation-with-selection.gif)

### Validate StructureMap (Current input)

1. Select the "Validate StructureMap (Current input)" option.

The json test file, selected during a previous execution, is used automatically.

After few seconds, the results are available in the **fml-generated** folder.

![Validate StructureMap](ext-images/validation.gif)

### Load current package and Validate StructureMap

1. Select the "Load current package and Validate StructureMap" option
2. the package.tgz file available in the output folder is automatically loaded in the matchbox-engine, then all the fml files in the repo are parsed again. If the package cannot be loaded, the command stops there. The fml file open when the command starts is the one validated, even if you open another one meanwhile.
3. Select the json test file

After few seconds, the results are available in the **fml-generated** folder.

![Validate StructureMap](ext-images/load-engine.gif)

#### Technical insight

When you open a folder that contains FML files, in a subfolder too, a matchbox-engine starts. Opening a single FML file
starts it as well. If it cannot start, without Java for example, a notification says why.

The current \output\package.tgz file (assuming that the user is working on a FHIR IG), and all the fml files in the repo are loaded in the engine.

* Every VS Code window shares this server. It stops by itself about 30 seconds after the last window that uses it has
  closed, or up to 90 seconds after that window has crashed. A jar started by hand keeps running.

* Any evolution in fml files in the repository (modification or creation) is automaticaly detected and lead to the loading of the modified fml file.

* Building the IG is also detected (output/qa.json creation specifically) and lead to the loading of 'output/package.tgz', then of all the fml files in the repo.

* When all the fml files are loaded, their errors go to the "FHIR MapBuilder Service" output, without a notification. The
  Problems panel shows the syntax errors too. A file that you create or change afterwards still gets a notification
  if it does not parse.

#### Configuration
The `FhirMapBuilder.javaVmArgs` setting lets you pass extra JVM arguments to the matchbox java process (inserted
before `-jar`), notably memory settings such as `-Xmx4g -Xms512m` if the engine runs out of heap on large packages.
Leave it empty to use the JVM defaults.

The same setting changes the limits of a transformation, 1,000,000 rules and 60 seconds by default. For example,
`-Dmapbuilder.transform.max-rules=5000000 -Dmapbuilder.transform.max-millis=300000` raises both, and `0` removes a
limit. An error that names one of these properties means that its limit stopped the transformation.

* A server that is already running keeps its settings, even when the window is reloaded. Run the command **FHIR MapBuilder:
  Restart Validation Server** to apply a change to `javaVmArgs` or `javaExecutablePath`, or after an update of the
  extension. It needs no window reload, except for a new `port`. When other VS Code windows use the server, it says how
  many and asks you to confirm; so it does when it runs a version too old to know them.
* The extension offers this restart when it finds a server of another version or with other Java settings, never on its
  own. The windows of projects with different settings share one server: the last restart decides.
* The engine is shared by every VS Code window and every agent. With a higher limit, a slow map makes them wait until it
  ends.
* A value that is not a whole number, 0 or more, stops the server at startup: see the "FHIR MapBuilder Service" output.

#### Troubleshooting
**"StructureDefinition … is not in the loaded packages"**: the map declares, in `uses`, a source or a target that the
engine does not know. "(and 9 more)" counts the other missing ones. The "Load package and run again" button loads
output/package.tgz and parses the maps of the workspace, then runs the same map on the same data file again. If the package does not contain the definition
either, a second message says so: check that the IG that defines it is a dependency of your IG, and that it could be
loaded. A FHIRPath evaluation shows the same message and button when the type of the data file, such as a logical model,
is not loaded.

The FHIR MapBuilder use the output/package.tgz file to configure the matchbox-engine, which is the standardized place to
store the package in a FIG building process. However, depending on your use case, you may not need such package.
There is no control for the `Validate StructureMap (Current input)` feature to make it fast to use. If there is no
package while it should, the validation won't success (of course). In such scenario, you'll find a message in the error
output file with the `"messageId": "TYPE_SPECIFIC_CHECKS_DT_CANONICAL_RESOLVE"`. This error also happen if the wrong
package is loaded.

**Out of memory / heap errors**: prefer setting `FhirMapBuilder.javaVmArgs` (e.g. `-Xmx4g`) as described above. Until
that setting is available (older extension versions), a workaround is to set a persistent `JAVA_TOOL_OPTIONS`
environment variable for your Windows user account, which every JVM picks up automatically:
```powershell
[System.Environment]::SetEnvironmentVariable("JAVA_TOOL_OPTIONS", "-Xmx4g", "User")
```
This applies to all Java processes run by your user account (not just this extension) and requires a restart of
VS Code (or a re-login) to take effect. Remove it with the same command using an empty string once
`FhirMapBuilder.javaVmArgs` covers your needs.

**"The validation server on port … was started with a different API token"**: the extension reuses whatever server
already answers on `FhirMapBuilder.port`, but that server rejects the extension's API token, so every validation
fails. It happens when an older server is still running after an extension update, or when a jar was started by hand.
The extension cannot stop that server itself (stopping it requires the token). Either:

* stop the `java` process that listens on that port (Task Manager, or `netstat -ano` to find its process id), then
  reload the VS Code window, so the extension starts a server with its own token;
* or set `FhirMapBuilder.port` to a free port and reload the window.

The "Show log" button of the message opens the "FHIR MapBuilder Service" output with the same steps.

## FHIRPath evaluation

To try an expression of a `where`, a `check` or an `evaluate` without running the map:

1. Open the FML file and select the expression, if it is already written.
2. Run "Evaluate FHIRPath Expression in FML" from the context menu or the command palette.
3. Check the data file, shown with its folder: it is the one of the validation commands, and may come from another
   project. Press Enter to keep it, or choose another file, which the validation commands will use too.
4. If asked, pick the group that holds the expression. The group the cursor is in is used without asking, and so is the
   only group of a map. Otherwise the cursor is outside any group, which happens when you right-click below the text:
   pick a group, or "No group" for an expression without the variables of the map.
5. Check the expression in the input box. **It is evaluated on the input resource, not on the current element of a
   rule**: `where (url = 'latitude')` has to be written from the root, such as
   `Patient.address.extension.where(url = 'latitude')`.
6. If asked, say what a variable of the map stands for. The extension follows the rules of the map, without running it,
   up to that group, and finds the elements of the data file each variable can hold:
   - **one element**: it is used without asking;
   - **several**: pick one in the list, or "Type a value...". When the expression is written as such in the group, the
     list only has the elements of its rules;
   - **none**: give a type and a value, as plain text without quotes.

   A variable the map creates, such as the id of a resource, has no value in the data file: a message says so, and the
   evaluation stops. For a variable of another group, written with its `%`, pick the right group, or keep the group and
   type a value.

The result opens beside the editor, as JSON: the expression, the data file, the group, the variables used, each with
its type and its path or value, and the items found, each with its type, its path in the data file and its value. An
empty list means that nothing was found.

A variable of the group written without its `%`, as in `where (acte.patientId = '1')`, is read as the variable. In the
argument of a function, such as `Patient.name.where(family = 'X')`, a field of the element comes first, as in a map.
Without its `%`, a variable of another group is read as a field of the resource, often with an empty result: check the
group in the result.

Limits:

- The map and the data file are read from the disk: save them first. The maps it imports must have been opened or be in
  the IG package.
- When the map does not parse, or with "No group", the variables are not inferred: write them with their `%`, and give
  each a type and a value.
- A group that nothing calls has no elements unless its source input has a type, for example `source src : Patient`.
- On a logical model, write the path without the type: `patient.nom`, not `ehr.patient.nom`, which finds nothing.
- The data file is in JSON and has a `resourceType`. When that type is a logical model whose package is not loaded, a
  message offers to load the package and run the evaluation again.

## Templates

To use a template, you need to apply it. There are two possible methods.

### "fill with template" function in a new document

1. Open a new text file using the ```Ctrl + N``` command.
2. Click on "Fill with template". A dropdown menu will appear, allowing you to choose which template to apply.
3. Select "FML Template", and the template will be applied.

### Using the Extension Command

1. Right-click in the text area of any open file
2. Select "Insert template FML", and the template will be inserted.

## Autocompletion

Autocompletion works with the FHIR core package.

It uses the `uses` and `group` definitions to provide suggestions. In a file with several groups, it uses the inputs of the
group the cursor is in.

The extension supports autocompletion for FHIR objects and their attributes when the user types in a .fml file.

Autocompletion for attributes is triggered when an object is followed by a dot (.), e.g., `Patient.`.


![Autocomplete](ext-images/autocomplete-part1.gif)

## Map diagram

The map diagram is a read-only drawing of the map, shown beside its FML file, like Markdown's preview. The FML text
stays the only thing you edit.

Open it on an `.fml` file with the "Open Map Diagram to the Side" button of the editor title bar, the command of the
same name, or `Ctrl+K V` (`Cmd+K V` on macOS).

- It starts on the **group overview**: one box per group of the map, and an arrow from each group to the groups it
  calls. A dashed arrow is a call the engine resolves by the types of the source and target, drawn only when the rule
  declares its source's type (`src.a : T as a -> …`) and only to the groups of the map itself. A greyed group is
  defined in an imported map.
- Click a group to open its **group diagram**: the group's inputs and the variables its rules introduce, each rule
  between the paths it reads and the paths it writes, and the groups it calls. "Overview" goes back.
- Click a group or a rule to select it in the FML text; click a called group to open its diagram.
- Drag to pan, use the mouse wheel to zoom, and "Fit" to see the whole diagram.
- "Export SVG" saves the diagram as an SVG file, in the colours of the current theme.

The diagram follows the active FML file and is rebuilt each time the file is saved. It comes from the validation
server's parser, which is started if it is not running. When the map does not parse, the view shows the parser's
message and a link to its position instead of the diagram.

## Agent tools (MCP)

AI agents can call the validation server on their own, through the Model Context Protocol (MCP). The server offers
four agent tools, which take absolute file paths:

- `parse_structure_map`: parses an FML file and returns its StructureMap, as FHIR JSON. It changes nothing.
- `validate_structure_map`: compiles an FML file, validates the StructureMap, transforms a data file with it and
  validates the result, like the validation commands. It returns the transformation result, the quality report and the
  result report, and writes them into the output folder the agent gives (the validation commands use `<workspace>/fml-generated`).
- `evaluate_fhirpath`: evaluates a FHIRPath expression on a data file, and returns the items found. It finds the values
  of the map's variables from the FML file, or gives the agent the elements to choose from. It changes nothing.
- `load_ig_package`: resets the engine and loads an IG package (`.tgz`) with its dependencies. The engine is shared by
  every VS Code window and every agent, so agents should ask before they call it.

An FML syntax error, a transformation error, a missing definition, a FHIRPath error, an unreadable or invalid file or
an IG package that cannot be loaded comes back to the agent as the tool's error, with the line and column of a syntax
error and the list of the missing definitions, so it can correct the map or the expression, or load the right package.

**In VS Code**, agents (Copilot agent mode and the other chat extensions that use VS Code's MCP servers) see the
tools with no setup: the extension declares the server, with its API token. Once the extension is active, it starts
the server when an agent first uses the tools, and says why if it cannot. If the tools still fail, opening a folder that
contains FML files, or an FML file, starts the server.

**Outside VS Code** (Claude Code, Cursor…), run the command **FHIR MapBuilder: Copy MCP Server Configuration** and
paste the JSON it copies into your client's MCP configuration, such as a `.mcp.json` file. It holds the URL of the
server and the API token: keep it out of version control. The server must already run: VS Code open on a folder
that contains FML files or on an FML file, or the standalone jar, which logs its token at startup when none is given
(see the validation server's README). An agent
does not keep the server running: it stops once no VS Code window uses it, even if the agent still needs it.

A request with a wrong token gets `401` with the message "The API token does not match the validation server's." and
no authentication challenge. A port change applies after a window reload: copy the configuration again.

## Contributing and support

- **Developer documentation**: how the project is built, tested and organised, in the [repository README](https://github.com/aphp/fhir-mapbuilder).
- **Contribute**: see [`CONTRIBUTING.md`](https://github.com/aphp/fhir-mapbuilder/blob/main/CONTRIBUTING.md).
- **Report a bug**: [open an issue](https://github.com/aphp/fhir-mapbuilder/issues/new/choose).

## 📜 License

This project is licensed under the [MIT License](LICENSE.md).

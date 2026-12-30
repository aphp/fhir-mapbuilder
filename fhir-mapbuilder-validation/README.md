# Validation for FHIR MapBuilder

The goal of this project is to implement a REST API base on [The MatchBox Engine](https://github.com/ahdis/matchbox), from agile health data
information systems, that allows the FHIR MapBuilder extension to perform compilation, validation, and transformation of an
FML (FHIR Mapping Language) file provided by MatchBox through REST calls.

This application helps the alignment designer use FML without errors by ensuring syntactic validation.

## MatchBox Engine Dependency

The project use the MatchBox Engine dependency, specifically version 3.9.12.

## Authentication

The server only listens on the loopback interface. Every endpoint except `GET /health` requires the API token in the
`X-MapBuilder-Token` header. A missing or wrong token gets `401 Unauthorized` with an `application/problem+json` body
of type `urn:fhir-mapbuilder:problem:token-rejected`, and no `WWW-Authenticate` header (ADR 0011).

- Started by the VS Code extension, the server receives the token through the `MAPBUILDER_API_TOKEN` environment
  variable. The extension generates it once and keeps it in VS Code's secret storage.
- Started by hand, set `MAPBUILDER_API_TOKEN` yourself. If it is unset, the server generates a token at startup and
  logs it once (`API token (generated): ...`).

```shell
MAPBUILDER_API_TOKEN=change-me java -jar fhir-mapbuilder-validation.jar
```

## Limits of a transformation

The engine stops a transformation that runs too many rules or takes too long. Two properties, read when the server
starts, change these limits:

| Property | Limit | Default |
| --- | --- | --- |
| `mapbuilder.transform.max-rules` | Number of rules a transformation may run | 1,000,000, set by the engine |
| `mapbuilder.transform.max-millis` | Duration of a transformation, in milliseconds | 60,000, set by the engine |

```shell
java -Dmapbuilder.transform.max-rules=5000000 -jar fhir-mapbuilder-validation.jar
```

`0` means no limit. Any other value than a whole number, 0 or more, stops the startup. The error of a transformation
stopped by one of these limits names the property to change.

A transformation keeps the engine for itself: with a higher limit, a slow map makes every other client wait longer.
Groups that call each other more than 500 levels deep are always stopped: no property changes this.

## API Endpoints

### Validate FML Mapping

#### Endpoint: GET /api/matchbox/validate

**Parameters:**

- ```source``` (String) - The path of the source FML file.

- ```data``` (String) - The path of the data to be transformed.

- ```output``` (String) - The output path for the transformed data.

**Response:**

- ```200 OK``` - The transformation succeeded. The body is JSON, the same as the result of the
  `validate_structure_map` agent tool (see [the fields of a validation run](#the-fields-of-a-validation-run)).

- ```422 Unprocessable Content``` - The FML has a syntax error, or the engine cannot transform the data with the map.
  When it fails because the first source or the first target structure of the map is not in the loaded packages, the
  `application/problem+json` body (ADR 0008) is of type `urn:fhir-mapbuilder:problem:definition-missing`. Its
  `missingDefinitions` lists every source and target structure that is absent, the blocking one first: load the IG
  package that has them, then validate again.

  ```json
  {
    "type": "urn:fhir-mapbuilder:problem:definition-missing",
    "title": "Missing definition",
    "status": 422,
    "detail": "StructureDefinition http://example.org/StructureDefinition/A is not in the loaded packages.",
    "missingDefinitions": [{ "url": "http://example.org/StructureDefinition/A", "mode": "source" }]
  }
  ```

- ```500 Internal Server Error``` - A file cannot be read, or an unexpected issue.

**Example Request:**

```shell
curl -X GET -H "X-MapBuilder-Token: $MAPBUILDER_API_TOKEN" "http://localhost:8080/api/matchbox/validate?source=path.example.fml&data=path.input.json&output=path.output"
```

### Evaluate a FHIRPath Expression

#### Endpoint: POST /api/matchbox/evaluateFhirPath

Evaluates one expression on the input resource of a data file, a FHIR resource or an instance of a loaded logical
model. It runs no map and writes no file. Neither the expression nor the values are logged.

**Body (JSON):**

- ```expression``` (String) - The FHIRPath expression. On a logical model, write the path without the type:
  `patient.nom`, not `ehr.patient.nom`, which finds nothing.

- ```data``` (String) - The path of the data file, in JSON, with a `resourceType`.

- ```source``` (String, optional) - The path of the FML file the expression comes from. The variables without a value are
  inferred from it: the server follows the rules of the map on the data file, source side only and without transforming,
  and finds the elements each variable can hold. A variable of the group is then also recognised without its `%`, unless
  it follows a dot or, in the argument of a function, the element has a field of that name.

- ```group``` (String, optional) - The group that holds the expression, in this map or in one it imports. Needed with
  `source`. An imported map must be known to the engine: parse it first.

- ```variables``` (Object, optional) - The values of the map's variables, by name without the `%`: `{ "path" }`, an
  element of the data file, by one of the paths of `candidates` below, or a text, `{ "type", "value" }`,
  where `value` is plain text and `type` is `string` (the default), `integer`, `decimal`, `boolean`, `date`, `dateTime`,
  `time` or `code`. The standard constants (`%resource`, `%context`, `%ucum`…) cannot be redefined.
  Without `source`, a variable needs its `%`: otherwise the name is read as a field, and gives an empty result.

**Response:**

- ```200 OK``` - The items found, in the same JSON as the `evaluate_fhirpath` agent tool. An empty list means that
  nothing was found. `value` is the whole JSON of a complex element; a computed value has no `path`.
  `variables` are those the expression used, given or inferred, with their type and their `path` or `value`: a variable
  that can only be one element is used without asking. `mapNotUsed` says why the map given could not be used, for
  example because it does not parse; the evaluation goes on without it.

  ```json
  {
    "items": [{ "type": "string", "path": "Patient.name[0].family", "value": "Dupont" }],
    "variables": { "nom": { "type": "HumanName", "path": "Patient.name[0]" } }
  }
  ```

- ```422 Unprocessable Content``` - `application/problem+json` (ADR 0008) of type `urn:fhir-mapbuilder:problem:fhirpath`
  when the expression or a variable is refused, with the `line` and `column` of a syntax error, and the variables
  without a value in `unboundVariables`; of type `urn:fhir-mapbuilder:problem:definition-missing` when the
  `resourceType` of the data file is not in the loaded packages, with that type in `missingDefinitions`: load the IG
  package that has it, then evaluate again; of type `urn:fhir-mapbuilder:problem:data-invalid` when the engine cannot
  parse the data file for another reason. With `source`, a `fhirpath` problem also has:
  - `candidates`: for each unbound variable, the `elements` to choose from, each with a `label`, a `type` and a `path`,
    or a `value` when the map computes it. When there are none, `reason` is `produced-by-map`, `no-element` or
    `not-in-group`. When the expression is written as such in the group, only the elements of its rules are given;
  - `suggestion`: a change of the map that would give candidates, for a group that nothing calls and whose source input has no type;
  - `mapNotUsed`: as above.

  ```json
  {
    "type": "urn:fhir-mapbuilder:problem:fhirpath",
    "detail": "No value for the variables of the expression: %nom, %patientId.",
    "unboundVariables": ["nom", "patientId"],
    "candidates": {
      "nom": {
        "elements": [
          { "label": "Dupont, Marie", "type": "HumanName", "path": "Patient.name[0]" },
          { "label": "Durand", "type": "HumanName", "path": "Patient.name[1]" }
        ]
      },
      "patientId": { "elements": [], "reason": "produced-by-map" }
    }
  }
  ```

- ```500 Internal Server Error``` - The data file or the FML file cannot be read, or an unexpected issue.

**Example Request:**

```shell
curl -X POST -H "X-MapBuilder-Token: $MAPBUILDER_API_TOKEN" -H "Content-Type: application/json" \
  -d '{"expression":"%birth.toString().substring(0, 4)","data":"path.input.json","variables":{"birth":{"type":"date","value":"1965-09-21"}}}' \
  "http://localhost:8080/api/matchbox/evaluateFhirPath"
```

### Reset and Reload MatchBox Engine

#### Endpoint: GET /api/matchbox/resetAndLoadEngine

**Parameters:**

- ```path``` (String) - The path of the IG package.

The server also loads the dependencies listed in the package's `package.json`, transitively. It looks for them in the
FHIR package cache first, then on the package servers of `~/.fhir/fhir-settings.json` and the default ones. The cache
folder is the `mapbuilder.packages.cache` property, `~/.fhir/packages` by default
(`-Dmapbuilder.packages.cache=...`). The FHIR core packages are not loaded (the engine embeds the R4 ones), nor is a
dependency of another FHIR version than R4, such as an R5 IG: it is listed in `missing`. See ADR 0009.

**Response:**

- ```200 OK``` - The engine was reloaded. The body says what was loaded: the IG package first, then its dependencies.
  A dependency that could not be found or loaded does not fail the request; it is listed in `missing`.

  ```json
  {
    "loaded": ["aphp.fhir.fr.dm#0.1.0", "hl7.fhir.fr.core#2.1.0"],
    "missing": [{ "package": "aphp.fhir.fr.edsh#dev", "reason": "Not found in the package cache or on the package servers." }]
  }
  ```

- ```500 Internal Server Error``` - The IG package itself could not be loaded: `application/problem+json` of type
  `urn:fhir-mapbuilder:problem:package-unloadable` (ADR 0008).

**Example Request:**

```shell
curl -X GET -H "X-MapBuilder-Token: $MAPBUILDER_API_TOKEN" "http://localhost:8080/api/matchbox/resetAndLoadEngine?path=path.ig.package"
```

### Health Check

#### Endpoint: GET /health

**Response:**

- ```200 OK``` - Application is fully initialized.

- ```503 Service Unavailable``` - Application is still initializing.

**Example Request:**

```shell
curl -X GET "http://localhost:8080/health"
```

### Server consumers

A **server consumer** is a VS Code window that has declared that it uses the server (ADR 0013). `{id}` is an identifier the
window chooses.

#### Endpoint: PUT /consumers/{id}

Declares the consumer, or renews its declaration: without a renewal, it expires after 60 seconds.

#### Endpoint: DELETE /consumers/{id}

Withdraws the consumer. Withdrawing one that is not declared is no error.

**Response (both):**

- ```204 No Content```

A server started with `-Dmapbuilder.stop-without-consumers=true`, as the extension does, stops by itself once it has had no
consumer for 30 seconds since it is ready. A call in progress ends first, but an agent or another client that calls the
server is not a consumer. Without this property, the server takes the declarations but never stops for lack of consumers.

```shell
curl -X PUT -H "X-MapBuilder-Token: $MAPBUILDER_API_TOKEN" "http://localhost:8080/consumers/my-window"
```

### Server State

#### Endpoint: GET /server

**Response:**

- ```200 OK``` - The identifiers of the server consumers, and the launch identifier the extension gave with
  `-Dmapbuilder.launch-id`, `null` for a jar started by hand. The extension reads it to know whether the server has its
  version and its Java settings; it does not hold their values.

  ```json
  { "consumers": ["4f1c…"], "launchId": "1.15.0+9b74c9897bac" }
  ```

```shell
curl -X GET -H "X-MapBuilder-Token: $MAPBUILDER_API_TOKEN" "http://localhost:8080/server"
```

### Shutdown Application

#### Endpoint: GET /shutdown

**Response:**

- ```200 OK ```- Application is shutting down.

**Example Request:**

```shell
curl -X GET -H "X-MapBuilder-Token: $MAPBUILDER_API_TOKEN" "http://localhost:8080/shutdown"
```

## Agent tools (MCP)

The server serves the agent tools to AI agents over MCP on `POST /mcp`, on the same port as the REST API, with the
stateless HTTP transport (ADR 0011). The endpoint needs the API token in the `X-MapBuilder-Token` header, like the REST API. The
files and folders are absolute filesystem paths.

| Tool | Parameters | Result |
| --- | --- | --- |
| `parse_structure_map` | `source` | The StructureMap, as FHIR JSON. Read-only. |
| `validate_structure_map` | `source`, `data`, `output` | Compiles, validates, transforms and checks the result, like `/api/matchbox/validate`: see [the fields of a validation run](#the-fields-of-a-validation-run). |
| `evaluate_fhirpath` | `expression`, `data`, `source`, `group` and `variables` (optional) | Evaluates a FHIRPath expression on a data file, like `/api/matchbox/evaluateFhirPath`: the `items` found and the `variables` used. Read-only. |
| `load_ig_package` | `path` | Resets the engine and loads the IG package, like `/api/matchbox/resetAndLoadEngine`: the packages loaded and missing. The engine is shared by every client. |

### The fields of a validation run

| Field | Content |
| --- | --- |
| `transformationResult` | The transformation result. |
| `qualityReport` | The validator's findings on the StructureMap. |
| `resultReport` | The validator's findings on the transformation result: `status`, `reason` and `findings`. |
| `paramsLogFile`, `resultFile`, `resultReportFile` | The paths of the files written in `output`. |
| `qualityReportFile` | The path of the quality report, only when it has findings. |

The result is checked against its own type, FHIR resource or logical model, and against the profiles of its
`meta.profile`. The `status` of the result report says how much was checked, not whether the result conforms:

- `checked`: everything was checked. The result may still have errors: read `findings`.
- `partially-checked`: a profile was not found, or an entry of a Bundle has an unknown type. `reason` says which.
- `not-checked`: the type of the result is unknown, or the validator failed. `reason` says why.

In each case the transformation succeeded: errors on the result never fail the run.

### Failures

A domain problem of ADR 0008 (`fml-syntax`, `transformation`, `definition-missing`, `fhirpath`, `data-invalid`,
`file-unreadable`, `package-unloadable`) comes back as a tool result with `isError: true`, with its type, its message,
the line and column of a syntax error, the `unboundVariables` of a FHIRPath expression with their `candidates`, and the `missingDefinitions` of
a map or a data file. Any other failure of a tool is a JSON-RPC error with a generic message; its detail goes to the server log. A malformed MCP
request gets the SDK's own JSON-RPC error. `/shutdown` is not a tool.

Example configuration of an MCP client, for a server on port 9031 (the port the extension starts it on, unless
`-Dserver.port` says otherwise):

```json
{
  "mcpServers": {
    "fhir-mapbuilder": {
      "type": "http",
      "url": "http://127.0.0.1:9031/mcp",
      "headers": { "X-MapBuilder-Token": "<the API token>" }
    }
  }
}
```

## Packaging the Project

To package the project, Maven is required:

- Use the command mvn clean to remove an old package.

- Use the command mvn package to create a new package.

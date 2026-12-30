# 8. Problem details for validation server errors

Date: 2026-11-29

## Status

Accepted.

Comes from #284. The research behind it is in
`docs/research/0284-typed-validation-server-errors.md`. Also covers #288.

Amended by ADR 0009 (#292): `/api/matchbox/resetAndLoadEngine` answers the
`package-unloadable` type when the IG package itself cannot be loaded.

Amended by ADR 0011 (#338): the mapping is framework-free, shared by REST and
the agent tools over MCP, and a rejected API token answers the
`token-rejected` type.

Amended for #376: the FHIRPath evaluation adds the `fhirpath` and `data-invalid`
types.

Amended for #382: a `fhirpath` problem says what the variables without a value can be.

Amended for #377: a transformation that fails for want of a definition answers the
`definition-missing` type.

Amended 2026-12-30: so does a FHIRPath evaluation whose data file is of a type that is
not in the loaded packages.

## Context

Every failure of `/api/matchbox/parse` and `/api/matchbox/validate` came back
as HTTP 500 with a free-text body. The extension could not tell an error in the
user's map from a failure of the server, and it could not point at the line of
an FML syntax error.

What the engine can tell apart, per the research:

- **FML syntax errors.** The lexer's exception carries a 1-based line and
  column that mark the end of the offending token. Only parse errors have a
  position.
- **Transformation errors.** The engine's text, without a position.
- **Validation findings.** These never fail a request: they go to `qa.json`.

## Decision

Errors of those two endpoints are `application/problem+json` (RFC 9457,
Spring's `ProblemDetail`), with `type` = `urn:fhir-mapbuilder:problem:<name>`:

| `type` | Status | When | `detail` |
|---|---|---|---|
| `fml-syntax` | 422 | the FML parser rejects the map (a `FHIRException`) | the parser's text, without its `Error @l, c: ` prefix, plus `line` and `column` when the lexer gives them |
| `transformation` | 422 | the engine cannot transform the data with the map (writing the output folder is not part of it) | the engine's text |
| `definition-missing` | 422 | the transformation failed, and the first source or the first target structure of the map is not in the loaded packages | our own text, which names the blocking definition, plus `missingDefinitions`: the `{ url, mode }` of every source and target structure that is absent, the blocking one first (the source when both are) |
| `fhirpath` | 422 | `/evaluateFhirPath` only: the expression, or the value of a variable, is refused | the engine's text, or ours for a variable, plus `line` and `column` in the expression when the lexer gives them, and `unboundVariables`, the names without a value; when the request names the map, also `candidates`, `suggestion` and `mapNotUsed` (#382, below) |
| `data-invalid` | 422 | `/evaluateFhirPath` only: the data file can be read, but the engine cannot parse it, and its type is not missing (`definition-missing`, below); a validation run answers `transformation` | the engine's text |
| `file-unreadable` | 500 | the `.fml` or the data file cannot be read | a generic text |
| `internal` | 500 | anything else | `Unexpected error. See the validation server logs.` |
| `package-unloadable` | 500 | `/resetAndLoadEngine` only: the IG package itself cannot be read or loaded (ADR 0009); a missing dependency is not an error | a generic text |

- Responses on success do not change (`200`, `text/plain`).
  _Amended 2026-12-05:_ `/parse` now answers the parsed StructureMap as
  `200 application/fhir+json` (ADR 0010, #312). Its errors do not change.
  _Amended 2026-12-29:_ `/validate` now answers the validation run as
  `200 application/json` (#375), the same object as the `validate_structure_map`
  agent tool. The validator's findings on the transformation result go to
  `_result-report.json` and, like those on the map, never fail a request. A
  validator that fails on the result does not either: the report says that the
  result was not checked.
- Spring's own errors, such as a missing parameter or a type mismatch, keep
  their status and headers: the advice extends `ResponseEntityExceptionHandler`,
  and Spring picks the most specific handler before the catch-all.
- A failure inside the parser that is not a `FHIRException` is the server's,
  not the map's: it is `internal`.
- Every exception keeps its cause, so the log has the full trace. Only the two
  domain types (`fml-syntax`, `transformation`) carry the engine's text in the
  response. The others stay generic, as ADR 0004 requires.
  _Amended 2026-12-29:_ `fhirpath` and `data-invalid` carry the engine's text
  too, but only the class of their cause is logged: their messages quote the
  expression, its values or the data, which may be a patient's (#376).
  _Amended 2026-12-29:_ when a limit of the server stops a transformation, the
  `detail` also names the property that sets it (#378). The engine's text is
  recognised for this hint only, never to choose the `type`.
  _Amended 2026-12-29:_ when the request gives the FML file and the group, the
  server infers the variables from the rules of the map (#382). A variable with
  one possible element is used; the problem is only for the others.
  `candidates` has, by name, the `elements` to choose from (`label`, `type` and
  `path`, or `value` when the map computes it), or a `reason` when there are
  none: `produced-by-map`, `no-element`, `not-in-group`. `suggestion` is a change
  of the map that would give some. A map that cannot be used is not a problem of
  its own (`fml-syntax` stays for `/parse` and `/validate`): the evaluation goes
  on without it, and `mapNotUsed` says why, in the answer or in the problem.
  _Amended 2026-12-29:_ `definition-missing` comes from a lookup of the map's
  structures in the engine, not from the engine's text, which differs for a
  source and for a target and changes between versions (#377). The lookup runs
  only after a failure: the engine needs the first source and the first target
  to start, and no other, so a check beforehand could refuse a map that works.
  For the same reason, a failure stays `transformation` when both are present,
  even if another structure is absent. The engine's text still goes to the log
  and to the result file.
  _Amended 2026-12-30:_ `/evaluateFhirPath` answers it too, instead of
  `data-invalid`, when the engine cannot parse the data file and no loaded
  definition matches its `resourceType`, such as a logical model whose package
  is not loaded. That type is the only entry of `missingDefinitions`, as the
  file writes it (a name or a URL), with the mode `source`; the map is not
  read. This too is a lookup after the failure. The engine's text is not
  logged: it may quote the data.
- `ValidationServerProblems`, a `@RestControllerAdvice` scoped to
  `MatchBoxController`, holds the mapping. The controller has no `try/catch`.
  _Amended 2026-12-08:_ the mapping is now `ValidationServerProblem.of`, a
  record without any web framework (#338). `ValidationServerProblems` is its
  REST adapter, and the agent tools over MCP are the second one (ADR 0011): a
  domain problem is a tool result with `isError`, `internal` a protocol error
  with the generic message. A missing or wrong API token answers `401` with the
  `token-rejected` type and no `WWW-Authenticate` header, on every endpoint.
  _Amended 2026-12-30:_ `ValidationServerProblem` is in the core (ADR 0012), and
  `AnswerJson` writes its JSON, with that of the runs, the FHIRPath evaluations
  and the package loads (#403). REST sends this text as it is.
- The extension reads the problem into its `Result`, and shows an `fml-syntax`
  error that has a position as a diagnostic on the token in the `.fml`. The
  diagnostic goes away once the map parses: on a success, and on a
  `transformation` error, which comes after a successful parse (as does
  `definition-missing`, #377). An `fml-syntax`
  error without a position also removes it, since the old position is stale. Any
  other failure (server unreachable, unreadable file) leaves it as it is.
- The extension ignores a `type` it does not know and reads the body as text.

The only engine-specific code is the `instanceof` on
`FHIRLexer.FHIRLexerException`. At the Matchbox 5 migration (#248), its package
changed from `org.hl7.fhir.r5.fhirpath` to `org.hl7.fhir.services.fhirpath`,
and the compiler pointed at that import.

## Considered options

- **A home-made JSON body** (`{ type, message, line?, column? }`). Rejected: RFC
  9457 costs the same with Spring and is readable from `curl` for a
  standalone jar.
- **A FHIR `OperationOutcome`.** Rejected: heavier to build and to read, for no
  gain to the only client.
- **Always 500, with the type in the body only.** Rejected: the status would no
  longer say whether the user can fix the error.
- **Failing `/validate` on validation findings of severity ERROR.** Not done:
  that would change what "validation completed" means for the user, and is a
  separate decision.

## Consequences

- A client that read the old text body (`Unexpected error: …`) must read
  `detail` instead. The extension and the server ship together (ADR 0004).
- The column is the end of the token. The extension finds the token's start by
  scanning back over word characters (`[A-Za-z0-9_]`). For a punctuation token
  such as `->`, it marks only the character before the column.
- The 4.1.21 lexer has two known gaps, both fixed in matchbox 5:
  - some truncated inputs make the lexer throw a
    `StringIndexOutOfBoundsException`, which is not a `FHIRException` and so
    comes back as `internal`;
  - an unclosed `/*` comment raises no error at all.

  _Amended 2026-12-06:_ since matchbox-engine 5.0.0 (#248), both come back as `fml-syntax` with a
  position: "premature termination expecting 'endgroup'" and
  "Unfinished comment". `ValidationRunsIntegrationTest` pins them.

  _Amended 2026-12-21:_ until matchbox-engine 5.0.1 (HAPI core 7.0.10), the lexer counted each
  character of a `/* */` comment twice, so an error later on the same line got too large a
  column. `ValidationRunsIntegrationTest` pins the fixed column.

/**
 * What the validation server is asked and answers, as the rest of the extension reads it (#398, ADR 0012): the results,
 * the problems, and the questions callers ask of them. Pure, no I/O: `ValidationServer` decodes the HTTP answers into these types. It
 * is the only module that compares problem types.
 */

/** The kinds of problem the validation server reports, by their short name (ADR 0008). */
export const PROBLEM_TYPES = [
    "fml-syntax",
    "transformation",
    "definition-missing",
    "fhirpath",
    "data-invalid",
    "file-unreadable",
    "internal",
    "package-unloadable",
] as const;

export type ServerProblemType = (typeof PROBLEM_TYPES)[number];

/**
 * A failure the validation server described as `application/problem+json` (ADR 0008). `type` is the short name
 * (`fml-syntax`, `fhirpath`...). `line` and `column` are 1-based and mark the end of the offending token; only a syntax
 * error, in the FML or in a FHIRPath expression, has them. `unboundVariables` names the variables of a FHIRPath
 * expression that have no value. When the request named the map, `candidates` says what each of them can be,
 * `suggestion` how to change the map to get some, and `mapNotUsed` why the map could not be used (#382).
 * `missingDefinitions` lists the definitions a `definition-missing` map or data file lacks, the blocking one first; it is
 * never empty.
 */
export interface ServerProblem {
    type: ServerProblemType;
    detail: string;
    line?: number;
    column?: number;
    unboundVariables?: string[];
    candidates?: Record<string, VariableCandidates>;
    suggestion?: string;
    mapNotUsed?: string;
    missingDefinitions?: MissingDefinition[];
}

/** What a variable of the map can be in the data file; without any element, `reason` says why. */
export interface VariableCandidates {
    elements: VariableCandidate[];
    reason?: string;
}

/** An element of the data file, by its `path`, or a `value` the map computes. */
export interface VariableCandidate {
    label: string;
    type: string;
    path?: string;
    value?: string;
}

/** A source or target structure of a map, or the type of a data file, that is not in the loaded packages (#377). */
export interface MissingDefinition {
    /** The canonical URL, or the `resourceType` of the data file, which may be a name. */
    url: string;
    mode: "source" | "target";
}

/**
 * What the validation server loaded (ADR 0009): the IG package then its dependencies, as `id#version`, and the
 * dependencies it could not load. A missing dependency does not fail the load.
 */
export interface PackageLoad {
    loaded: string[];
    missing: { package: string; reason: string }[];
}

/**
 * The value of a variable of a FHIRPath expression: a text, with the FHIR primitive type it is converted to, or the path
 * of an element of the data file.
 */
export type FhirPathVariable = { type: string; value: string } | { path: string };

/**
 * A FHIRPath evaluation to run (#376). `variables` are named without their `%`. The server infers the others from the
 * map (#382) when it has `source`, the FML file, and `group`, the group that holds the expression.
 */
export interface FhirPathRequest {
    expression: string;
    data: string;
    source?: string;
    group?: string;
    variables: Record<string, FhirPathVariable>;
}

/** `variables` are those the expression used, given or inferred. `mapNotUsed` says why the map could not be used. */
export interface FhirPathAnswer {
    items: FhirPathItem[];
    variables: Record<string, unknown>;
    mapNotUsed?: string;
}

/** An item a FHIRPath expression gives. It has no `path` when the expression computed it. */
export interface FhirPathItem {
    type: string;
    path?: string;
    value: unknown;
}

/** How much of a transformation result the validator checked. */
export const RESULT_STATUSES = ["checked", "partially-checked", "not-checked"] as const;

/**
 * The validator's findings on the transformation result of a run (#375). `status` says how much of the result was
 * checked, not whether it conforms; `reason` says why part or all of it was not. `file` is the report on disk.
 */
export interface ResultReport {
    status: (typeof RESULT_STATUSES)[number];
    reason?: string;
    findings: { level: string }[];
    file: string;
}

/**
 * A StructureMap as FHIR R4 JSON, as the validation server's engine serialises it. Only its resource type is checked:
 * its readers take the elements they need.
 */
export interface StructureMapJson {
    resourceType: "StructureMap";
    [element: string]: unknown;
}

/** The outcome of a call: the data on success, or a message that says why it failed, and the server's problem. */
export type Result<T> = { ok: true; data: T } | { ok: false; message: string; problem?: ServerProblem };

/** Whether the outcome of a parse or a validation run says that the map parsed, even if the run failed later. */
export function mapParsed(result: Result<unknown>): boolean {
    const type = problemOf(result)?.type;
    return result.ok || type === "transformation" || type === "definition-missing";
}

/**
 * The FML syntax error the validation server reports (ADR 0008): the parser's message and, when it gives both, its
 * 1-based line and column. Undefined for any other outcome.
 */
export function syntaxErrorOf(
    result: Result<unknown>,
): { message: string; line?: number; column?: number } | undefined {
    const problem = problemOf(result);
    if (problem?.type !== "fml-syntax") {
        return undefined;
    }
    if (problem.line === undefined || problem.column === undefined) {
        return { message: problem.detail };
    }
    return { message: problem.detail, line: problem.line, column: problem.column };
}

/**
 * The definitions behind a failed validation run (#377) or FHIRPath evaluation, the blocking one first: undefined for
 * any other outcome.
 */
export function missingDefinitionsOf(result: Result<unknown>): MissingDefinition[] | undefined {
    const problem = problemOf(result);
    return problem?.type === "definition-missing" ? problem.missingDefinitions : undefined;
}

function problemOf(result: Result<unknown>): ServerProblem | undefined {
    return result.ok ? undefined : result.problem;
}

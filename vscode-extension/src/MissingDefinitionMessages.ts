import type { MissingDefinition, ServerProblem } from "./ValidationServer";

/**
 * The definitions behind a failed validation run (#377) or FHIRPath evaluation, the blocking one first: undefined for
 * any other failure.
 */
export function missingDefinitionsOf(problem: ServerProblem | undefined): MissingDefinition[] | undefined {
    return problem?.type === "definition-missing" ? problem.missingDefinitions : undefined;
}

/** Names the blocking definition and counts the others. */
export function missingMessage(missing: MissingDefinition[]): string {
    return `StructureDefinition ${blockingName(missing)} is not in the loaded packages${others(missing)}.`;
}

/** The same, once the package has been loaded from the button: loading it again would not help. */
export function stillMissingMessage(missing: MissingDefinition[]): string {
    return `The package was loaded, but it does not contain StructureDefinition ${blockingName(missing)}${others(missing)}.`;
}

// The last part of the canonical URL, without its version
function blockingName(missing: MissingDefinition[]): string {
    const url = missing[0].url.split("|")[0];
    return url.slice(url.lastIndexOf("/") + 1) || url;
}

// A map may declare the same definition as a source and as a target: it counts once
function others(missing: MissingDefinition[]): string {
    const count = new Set(missing.map((definition) => definition.url)).size - 1;
    return count > 0 ? ` (and ${count} more)` : "";
}

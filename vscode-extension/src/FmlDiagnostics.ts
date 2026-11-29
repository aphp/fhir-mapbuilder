import { readFileSync } from "fs";
import { Diagnostic, DiagnosticCollection, DiagnosticSeverity, Range, Uri } from "vscode";
import { Result } from "./ValidationServer";

const WORD_CHAR = /[A-Za-z0-9_]/;
const SOURCE = "FHIR MapBuilder";

/**
 * Shows the FML syntax error the validation server reports (ADR 0008) as a diagnostic on its token, and clears it
 * once the map parses again.
 */
export class FmlDiagnostics {
    constructor(private readonly collection: DiagnosticCollection) {}

    // After a parse or a validation of filePath. A failure that says nothing about the map (server unreachable,
    // unreadable file...) leaves the current diagnostic as it is.
    update(filePath: string, result: Result<unknown>): void {
        const uri = Uri.file(filePath);
        if (result.ok || result.problem?.type === "transformation") {
            this.collection.delete(uri); // the map parsed
            return;
        }
        const problem = result.problem;
        if (problem?.type !== "fml-syntax") {
            return;
        }
        if (problem.line === undefined || problem.column === undefined) {
            this.collection.delete(uri); // a syntax error without a place to show it: the toast says it
            return;
        }
        const line = problem.line - 1;
        const { start, end } = tokenRangeEndingAt(readLine(filePath, line), problem.column);
        const diagnostic = new Diagnostic(new Range(line, start, line, end), problem.detail, DiagnosticSeverity.Error);
        diagnostic.source = SOURCE;
        this.collection.set(uri, [diagnostic]);
    }
}

function readLine(filePath: string, line: number): string {
    try {
        return readFileSync(filePath, "utf8").split(/\r?\n/)[line] ?? "";
    } catch {
        return ""; // the diagnostic still lands on the right line
    }
}

/**
 * The 0-based, end-exclusive span of the token that ends at the lexer's 1-based `column`. The lexer marks where the
 * offending token ends, not where it starts, so the start is found by scanning back over word characters. When no
 * word ends there, the span is the single character before the column.
 */
export function tokenRangeEndingAt(lineText: string, column: number): { start: number; end: number } {
    const end = Math.min(Math.max(column - 1, 0), lineText.length);
    let start = end;
    while (start > 0 && WORD_CHAR.test(lineText[start - 1])) {
        start--;
    }
    if (start === end && end > 0) {
        start = end - 1;
    }
    return { start, end };
}

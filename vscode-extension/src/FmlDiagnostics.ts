import { readFileSync } from "fs";
import { Diagnostic, DiagnosticCollection, DiagnosticSeverity, Range, Uri } from "vscode";
import { syntaxErrorOf, tokenRangeEndingAt } from "./SourceLocator";
import { Result } from "./ValidationServer";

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
        const type = result.ok ? undefined : result.problem?.type;
        if (result.ok || type === "transformation" || type === "definition-missing") {
            this.collection.delete(uri); // the map parsed
            return;
        }
        const error = syntaxErrorOf(result.problem);
        if (error === undefined) {
            return;
        }
        if (error.line === undefined || error.column === undefined) {
            this.collection.delete(uri); // a syntax error without a place to show it: the toast says it
            return;
        }
        const line = error.line - 1;
        const { start, end } = tokenRangeEndingAt(readLine(filePath, line), error.column);
        const diagnostic = new Diagnostic(new Range(line, start, line, end), error.message, DiagnosticSeverity.Error);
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

import { commands, Uri, window } from "vscode";
import type { ResultReport } from "./core/ServerResults";

const OPEN_REPORT = "Open result report";

/** What the user is told at the end of a validation run: a warning as soon as the result needs a look. */
export interface ResultMessage {
    severity: "information" | "warning";
    text: string;
}

/** Sums up the result report (#375). A result that was not checked, or only partly, is never presented as valid. */
export function resultMessage(report: ResultReport): ResultMessage {
    const errors = count(report, "FATAL") + count(report, "ERROR");
    const warnings = count(report, "WARNING");
    const reason = report.reason ?? "the validation server gave no reason.";
    switch (report.status) {
        case "not-checked":
            return warning(`Transformation completed, but the result was not checked: ${reason}`);
        case "partially-checked":
            return warning(
                `Transformation completed, but the result was only partly checked (${plural(errors, "error")}, ${plural(warnings, "warning")}): ${reason}`,
            );
        case "checked":
            if (errors > 0) {
                const others = warnings > 0 ? ` and ${plural(warnings, "warning")}` : "";
                return warning(`Transformation completed, but the result has ${plural(errors, "error")}${others}.`);
            }
            return {
                severity: "information",
                text: `Transformation completed. The result has no errors${warnings > 0 ? ` (${plural(warnings, "warning")})` : ""}.`,
            };
    }
}

/** Non-modal, with a button that opens the report: resolves once the message is closed. */
export async function showResultReport(report: ResultReport): Promise<void> {
    const { severity, text } = resultMessage(report);
    const show = severity === "warning" ? window.showWarningMessage : window.showInformationMessage;
    if ((await show(text, OPEN_REPORT)) === OPEN_REPORT) {
        try {
            await commands.executeCommand("vscode.open", Uri.file(report.file));
        } catch (error) {
            window.showErrorMessage(`The result report could not be opened: ${String(error)}`);
        }
    }
}

function count(report: ResultReport, level: string): number {
    return report.findings.filter((finding) => finding.level === level).length;
}

function plural(n: number, noun: string): string {
    return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function warning(text: string): ResultMessage {
    return { severity: "warning", text };
}

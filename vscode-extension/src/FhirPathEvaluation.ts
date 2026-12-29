import {
    commands,
    Disposable,
    EventEmitter,
    ExtensionContext,
    TextDocumentContentProvider,
    TextEditor,
    Uri,
    ViewColumn,
    window,
    workspace,
} from "vscode";
import path from "path";
import { isFmlFile } from "./MapDiagramPanel";
import { FhirPathItem, FhirPathVariable, Result, ValidationServer } from "./ValidationServer";
import { executeWithProgress, getDataFile, isEmptyOrBlank, pickDataFile, testPath } from "./utils";

const RESULT_SCHEME = "fhir-mapbuilder-fhirpath";
const RESULT_URI = Uri.parse(`${RESULT_SCHEME}:FHIRPath result.json`);

const VARIABLE_TYPES = ["string", "integer", "decimal", "boolean", "date", "dateTime", "time", "code"];

type Variables = Record<string, FhirPathVariable>;

/** The read-only document that shows the last FHIRPath evaluation: a virtual one, never asked to be saved. */
class ResultDocument implements TextDocumentContentProvider {
    private readonly changed = new EventEmitter<Uri>();
    private content = "";
    readonly onDidChange = this.changed.event;

    provideTextDocumentContent(): string {
        return this.content;
    }

    async show(evaluation: object): Promise<void> {
        this.content = JSON.stringify(evaluation, null, 2);
        this.changed.fire(RESULT_URI);
        const document = await workspace.openTextDocument(RESULT_URI);
        await window.showTextDocument(document, {
            viewColumn: ViewColumn.Beside,
            preserveFocus: true,
            preview: false,
        });
    }
}

/**
 * The command that evaluates a FHIRPath expression on the data file (#376), without running the map. It keeps the last
 * expression and values of the window. Neither is logged: they may hold patient data.
 */
export class FhirPathEvaluation {
    readonly results = new ResultDocument();
    private lastExpression = "";
    private readonly lastVariables = new Map<string, FhirPathVariable>();

    constructor(private readonly server: ValidationServer) {}

    async run(): Promise<void> {
        const editor = window.activeTextEditor;
        if (!editor || !isFmlFile(editor.document)) {
            void window.showWarningMessage("Open an FML file to evaluate a FHIRPath expression.");
            return;
        }
        const data = await chooseDataFile();
        if (data === undefined) {
            return;
        }
        const expression = await this.askExpression(editor, data);
        if (expression === undefined || isEmptyOrBlank(expression)) {
            return;
        }
        this.lastExpression = expression;

        let variables: Variables = {};
        let result = await this.evaluate(expression, data, variables);
        const unbound = result.ok ? undefined : result.problem?.unboundVariables;
        if (unbound) {
            const values = await this.askVariables(unbound);
            if (values === undefined) {
                return;
            }
            variables = values;
            result = await this.evaluate(expression, data, variables);
        }
        if (result.ok) {
            await this.results.show({ expression, data, variables, items: result.data });
        } else {
            void window.showErrorMessage(`FHIRPath evaluation failed: ${result.message}`);
        }
    }

    // The selection is only a proposal: a `where` clause applies to the current element of a rule, so the user often
    // has to write it from the root of the resource
    private askExpression(editor: TextEditor, data: string): Thenable<string | undefined> {
        const selected = editor.document.getText(editor.selection).replace(/\s*\r?\n\s*/g, " ");
        return window.showInputBox({
            title: "Evaluate a FHIRPath expression",
            prompt: `Evaluated on the resource of ${path.basename(data)}, not on the current element of a rule`,
            placeHolder: "Patient.name.where(use = 'official').family",
            value: selected.trim() || this.lastExpression,
            ignoreFocusOut: true,
        });
    }

    // The server names every variable without a value at once: the extension does not parse FHIRPath
    private async askVariables(names: string[]): Promise<Variables | undefined> {
        const variables: Variables = {};
        for (const name of names) {
            const last = this.lastVariables.get(name);
            const type = await window.showQuickPick(
                last ? [last.type, ...VARIABLE_TYPES.filter((other) => other !== last.type)] : VARIABLE_TYPES,
                { title: `Type of %${name}`, placeHolder: "The value is read as this type", ignoreFocusOut: true },
            );
            if (type === undefined) {
                return undefined;
            }
            const value = await window.showInputBox({
                title: `Value of %${name} (${type})`,
                prompt: "Plain text, without FHIRPath quotes",
                value: last?.type === type ? last.value : "",
                ignoreFocusOut: true,
            });
            if (value === undefined) {
                return undefined;
            }
            variables[name] = { type, value };
            this.lastVariables.set(name, { type, value });
        }
        return variables;
    }

    private async evaluate(expression: string, data: string, variables: Variables): Promise<Result<FhirPathItem[]>> {
        let result!: Result<FhirPathItem[]>;
        await executeWithProgress("FHIRPath evaluation in progress...", async () => {
            result = await this.server.evaluateFhirPath({ expression, data, variables });
        });
        return result;
    }
}

/** Registers the command and the document that shows its result. */
export function registerFhirPathEvaluation(server: ValidationServer, context: ExtensionContext): void {
    const evaluation = new FhirPathEvaluation(server);
    const registrations: Disposable[] = [
        workspace.registerTextDocumentContentProvider(RESULT_SCHEME, evaluation.results),
        commands.registerCommand("fhirMapBuilder.EvaluateFhirPath", () => evaluation.run()),
    ];
    context.subscriptions.push(...registrations);
}

// The data file of the validation commands; asked for, and kept for them too, when there is none
async function chooseDataFile(): Promise<string | undefined> {
    const configured = getDataFile();
    if (configured && testPath(configured)) {
        return configured;
    }
    return pickDataFile();
}

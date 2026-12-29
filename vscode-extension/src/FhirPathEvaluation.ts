import {
    commands,
    Disposable,
    EventEmitter,
    ExtensionContext,
    QuickPickItem,
    TextDocumentContentProvider,
    TextEditor,
    Uri,
    ViewColumn,
    window,
    workspace,
} from "vscode";
import path from "path";
import { isFmlFile } from "./MapDiagramPanel";
import { groupAt } from "./SourceLocator";
import {
    FhirPathAnswer,
    FhirPathRequest,
    FhirPathVariable,
    Result,
    ServerProblem,
    ValidationServer,
    VariableCandidate,
} from "./ValidationServer";
import { executeWithProgress, getDataFile, isEmptyOrBlank, pickDataFile, testPath } from "./utils";

const RESULT_SCHEME = "fhir-mapbuilder-fhirpath";
const RESULT_URI = Uri.parse(`${RESULT_SCHEME}:FHIRPath result.json`);

const VARIABLE_TYPES = ["string", "integer", "decimal", "boolean", "date", "dateTime", "time", "code"];

type Variables = Record<string, FhirPathVariable>;
type TypedValue = Extract<FhirPathVariable, { value: string }>;

/** Why a variable has nothing to choose from, by the server's code (#382). */
const REASONS: Record<string, string> = {
    "produced-by-map": "produced by the map",
    "no-element": "no element in this data file",
    "not-in-group": "not a variable of this group",
};

const TYPE_A_VALUE = { label: "$(edit) Type a value..." };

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
 * The command that evaluates a FHIRPath expression on the data file (#376), without running the map. The
 * server infers the variables from the map of the editor (#382), and the user gives those it cannot tell. It keeps the
 * last expression and values of the window. Neither is logged: they may hold patient data.
 */
export class FhirPathEvaluation {
    readonly results = new ResultDocument();
    private lastExpression = "";
    private readonly lastVariables = new Map<string, TypedValue>();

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

        const request: FhirPathRequest = { expression, data, ...mapAtCursor(editor), variables: {} };
        let result = await this.evaluate(request);
        const problem = result.ok ? undefined : result.problem;
        if (problem?.unboundVariables) {
            const variables = await this.askVariables(problem.unboundVariables, problem);
            if (variables === undefined) {
                return;
            }
            result = await this.evaluate({ ...request, variables });
        }
        if (result.ok) {
            const { variables, items, mapNotUsed } = result.data;
            await this.results.show({ expression, data, mapNotUsed, variables, items });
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
    private async askVariables(names: string[], problem: ServerProblem): Promise<Variables | undefined> {
        const help = problem.suggestion ?? (problem.mapNotUsed && `The map could not be used. ${problem.mapNotUsed}`);
        if (help) {
            void window.showInformationMessage(help);
        }
        const variables: Variables = {};
        for (const name of names) {
            const found = problem.candidates?.[name];
            const variable = found?.elements.length
                ? await this.askElement(name, found.elements)
                : await this.askText(name, found?.reason);
            if (variable === undefined) {
                return undefined;
            }
            variables[name] = variable;
        }
        return variables;
    }

    private async askElement(name: string, elements: VariableCandidate[]): Promise<FhirPathVariable | undefined> {
        const choices = elements.map((element) => ({
            label: element.label,
            description: element.type,
            detail: element.path,
            element,
        }));
        const picked = await window.showQuickPick<QuickPickItem & { element?: VariableCandidate }>(
            [...choices, TYPE_A_VALUE],
            {
                title: `Value of %${name}`,
                placeHolder: "A map runs the rule once for each: pick one",
                matchOnDescription: true,
                matchOnDetail: true,
                ignoreFocusOut: true,
            },
        );
        if (picked === undefined) {
            return undefined;
        }
        if (picked.element === undefined) {
            return this.askText(name);
        }
        const { type, path: elementPath, value } = picked.element;
        return elementPath === undefined ? { type, value: value ?? "" } : { path: elementPath };
    }

    private async askText(name: string, reason?: string): Promise<TypedValue | undefined> {
        const last = this.lastVariables.get(name);
        const why = reason && ` - ${REASONS[reason] ?? reason}`;
        const type = await window.showQuickPick(
            last ? [last.type, ...VARIABLE_TYPES.filter((other) => other !== last.type)] : VARIABLE_TYPES,
            {
                title: `Type of %${name}${why ?? ""}`,
                placeHolder: "The value is read as this type",
                ignoreFocusOut: true,
            },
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
        this.lastVariables.set(name, { type, value });
        return { type, value };
    }

    private async evaluate(request: FhirPathRequest): Promise<Result<FhirPathAnswer>> {
        let result!: Result<FhirPathAnswer>;
        await executeWithProgress("FHIRPath evaluation in progress...", async () => {
            result = await this.server.evaluateFhirPath(request);
        });
        return result;
    }
}

// The FML file and the group the cursor is in. Outside any group, the map says nothing of the variables
function mapAtCursor(editor: TextEditor): { source?: string; group?: string } {
    const document = editor.document;
    const group = groupAt(document.getText(), document.offsetAt(editor.selection.start));
    return group === undefined ? {} : { source: document.uri.fsPath, group };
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

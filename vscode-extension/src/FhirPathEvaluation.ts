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
import { stillMissingMessage } from "./core/MissingDefinitionMessages";
import {
    missingDefinitionsOf,
    type FhirPathAnswer,
    type FhirPathRequest,
    type FhirPathVariable,
    type MissingDefinition,
    type Result,
    type ServerProblem,
    type VariableCandidate,
} from "./core/ServerResults";
import { groupAt, groupNames } from "./core/SourceLocator";
import { executeWithProgress, getDataFile, isEmptyOrBlank, pickDataFile, testPath } from "./utils";

const RESULT_SCHEME = "fhir-mapbuilder-fhirpath";
const RESULT_URI = Uri.parse(`${RESULT_SCHEME}:FHIRPath result.json`);

const VARIABLE_TYPES = ["string", "integer", "decimal", "boolean", "date", "dateTime", "time", "code"];

type Variables = Record<string, FhirPathVariable>;
type TypedValue = Extract<FhirPathVariable, { value: string }>;

/** Why the user has to give a value, by the server's code (#382). It is never asked for one the map creates (#390). */
const REASONS: Record<string, string> = {
    "no-element": "no element in this data file",
    "not-in-group": "not a variable of this group",
};

const TYPE_A_VALUE = { label: "$(edit) Type a value..." };
const CHOOSE_A_FILE = { label: "$(folder-opened) Choose another file..." };

/** The group an expression is evaluated in. Without a name, the map says nothing of the variables. */
interface GroupChoice {
    group?: string;
}

/** The validation server, as the evaluation uses it. */
export interface FhirPathServer {
    evaluateFhirPath(request: FhirPathRequest): Promise<Result<FhirPathAnswer>>;
}

/** Offers to load the package that may have the missing definitions: whether it was loaded. */
type OfferToLoadPackage = (missing: MissingDefinition[]) => Promise<boolean>;

type GroupItem = QuickPickItem & GroupChoice;

const NO_GROUP: GroupItem = {
    label: "No group",
    description: "for an expression without the variables of the map",
};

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
 * The command that evaluates a FHIRPath expression on the data file (#376), without running the map. It shows the file
 * and the group it works on (#390). The server infers the variables from the map of the editor (#382), and the user
 * gives those it cannot tell. It keeps the last expression and values of the window. Neither is logged: they may hold
 * patient data.
 */
export class FhirPathEvaluation {
    readonly results = new ResultDocument();
    private lastExpression = "";
    private readonly lastVariables = new Map<string, TypedValue>();
    // The last choice for each FML file; the cursor comes first
    private readonly lastGroups = new Map<string, GroupChoice>();

    constructor(
        private readonly server: FhirPathServer,
        private readonly offerToLoadPackage: OfferToLoadPackage,
    ) {}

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
        const source = editor.document.uri.fsPath;
        const groups = groupNames(editor.document.getText());
        const chosen = await this.chooseGroup(editor, source, groups);
        if (chosen === undefined) {
            return;
        }
        const { group } = chosen;
        const expression = await this.askExpression(editor, data, group);
        if (expression === undefined || isEmptyOrBlank(expression)) {
            return;
        }
        this.lastExpression = expression;

        const request: FhirPathRequest = {
            expression,
            data,
            ...(group === undefined ? {} : { source, group }),
            variables: {},
        };
        const evaluated = await this.evaluateWithVariables(request, groups);
        if (evaluated === undefined) {
            return;
        }
        const { result } = evaluated;
        if (result.ok) {
            const { variables, items, mapNotUsed } = result.data;
            await this.results.show({
                expression,
                data,
                group: evaluated.group ?? null,
                mapNotUsed,
                variables,
                items,
            });
        } else {
            // Still missing: the user already accepted to load the package
            const missing = missingDefinitionsOf(result);
            void window.showErrorMessage(
                missing ? stillMissingMessage(missing) : `FHIRPath evaluation failed: ${result.message}`,
            );
        }
    }

    // Settles with the user what the server cannot tell: the group first, since a variable the map creates in one group
    // may be read from the data file in another. Undefined when the evaluation stops there
    private async evaluateWithVariables(
        request: FhirPathRequest,
        groups: string[],
    ): Promise<{ group?: string; result: Result<FhirPathAnswer> } | undefined> {
        const { source, group } = request;
        const result = await this.evaluateLoadingPackage(request);
        if (result === undefined) {
            return undefined;
        }
        const problem = result.ok ? undefined : result.problem;
        if (!problem?.unboundVariables) {
            return { group, result };
        }
        const absent = variablesOf(problem, "not-in-group");
        const others = groups.filter((name) => name !== group);
        if (source !== undefined && group !== undefined && absent.length > 0 && others.length > 0) {
            const picked = await askOtherGroup(absent, group, others);
            if (picked === undefined) {
                return undefined;
            }
            if (picked.group !== group) {
                this.lastGroups.set(source, { group: picked.group });
                return this.evaluateWithVariables({ ...request, group: picked.group }, groups);
            }
        }
        const created = variablesOf(problem, "produced-by-map");
        if (created.length > 0) {
            const them = created.length === 1 ? "it" : "them";
            void window.showInformationMessage(
                `The map creates ${listed(created)}: the data file has no value for ${them}.`,
            );
            return undefined;
        }
        const variables = await this.askVariables(problem.unboundVariables, problem);
        return variables && { group, result: await this.evaluate({ ...request, variables }) };
    }

    // The type of the data file may be a logical model of a package not loaded yet. Undefined when the user does not
    // load it, or when it cannot be loaded, which they have been told
    private async evaluateLoadingPackage(request: FhirPathRequest): Promise<Result<FhirPathAnswer> | undefined> {
        const result = await this.evaluate(request);
        const missing = missingDefinitionsOf(result);
        if (missing === undefined) {
            return result;
        }
        return (await this.offerToLoadPackage(missing)) ? this.evaluate(request) : undefined;
    }

    // The group at the cursor, or else the only one of the map, or else the user's choice: undefined when they cancel
    private async chooseGroup(editor: TextEditor, source: string, names: string[]): Promise<GroupChoice | undefined> {
        const document = editor.document;
        const group =
            groupAt(document.getText(), document.offsetAt(editor.selection.start)) ??
            (names.length === 1 ? names[0] : undefined);
        if (group !== undefined || names.length === 0) {
            return { group };
        }
        const choices = [...names.map(groupItem), NO_GROUP];
        const last = this.lastGroups.get(source);
        const picked = await pickGroup(
            last ? currentFirst(choices, (choice) => choice.group === last.group) : choices,
            "The cursor is outside any group: pick the one whose variables the expression uses",
        );
        if (picked !== undefined) {
            this.lastGroups.set(source, { group: picked.group });
        }
        return picked;
    }

    // The selection is only a proposal: a `where` clause applies to the current element of a rule, so the user often
    // has to write it from the root of the resource
    private askExpression(editor: TextEditor, data: string, group?: string): Thenable<string | undefined> {
        const selected = editor.document.getText(editor.selection).replace(/\s*\r?\n\s*/g, " ");
        return window.showInputBox({
            title: "Evaluate a FHIRPath expression",
            prompt: `Evaluated on the resource of ${path.basename(data)}, not on the current element of a rule. Group: ${group ?? "none"}`,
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
            currentFirst(VARIABLE_TYPES, (type) => type === last?.type),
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

// The variables without a value the server gives this reason for
function variablesOf(problem: ServerProblem, reason: "not-in-group" | "produced-by-map"): string[] {
    return (problem.unboundVariables ?? []).filter((name) => problem.candidates?.[name]?.reason === reason);
}

function listed(names: string[]): string {
    return names.map((name) => `%${name}`).join(", ");
}

// Another group, or the same one to type a value: undefined when the user cancels
function askOtherGroup(absent: string[], group: string, others: string[]): Thenable<GroupChoice | undefined> {
    const are = absent.length === 1 ? "is not a variable" : "are not variables";
    return pickGroup(
        [...others.map(groupItem), { label: `$(edit) Keep the group ${group} and type a value...`, group }],
        `${listed(absent)} ${are} of the group ${group}: pick the right group`,
    );
}

function groupItem(name: string): GroupItem {
    return { label: name, group: name };
}

function pickGroup(choices: GroupItem[], placeHolder: string): Thenable<GroupItem | undefined> {
    return window.showQuickPick(choices, { title: "Group of the expression", placeHolder, ignoreFocusOut: true });
}

// A list opens on its first choice
function currentFirst<T>(choices: T[], isCurrent: (choice: T) => boolean): T[] {
    return [...choices.filter(isCurrent), ...choices.filter((choice) => !isCurrent(choice))];
}

/** Registers the command and the document that shows its result. */
export function registerFhirPathEvaluation(
    server: FhirPathServer,
    offerToLoadPackage: OfferToLoadPackage,
    context: ExtensionContext,
): void {
    const evaluation = new FhirPathEvaluation(server, offerToLoadPackage);
    const registrations: Disposable[] = [
        workspace.registerTextDocumentContentProvider(RESULT_SCHEME, evaluation.results),
        commands.registerCommand("fhirMapBuilder.EvaluateFhirPath", () => evaluation.run()),
    ];
    context.subscriptions.push(...registrations);
}

// The data file of the validation commands, always shown: it may come from another project. The choice is kept for them
// too
async function chooseDataFile(): Promise<string | undefined> {
    const configured = getDataFile();
    if (!configured || !testPath(configured)) {
        return pickDataFile();
    }
    const current = { label: path.basename(configured), description: path.dirname(configured) };
    const picked = await window.showQuickPick<QuickPickItem>([current, CHOOSE_A_FILE], {
        title: "Data file of the evaluation",
        placeHolder: "The expression is evaluated on the resource of this file",
        ignoreFocusOut: true,
    });
    if (picked === undefined) {
        return undefined;
    }
    return picked === CHOOSE_A_FILE ? pickDataFile() : configured;
}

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
import {
    FhirPathSession,
    type FhirPathServer,
    type FhirPathView,
    type GroupChoice,
    type MapEditor,
    type OfferToLoadPackage,
    type ShownEvaluation,
} from "./core/FhirPathSession";
import { stillMissingMessage } from "./core/MissingDefinitionMessages";
import type { VariableCandidate } from "./core/ServerResults";
import { executeWithProgress, getDataFile, isFmlFile, pickDataFile, testPath } from "./utils";

const RESULT_SCHEME = "fhir-mapbuilder-fhirpath";
const RESULT_URI = Uri.parse(`${RESULT_SCHEME}:FHIRPath result.json`);

/** Why the user has to give a value, by the server's code (#382). It is never asked for one the map creates (#390). */
const REASONS: Record<string, string> = {
    "no-element": "no element in this data file",
    "not-in-group": "not a variable of this group",
};

const TYPE_A_VALUE = { label: "$(edit) Type a value..." };
const CHOOSE_A_FILE = { label: "$(folder-opened) Choose another file..." };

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

    async show(evaluation: ShownEvaluation): Promise<void> {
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
 * The command that evaluates a FHIRPath expression on the data file (#376), without running the map. The session of the
 * core decides what to ask; this is its adapter to VS Code. Neither the expression nor the values are logged.
 */
export class FhirPathEvaluation {
    readonly results = new ResultDocument();
    private readonly session: FhirPathSession;

    constructor(server: FhirPathServer, offerToLoadPackage: OfferToLoadPackage) {
        this.session = new FhirPathSession(server, offerToLoadPackage, fhirPathView(this.results));
    }

    async run(): Promise<void> {
        const editor = window.activeTextEditor;
        if (!editor || !isFmlFile(editor.document)) {
            void window.showWarningMessage("Open an FML file to evaluate a FHIRPath expression.");
            return;
        }
        await this.session.run(mapEditor(editor));
    }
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

function mapEditor(editor: TextEditor): MapEditor {
    const { document } = editor;
    return {
        file: document.uri.fsPath,
        text: () => document.getText(),
        cursor: () => document.offsetAt(editor.selection.start),
        selectedText: () => document.getText(editor.selection),
    };
}

/** The questions of the session as VS Code's lists and input boxes, and its messages. */
export function fhirPathView(results: { show(evaluation: ShownEvaluation): Promise<void> }): FhirPathView {
    return {
        askDataFile,
        askGroup: (choices) =>
            pickGroup(
                choices.map(({ group }) => (group === undefined ? NO_GROUP : groupItem(group))),
                "The cursor is outside any group: pick the one whose variables the expression uses",
            ),
        askExpression: async ({ data, group, proposed }) =>
            window.showInputBox({
                title: "Evaluate a FHIRPath expression",
                prompt: `Evaluated on the resource of ${path.basename(data)}, not on the current element of a rule. Group: ${group ?? "none"}`,
                placeHolder: "Patient.name.where(use = 'official').family",
                value: proposed,
                ignoreFocusOut: true,
            }),
        askOtherGroup: async ({ absent, group, others }) => {
            const are = absent.length === 1 ? "is not a variable" : "are not variables";
            const picked = await pickGroup(
                [...others.map(groupItem), { label: `$(edit) Keep the group ${group} and type a value...`, group }],
                `${listed(absent)} ${are} of the group ${group}: pick the right group`,
            );
            return picked?.group;
        },
        askElement,
        askType: async ({ name, reason, types }) => {
            const why = reason ? ` - ${REASONS[reason] ?? reason}` : "";
            return window.showQuickPick(types, {
                title: `Type of %${name}${why}`,
                placeHolder: "The value is read as this type",
                ignoreFocusOut: true,
            });
        },
        askValue: async ({ name, type, proposed }) =>
            window.showInputBox({
                title: `Value of %${name} (${type})`,
                prompt: "Plain text, without FHIRPath quotes",
                value: proposed,
                ignoreFocusOut: true,
            }),
        whileEvaluating: async (evaluation) => {
            await executeWithProgress("FHIRPath evaluation in progress...", evaluation);
        },
        suggested: (suggestion) => void window.showInformationMessage(suggestion),
        mapNotUsed: (reason) => void window.showInformationMessage(`The map could not be used. ${reason}`),
        createdByMap: (names) => {
            const them = names.length === 1 ? "it" : "them";
            void window.showInformationMessage(
                `The map creates ${listed(names)}: the data file has no value for ${them}.`,
            );
        },
        evaluated: (evaluation) => results.show(evaluation),
        failed: (message) => void window.showErrorMessage(`FHIRPath evaluation failed: ${message}`),
        stillMissing: (missing) => void window.showErrorMessage(stillMissingMessage(missing)),
    };
}

// The data file of the validation commands, always shown: it may come from another project. The choice is kept for them
// too
async function askDataFile(): Promise<string | undefined> {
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

async function askElement(
    name: string,
    elements: VariableCandidate[],
): Promise<VariableCandidate | "typed-value" | undefined> {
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
    return picked && (picked.element ?? "typed-value");
}

function groupItem(name: string): GroupItem {
    return { label: name, group: name };
}

async function pickGroup(choices: GroupItem[], placeHolder: string): Promise<GroupItem | undefined> {
    return window.showQuickPick(choices, { title: "Group of the expression", placeHolder, ignoreFocusOut: true });
}

function listed(names: string[]): string {
    return names.map((name) => `%${name}`).join(", ");
}

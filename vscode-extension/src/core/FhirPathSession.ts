/**
 * The FHIRPath evaluation, seen from the extension (#376, #406): decides what to ask the user, in which order, and when
 * to stop. The server infers the variables from the map (#382), and the user gives those it cannot tell. The session
 * keeps the last expression, values and groups of the window. None is logged: they may hold patient data. Pure, no
 * `vscode`: the editor and what asks the questions are narrow interfaces, adapted in `FhirPathEvaluation`.
 */
import {
    missingDefinitionsOf,
    type FhirPathAnswer,
    type FhirPathItem,
    type FhirPathRequest,
    type FhirPathVariable,
    type MissingDefinition,
    type Result,
    type ServerProblem,
    type VariableCandidate,
} from "./ServerResults";
import { groupAt, groupNames } from "./SourceLocator";

const VARIABLE_TYPES = ["string", "integer", "decimal", "boolean", "date", "dateTime", "time", "code"];

type Variables = Record<string, FhirPathVariable>;
type TypedValue = Extract<FhirPathVariable, { value: string }>;

/** The group an expression is evaluated in. Without a name, the map says nothing of the variables. */
export interface GroupChoice {
    group?: string;
}

/** The editor of the FML file, read when the session needs it: the user may still change it between two questions. */
export interface MapEditor {
    readonly file: string;
    text(): string;
    /** The offset of the start of the selection in the text. */
    cursor(): number;
    selectedText(): string;
}

/** An evaluation that succeeded, as the user sees it: `group` is null when it had none. */
export interface ShownEvaluation {
    expression: string;
    data: string;
    group: string | null;
    mapNotUsed?: string;
    variables: Record<string, unknown>;
    items: FhirPathItem[];
}

/** Asks the questions of the session, and shows what it says. An answer is undefined when the user cancels. */
export interface FhirPathView {
    askDataFile(): Promise<string | undefined>;
    /** The cursor is outside any group. The choices come in the order to show them; one of them has no group. */
    askGroup(choices: GroupChoice[]): Promise<GroupChoice | undefined>;
    /** The expression to evaluate on the resource of the data file. */
    askExpression(question: { data: string; group?: string; proposed: string }): Promise<string | undefined>;
    /** The group does not have the `absent` variables: one of the `others`, or the same one to type their values. */
    askOtherGroup(question: { absent: string[]; group: string; others: string[] }): Promise<string | undefined>;
    /** What a variable is in the data file: one of its candidates, or a value to type. */
    askElement(name: string, elements: VariableCandidate[]): Promise<VariableCandidate | "typed-value" | undefined>;
    /** The type of the value to give a variable, and why it has to be given, by the server's code. */
    askType(question: { name: string; reason?: string; types: string[] }): Promise<string | undefined>;
    askValue(question: { name: string; type: string; proposed: string }): Promise<string | undefined>;

    /** Runs the evaluation, and shows that it is in progress. */
    whileEvaluating(evaluation: () => Promise<void>): Promise<void>;
    /** How to change the map to get candidates. */
    suggested(suggestion: string): void;
    mapNotUsed(reason: string): void;
    /** The evaluation stops: the data file has no value for these variables, and the user is not asked for one (#390). */
    createdByMap(names: string[]): void;
    evaluated(evaluation: ShownEvaluation): Promise<void>;
    failed(message: string): void;
    /** The package is loaded, but definitions are still missing: loading it again would not help. */
    stillMissing(missing: MissingDefinition[]): void;
}

/** The validation server, as the evaluation uses it. */
export interface FhirPathServer {
    evaluateFhirPath(request: FhirPathRequest): Promise<Result<FhirPathAnswer>>;
}

/** Offers to load the package that may have the missing definitions: whether it was loaded. */
export type OfferToLoadPackage = (missing: MissingDefinition[]) => Promise<boolean>;

export class FhirPathSession {
    private lastExpression = "";
    private readonly lastVariables = new Map<string, TypedValue>();
    // The last choice for each FML file; the cursor comes first
    private readonly lastGroups = new Map<string, GroupChoice>();

    constructor(
        private readonly server: FhirPathServer,
        private readonly offerToLoadPackage: OfferToLoadPackage,
        private readonly view: FhirPathView,
    ) {}

    /** One evaluation, from the choice of the data file to the result, or until the user cancels a question. */
    async run(editor: MapEditor): Promise<void> {
        const data = await this.view.askDataFile();
        if (data === undefined) {
            return;
        }
        const groups = groupNames(editor.text());
        const chosen = await this.chooseGroup(editor, groups);
        if (chosen === undefined) {
            return;
        }
        const { group } = chosen;
        const expression = await this.view.askExpression({ data, group, proposed: this.proposedExpression(editor) });
        if (expression === undefined || expression.trim() === "") {
            return;
        }
        this.lastExpression = expression;

        const evaluated = await this.evaluateWithVariables(
            {
                expression,
                data,
                ...(group === undefined ? {} : { source: editor.file, group }),
                variables: {},
            },
            groups,
        );
        if (evaluated === undefined) {
            return;
        }
        const { result } = evaluated;
        if (result.ok) {
            const { variables, items, mapNotUsed } = result.data;
            await this.view.evaluated({
                expression,
                data,
                group: evaluated.group ?? null,
                mapNotUsed,
                variables,
                items,
            });
            return;
        }
        // Still missing: the user already accepted to load the package
        const missing = missingDefinitionsOf(result);
        if (missing === undefined) {
            this.view.failed(result.message);
        } else {
            this.view.stillMissing(missing);
        }
    }

    // The group at the cursor, or else the only one of the map, or else the user's choice: undefined when they cancel
    private async chooseGroup(editor: MapEditor, names: string[]): Promise<GroupChoice | undefined> {
        const group = groupAt(editor.text(), editor.cursor()) ?? (names.length === 1 ? names[0] : undefined);
        if (group !== undefined || names.length === 0) {
            return { group };
        }
        const choices: GroupChoice[] = [...names.map((name) => ({ group: name })), {}];
        const last = this.lastGroups.get(editor.file);
        const picked = await this.view.askGroup(
            last ? currentFirst(choices, (choice) => choice.group === last.group) : choices,
        );
        if (picked !== undefined) {
            this.lastGroups.set(editor.file, { group: picked.group });
        }
        return picked;
    }

    // The selection is only a proposal: a `where` clause applies to the current element of a rule, so the user often
    // has to write it from the root of the resource
    private proposedExpression(editor: MapEditor): string {
        const selected = editor.selectedText().replace(/\s*\r?\n\s*/g, " ");
        return selected.trim() || this.lastExpression;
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
            const picked = await this.view.askOtherGroup({ absent, group, others });
            if (picked === undefined) {
                return undefined;
            }
            if (picked !== group) {
                this.lastGroups.set(source, { group: picked });
                return this.evaluateWithVariables({ ...request, group: picked }, groups);
            }
        }
        const created = variablesOf(problem, "produced-by-map");
        if (created.length > 0) {
            this.view.createdByMap(created);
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

    // The server names every variable without a value at once: the extension does not parse FHIRPath
    private async askVariables(names: string[], problem: ServerProblem): Promise<Variables | undefined> {
        if (problem.suggestion) {
            this.view.suggested(problem.suggestion);
        } else if (problem.mapNotUsed) {
            this.view.mapNotUsed(problem.mapNotUsed);
        }
        const variables: Variables = {};
        for (const name of names) {
            const found = problem.candidates?.[name];
            const variable = found?.elements.length
                ? await this.chooseElement(name, found.elements)
                : await this.typeValue(name, found?.reason);
            if (variable === undefined) {
                return undefined;
            }
            variables[name] = variable;
        }
        return variables;
    }

    private async chooseElement(name: string, elements: VariableCandidate[]): Promise<FhirPathVariable | undefined> {
        const picked = await this.view.askElement(name, elements);
        if (picked === undefined) {
            return undefined;
        }
        if (picked === "typed-value") {
            return this.typeValue(name);
        }
        const { type, path, value } = picked;
        return path === undefined ? { type, value: value ?? "" } : { path };
    }

    private async typeValue(name: string, reason?: string): Promise<TypedValue | undefined> {
        const last = this.lastVariables.get(name);
        const types = currentFirst(VARIABLE_TYPES, (type) => type === last?.type);
        const type = await this.view.askType({ name, reason, types });
        if (type === undefined) {
            return undefined;
        }
        const proposed = last?.type === type ? last.value : "";
        const value = await this.view.askValue({ name, type, proposed });
        if (value === undefined) {
            return undefined;
        }
        this.lastVariables.set(name, { type, value });
        return { type, value };
    }

    private async evaluate(request: FhirPathRequest): Promise<Result<FhirPathAnswer>> {
        let result!: Result<FhirPathAnswer>;
        await this.view.whileEvaluating(async () => {
            result = await this.server.evaluateFhirPath(request);
        });
        return result;
    }
}

// The variables without a value the server gives this reason for
function variablesOf(problem: ServerProblem, reason: "not-in-group" | "produced-by-map"): string[] {
    return (problem.unboundVariables ?? []).filter((name) => problem.candidates?.[name]?.reason === reason);
}

// A list opens on its first choice
function currentFirst<T>(choices: T[], isCurrent: (choice: T) => boolean): T[] {
    return [...choices.filter(isCurrent), ...choices.filter((choice) => !isCurrent(choice))];
}

/**
 * The validation run, seen from the extension (#400): runs a map on a data file, tells the outcome, and offers to load
 * the package when a definition is missing (#377), then runs again on the same files. Pure, no `vscode`: what shows a
 * run to the user is a narrow interface.
 */
import { missingDefinitionsOf, type MissingDefinition, type Result, type ResultReport } from "./ServerResults";
import type { RequestedLoadView, WorkingPackage } from "./WorkingPackage";

/** The validation server, as the run uses it. */
export interface ValidationRunServer {
    validateStructureMap(map: string, data: string): Promise<Result<ResultReport | undefined>>;
}

/** The files of a run. Without an active editor, `map` is empty: the server says that it cannot read it. */
export interface RunInputs {
    map: string;
    data: string;
}

/** Shows a run to the user. */
export interface ValidationRunView {
    /** Runs the validation, and shows that it is in progress. */
    whileRunning(run: () => Promise<void>): Promise<void>;
    /** The map ran. An older server gives no result report. */
    completed(report: ResultReport | undefined): void;
    failed(message: string): void;
    /** Names the missing definitions and offers to load the package: whether the user accepts. */
    offerToLoad(missing: MissingDefinition[]): Promise<boolean>;
    /** The package is loaded, but definitions are still missing: loading it again would not help. */
    stillMissing(missing: MissingDefinition[]): void;
}

export interface ValidationRunDependencies {
    server: ValidationRunServer;
    /** Shows the syntax error of a map, or clears it. */
    diagnostics: { update(map: string, result: Result<unknown>): void };
    workingPackage: WorkingPackage;
    view: ValidationRunView;
    loadView: RequestedLoadView;
}

export class ValidationRun {
    constructor(private readonly deps: ValidationRunDependencies) {}

    /** Ends once the outcome is told, the user's answer and the second run included. */
    async run(inputs: RunInputs): Promise<void> {
        const first = await this.validate(inputs);
        const missing = missingDefinitionsOf(first);
        if (missing === undefined) {
            this.tell(first);
            return;
        }
        if (!(await this.offerToLoadPackage(missing))) {
            return;
        }
        const second = await this.validate(inputs);
        const stillMissing = missingDefinitionsOf(second);
        if (stillMissing === undefined) {
            this.tell(second);
        } else {
            this.deps.view.stillMissing(stillMissing);
        }
    }

    /** Offers to load the package that may have the missing definitions: whether it was loaded. */
    async offerToLoadPackage(missing: MissingDefinition[]): Promise<boolean> {
        const { view, workingPackage, loadView } = this.deps;
        return (await view.offerToLoad(missing)) && workingPackage.loadOnRequest(loadView);
    }

    private async validate({ map, data }: RunInputs): Promise<Result<ResultReport | undefined>> {
        let result!: Result<ResultReport | undefined>;
        await this.deps.view.whileRunning(async () => {
            result = await this.deps.server.validateStructureMap(map, data);
            if (map) {
                this.deps.diagnostics.update(map, result);
            }
        });
        return result;
    }

    private tell(result: Result<ResultReport | undefined>): void {
        if (result.ok) {
            this.deps.view.completed(result.data);
        } else {
            this.deps.view.failed(result.message);
        }
    }
}

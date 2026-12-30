import { OutputChannel, Terminal, window, workspace, WorkspaceConfiguration } from "vscode";
import fs from "fs";
import { FmlDiagnostics } from "./FmlDiagnostics";
import { missingMessage, stillMissingMessage } from "./core/MissingDefinitionMessages";
import type { MissingDefinition } from "./core/ServerResults";
import { ValidationRun, type ValidationRunServer, type ValidationRunView } from "./core/ValidationRun";
import type { RequestedLoadView, WorkingPackage } from "./core/WorkingPackage";
import { packageLoadView } from "./PackageLoadMessages";
import { showResultReport } from "./ResultReportMessages";
import { executeWithProgress, getDataFile, logData, pickDataFile } from "./utils";
import { UiConstants } from "./constants/UiConstants";

const LOAD_AND_RUN_AGAIN = "Load package and run again";

/** The validation server, as the validation commands use it. */
export interface FmlValidationServer extends ValidationRunServer {
    /** The working package the server loads, if any. */
    readonly packagePath: string | undefined;
}

/** The validation commands: they choose the files and show the messages of a validation run. */
export class FmlValidation {
    logger: OutputChannel;
    terminal!: Terminal;
    config: WorkspaceConfiguration;
    server: FmlValidationServer;
    private readonly loadView: RequestedLoadView;
    private readonly validationRun: ValidationRun;

    constructor(
        outputChannel: OutputChannel,
        server: FmlValidationServer,
        diagnostics: FmlDiagnostics,
        private readonly workingPackage: WorkingPackage,
    ) {
        this.logger = outputChannel;
        this.config = workspace.getConfiguration(UiConstants.configName);
        this.server = server;
        this.loadView = {
            ...packageLoadView(outputChannel, (message) => void window.showInformationMessage(message)),
            checkPackage: () => this.checkPackagePath(),
        };
        this.validationRun = new ValidationRun({
            server,
            diagnostics,
            workingPackage,
            view: validationRunView(outputChannel),
            loadView: this.loadView,
        });
    }

    /**
     * Loads the package, then validates the map that was open when the command started; if none was, the one open once
     * the package is loaded.
     */
    public async validateAfterLoadingPackage(): Promise<void> {
        const map = activeFile();
        await this.workingPackage.loadThenValidate(this.loadView, () => this.chooseDataFileAndRun(map ?? activeFile()));
    }

    public async validateWithDefaultFiles(): Promise<void> {
        logData("Start validation", this.logger);
        this.initConfig();
        await this.validationRun.run({ map: activeFile() ?? "", data: getDataFile() });
    }

    public async validateWithPossibilityToChooseFiles(): Promise<void> {
        const map = activeFile();
        await this.checkPackagePathWarningMessage();
        await this.chooseDataFileAndRun(map);
    }

    private async chooseDataFileAndRun(map: string | undefined): Promise<void> {
        logData("Start validation", this.logger);
        this.initConfig();
        const data = await pickDataFile();
        if (map !== undefined && data !== undefined) {
            await this.validationRun.run({ map, data });
        }
    }

    public async checkPackagePathWarningMessage() {
        const isPackagePath: boolean = await this.isPackagePath();
        if (!isPackagePath) {
            await window.showWarningMessage("There is no output\\package.tgz file in this project!", { modal: true });
            return false;
        }

        return true;
    }

    public async checkPackagePath() {
        const isPackagePath: boolean = await this.isPackagePath();
        if (!isPackagePath) {
            await window.showErrorMessage("There is no output\\package.tgz file in this project!", { modal: true });
            return false;
        }

        return true;
    }

    /** Names the missing definitions and offers to load the package: whether it was loaded. */
    public offerToLoadPackage(missing: MissingDefinition[]): Promise<boolean> {
        return this.validationRun.offerToLoadPackage(missing);
    }

    private initConfig() {
        logData("Start retrieve configuration", this.logger);
        this.config = workspace.getConfiguration(UiConstants.configName);
        logData("End retrieve configuration", this.logger);
    }

    /** Whether the working package the server loads exists. */
    public async isPackagePath(): Promise<boolean> {
        const packagePath = this.server.packagePath;
        if (!packagePath) {
            return false;
        }
        try {
            await fs.promises.access(packagePath, fs.constants.F_OK);
            return true;
        } catch {
            return false;
        }
    }
}

function activeFile(): string | undefined {
    return window.activeTextEditor?.document.uri.fsPath;
}

function validationRunView(logger: OutputChannel): ValidationRunView {
    return {
        whileRunning: (run) =>
            executeWithProgress("Validation in progress...", async () => {
                await run();
                logData("End validation", logger);
            }),
        // Not awaited: the run is over, whether the user closes the message or not
        completed: (report) =>
            void (report
                ? showResultReport(report)
                : window.showInformationMessage("Validation completed successfully.")),
        failed: (message) => void window.showErrorMessage(`Validation error occurred: ${message}`),
        offerToLoad: async (missing) =>
            (await window.showErrorMessage(missingMessage(missing), LOAD_AND_RUN_AGAIN)) === LOAD_AND_RUN_AGAIN,
        stillMissing: (missing) => void window.showErrorMessage(stillMissingMessage(missing)),
    };
}

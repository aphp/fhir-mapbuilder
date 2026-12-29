import vscode, { OutputChannel, Terminal, window, workspace, WorkspaceConfiguration } from "vscode";
import fs from "fs";
import { FmlDiagnostics } from "./FmlDiagnostics";
import { missingDefinitionsOf, missingMessage, stillMissingMessage } from "./MissingDefinitionMessages";
import { loadedMessage, reportMissingDependencies } from "./PackageLoadMessages";
import { showResultReport } from "./ResultReportMessages";
import { MissingDefinition, ValidationServer } from "./ValidationServer";
import { executeWithProgress, getDataFile, logData, pickDataFile } from "./utils";
import { UiConstants } from "./constants/UiConstants";

const LOAD_AND_RUN_AGAIN = "Load package and run again";

/** The files of a validation run, kept to run it again whatever the active editor is by then. */
interface RunInputs {
    map: string;
    data: string;
}

export class FmlValidation {
    logger: OutputChannel;
    terminal!: Terminal;
    config: WorkspaceConfiguration;
    server: ValidationServer;

    constructor(
        outputChannel: OutputChannel,
        server: ValidationServer,
        private readonly diagnostics: FmlDiagnostics,
    ) {
        this.logger = outputChannel;
        this.config = workspace.getConfiguration(UiConstants.configName);
        this.server = server;
    }

    /** Whether the package was loaded; the user is told either way. */
    public async loadPackage(): Promise<boolean> {
        let loaded = false;
        await executeWithProgress("Loading new package in progress...", async () => {
            const result = await this.server.resetAndLoadEngine();
            loaded = result.ok;
            if (result.ok) {
                vscode.window.showInformationMessage(loadedMessage(result.data));
                reportMissingDependencies(result.data, this.logger);
            } else {
                vscode.window.showErrorMessage(`Failed to load package: ${result.message}`);
            }
        });
        return loaded;
    }

    public async validateWithDefaultFiles(): Promise<void> {
        logData("Start validation", this.logger);
        this.initConfig();
        await this.performValidation();
    }

    public async validateWithPossibilityToChooseFiles(): Promise<void> {
        logData("Start validation", this.logger);
        this.initConfig();
        await this.checkPackagePathWarningMessage();
        const { editor, keepGoing } = await this.chooseFilesAndContinue();
        if (editor && keepGoing) {
            await this.performValidation();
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

    private async performValidation(): Promise<void> {
        await this.run({ map: window.activeTextEditor?.document.uri.fsPath ?? "", data: getDataFile() });
    }

    private async run(inputs: RunInputs, packageJustLoaded = false): Promise<void> {
        await executeWithProgress("Validation in progress...", async () => {
            const result = await this.server.validateStructureMap(inputs.map, inputs.data);
            if (inputs.map) {
                this.diagnostics.update(inputs.map, result);
            }
            const missing = result.ok ? undefined : missingDefinitionsOf(result.problem);
            logData("End validation", this.logger);
            if (result.ok && result.data) {
                // Not awaited: the progress would stay until the user closes the message
                void showResultReport(result.data);
            } else if (result.ok) {
                window.showInformationMessage("Validation completed successfully.");
            } else if (missing && packageJustLoaded) {
                window.showErrorMessage(stillMissingMessage(missing));
            } else if (missing) {
                // Not awaited either
                void this.offerToLoadPackage(missing, inputs);
            } else {
                window.showErrorMessage(`Validation error occurred: ${result.message}`);
            }
        });
    }

    // Resolves once the message is closed, or the new run is over
    private async offerToLoadPackage(missing: MissingDefinition[], inputs: RunInputs): Promise<void> {
        if ((await window.showErrorMessage(missingMessage(missing), LOAD_AND_RUN_AGAIN)) !== LOAD_AND_RUN_AGAIN) {
            return;
        }
        if ((await this.checkPackagePath()) && (await this.loadPackage())) {
            await this.run(inputs, true);
        }
    }

    private async chooseFilesAndContinue() {
        const editor = window.activeTextEditor;
        const keepGoing = await this.openFileDialog();

        return { editor, keepGoing };
    }

    private initConfig() {
        logData("Start retrieve configuration", this.logger);
        this.config = workspace.getConfiguration(UiConstants.configName);
        logData("End retrieve configuration", this.logger);
    }

    public async openFileDialog(): Promise<boolean> {
        const picked = (await pickDataFile()) !== undefined;
        if (picked) {
            this.config = workspace.getConfiguration(UiConstants.configName);
        }
        return picked;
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

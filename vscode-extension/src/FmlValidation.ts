import vscode, {
    ConfigurationTarget,
    OpenDialogOptions,
    OutputChannel,
    Terminal,
    window,
    workspace,
    WorkspaceConfiguration,
} from "vscode";
import fs from "fs";
import { FmlDiagnostics } from "./FmlDiagnostics";
import { loadedMessage, reportMissingDependencies } from "./PackageLoadMessages";
import { showResultReport } from "./ResultReportMessages";
import { ValidationServer } from "./ValidationServer";
import { executeWithProgress, getDataFile, logData } from "./utils";
import { UiConstants } from "./constants/UiConstants";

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

    public async loadPackage() {
        await executeWithProgress("Loading new package in progress...", async () => {
            const result = await this.server.resetAndLoadEngine();
            if (result.ok) {
                vscode.window.showInformationMessage(loadedMessage(result.data));
                reportMissingDependencies(result.data, this.logger);
            } else {
                vscode.window.showErrorMessage(`Failed to load package: ${result.message}`);
            }
        });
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
        await executeWithProgress("Validation in progress...", async () => {
            const sourceFilePath = window.activeTextEditor?.document.uri.fsPath ?? "";
            const result = await this.server.validateStructureMap(sourceFilePath, getDataFile());
            if (sourceFilePath) {
                this.diagnostics.update(sourceFilePath, result);
            }
            logData("End validation", this.logger);
            if (result.ok && result.data) {
                // Not awaited: the progress would stay until the user closes the message
                void showResultReport(result.data);
            } else if (result.ok) {
                window.showInformationMessage("Validation completed successfully.");
            } else {
                window.showErrorMessage(`Validation error occurred: ${result.message}`);
            }
        });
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
        const options: OpenDialogOptions = {
            canSelectMany: false,
            filters: {
                Json: ["json"],
            },
        };

        const fileUri = await window.showOpenDialog(options);

        if (fileUri && fileUri[0]) {
            const filePath = fileUri[0].fsPath;
            await this.config.update("dataFile", filePath, ConfigurationTarget.Global);
            this.config = workspace.getConfiguration(UiConstants.configName);
            return true;
        }

        return false;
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

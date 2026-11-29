import * as vscode from "vscode";
import { OutputChannel } from "vscode";
import os from "os";
import path from "path";
import { loadOrCreateApiToken } from "./ApiToken";
import { FmlCompletionProvider } from "./FmlCompletionProvider";
import { FhirDefinition } from "./FhirDefinition";
import { FmlValidation } from "./FmlValidation";
import { MapBuilderWatcher } from "./MapBuilderWatcher";
import { notifyTokenMismatch } from "./TokenMismatch";
import { ValidationServer, ValidationServerConfig } from "./ValidationServer";
import { axiosHttpClient, childProcessLauncher, outputChannelLogger } from "./ValidationServerAdapters";
import { UiConstants } from "./constants/UiConstants";

const FML_MODE = { language: "fml", scheme: "file" };
const DEFAULT_PORT = 9031;
const DEFAULT_JAR_NAME = "fhir-mapbuilder-validation";
const SHOW_LOG = "Show log";

let watcher: MapBuilderWatcher | undefined;
// The single instance built at activation: it holds the token the running server expects
let server: ValidationServer | undefined;

// No global try/catch: an unexpected failure reaches VS Code's extension activation log
export async function activate(context: vscode.ExtensionContext): Promise<{
    completionProviderInstance: FmlCompletionProvider | null;
}> {
    const principalChannel = UiConstants.principalChannel;
    const detailsChannel = UiConstants.detailsChannel;

    // Autocompletion first: it must work whatever happens to the validation server
    const [, completionProviderInstance] = addAutoComplete(principalChannel, context);
    addFMLTemplate(context);

    const apiToken = await loadOrCreateApiToken(context.secrets);
    const config = buildServerConfig(apiToken);
    // The mismatch toast already says what to do: no startup toast on top of it
    let tokenMismatchNotified = false;
    const validationServer = new ValidationServer(
        config,
        axiosHttpClient,
        childProcessLauncher,
        outputChannelLogger(detailsChannel),
        () => {
            tokenMismatchNotified = true;
            void notifyTokenMismatch(detailsChannel, config.port);
        },
    );
    server = validationServer;

    addValidationCommand(principalChannel, validationServer, context);
    addValidationWithDefaultFilesCommand(principalChannel, validationServer, context);
    addValidationAfterLoadingPackageCommand(principalChannel, validationServer, context);
    watcher = new MapBuilderWatcher(detailsChannel, validationServer);

    // Start at launch, without holding up the activation
    void validationServer.ensureRunning().then(async (result) => {
        if (result.ok) {
            if (result.data.started) {
                void vscode.window.showInformationMessage("Validation server started");
            }
        } else if (!tokenMismatchNotified) {
            const choice = await vscode.window.showErrorMessage(
                `FHIR MapBuilder: the validation server could not start: ${result.message}`,
                SHOW_LOG,
            );
            if (choice === SHOW_LOG) {
                detailsChannel.show();
            }
        }
    });

    return { completionProviderInstance };
}

// VS Code waits for the returned promise, so the server is stopped before the window goes
export function deactivate(): Promise<unknown> | undefined {
    watcher?.dispose();
    return server?.shutdown();
}

// Read once: a change to a FhirMapBuilder.* setting applies after a window reload
function buildServerConfig(apiToken: string): ValidationServerConfig {
    const settings = vscode.workspace.getConfiguration(UiConstants.configName);
    const jarName = settings.get<string>("jarName") || DEFAULT_JAR_NAME;
    const extensionPath = vscode.extensions.getExtension(UiConstants.extensionPublisher)?.extensionPath ?? "";
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return {
        port: Number(settings.get("port")) || DEFAULT_PORT,
        jarPath: path.join(extensionPath, "target", `${jarName}.jar`),
        javaPath: settings.get<string>("javaExecutablePath") || undefined,
        javaVmArgs: (settings.get<string>("javaVmArgs") ?? "").split(/\s+/).filter((arg) => arg.length > 0),
        includeWorkingPackage: settings.get<boolean>("IncludeWorkingPackage") ?? true,
        packagePath: workspaceFolder ? path.join(workspaceFolder, "output", "package.tgz") : undefined,
        outputFolderParent: path.join(workspaceFolder ?? os.homedir(), "fml-generated"),
        apiToken,
    };
}

function addAutoComplete(
    outputChannel: OutputChannel,
    context: vscode.ExtensionContext,
): [FhirDefinition, FmlCompletionProvider] {
    const fhirDefinitionInstance = new FhirDefinition(outputChannel);
    const completionProviderInstance = new FmlCompletionProvider(fhirDefinitionInstance, outputChannel);

    context.subscriptions.push(
        vscode.languages.registerCompletionItemProvider(FML_MODE, completionProviderInstance, "."),
    );

    return [fhirDefinitionInstance, completionProviderInstance];
}

function addFMLTemplate(context: vscode.ExtensionContext) {
    context.subscriptions.push(
        vscode.commands.registerCommand("fhirMapBuilder.InsertTemplate", () => {
            if (vscode.window.activeTextEditor) {
                vscode.languages.setTextDocumentLanguage(
                    vscode.window.activeTextEditor.document,
                    FML_MODE.language as string,
                );
                vscode.commands.executeCommand("editor.action.insertSnippet", { name: "Template" });
            }
        }),
    );
}

function addValidationCommand(
    outputChannel: OutputChannel,
    validationServer: ValidationServer,
    context: vscode.ExtensionContext,
) {
    context.subscriptions.push(
        vscode.commands.registerCommand("fhirMapBuilder.Validation", async () => {
            const fmlValidation = new FmlValidation(outputChannel, validationServer);
            await fmlValidation.validateWithPossibilityToChooseFiles();
        }),
    );
}

function addValidationWithDefaultFilesCommand(
    outputChannel: OutputChannel,
    validationServer: ValidationServer,
    context: vscode.ExtensionContext,
) {
    context.subscriptions.push(
        vscode.commands.registerCommand("fhirMapBuilder.ValidationWithDefaultFiles", async () => {
            const fmlValidation = new FmlValidation(outputChannel, validationServer);
            await fmlValidation.validateWithDefaultFiles();
        }),
    );
}

function addValidationAfterLoadingPackageCommand(
    outputChannel: OutputChannel,
    validationServer: ValidationServer,
    context: vscode.ExtensionContext,
) {
    context.subscriptions.push(
        vscode.commands.registerCommand("fhirMapBuilder.ValidationAfterLoadingPackage", async () => {
            const fmlValidation = new FmlValidation(outputChannel, validationServer);
            const isPackagePath = await fmlValidation.checkPackagePath();
            if (isPackagePath) {
                await fmlValidation.loadPackage();
                await fmlValidation.validateWithPossibilityToChooseFiles();
            }
        }),
    );
}

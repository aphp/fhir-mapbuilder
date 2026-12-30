import * as vscode from "vscode";
import { OutputChannel } from "vscode";
import os from "os";
import path from "path";
import { loadOrCreateApiToken } from "./ApiToken";
import { FmlCompletionProvider } from "./FmlCompletionProvider";
import { registerFhirPathEvaluation } from "./FhirPathEvaluation";
import { FmlDiagnostics } from "./FmlDiagnostics";
import { FmlValidation } from "./FmlValidation";
import { MapBuilderWatcher } from "./MapBuilderWatcher";
import { mcpServerConfiguration, mcpServerDefinition } from "./McpServerDefinition";
import { MapDiagramPanel } from "./MapDiagramPanel";
import { DefinitionCatalogue } from "./core/DefinitionCatalogue";
import type { MapParse } from "./core/MapParse";
import { PackageCache } from "./PackageCache";
import { serverAddress } from "./ServerAddress";
import { SushiConfigWatcher } from "./SushiConfigWatcher";
import { notifyTokenMismatch } from "./TokenMismatch";
import { ServerRestart } from "./ServerRestart";
import { LaunchSettings, ValidationServer, ValidationServerConfig } from "./ValidationServer";
import { axiosHttpClient, childProcessLauncher, outputChannelLogger } from "./ValidationServerAdapters";
import { UiConstants } from "./constants/UiConstants";
import { isFmlFile, logData } from "./utils";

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
    const completionProviderInstance = addAutoComplete(principalChannel, context);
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

    // One collection for the window: the map parse and every validation command show syntax errors in it (ADR 0008)
    const diagnosticCollection = vscode.languages.createDiagnosticCollection(FML_MODE.language);
    context.subscriptions.push(diagnosticCollection);
    const diagnostics = new FmlDiagnostics(diagnosticCollection);
    watcher = new MapBuilderWatcher(detailsChannel, validationServer);
    const { mapParse, workingPackage } = watcher;
    const parseAllMaps = watcher.parseAllFmlFiles.bind(watcher);
    // Every parse of a map, published once (#312): the diagnostics show its syntax error
    mapParse.onParsed((file, result) => diagnostics.update(file, result));
    const newValidation = () => new FmlValidation(principalChannel, validationServer, diagnostics, workingPackage);

    addValidationCommand(newValidation, context);
    addValidationWithDefaultFilesCommand(newValidation, context);
    addValidationAfterLoadingPackageCommand(newValidation, context);
    addMapDiagramCommand(mapParse, context);
    registerFhirPathEvaluation(validationServer, (missing) => newValidation().offerToLoadPackage(missing), context);
    addAgentTools(config, validationServer, context);
    const serverRestart = new ServerRestart(
        {
            otherConsumers: () => validationServer.otherConsumers(),
            launchDifference: () => validationServer.launchDifference(),
            restart: () => validationServer.restart(readLaunchSettings()),
        },
        detailsChannel,
        // The new engine has forgotten the maps that others import
        parseAllMaps,
    );
    context.subscriptions.push(
        vscode.commands.registerCommand("fhirMapBuilder.RestartValidationServer", () => serverRestart.run()),
    );

    // Start at launch, without holding up the activation
    void validationServer.ensureRunning().then(async (result) => {
        if (result.ok) {
            if (result.data.started) {
                void vscode.window.showInformationMessage("Validation server started");
            } else {
                await serverRestart.offer();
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

// VS Code waits for the returned promise, so the server knows that the window goes
export function deactivate(): Promise<unknown> | undefined {
    watcher?.dispose();
    return server?.withdraw();
}

// Read at activation, then at each restart of the server
function readLaunchSettings(): LaunchSettings {
    const settings = vscode.workspace.getConfiguration(UiConstants.configName);
    const jarName = settings.get<string>("jarName") || DEFAULT_JAR_NAME;
    const extensionPath = vscode.extensions.getExtension(UiConstants.extensionPublisher)?.extensionPath ?? "";
    return {
        jarPath: path.join(extensionPath, "target", `${jarName}.jar`),
        javaPath: settings.get<string>("javaExecutablePath") || undefined,
        javaVmArgs: (settings.get<string>("javaVmArgs") ?? "").split(/\s+/).filter((arg) => arg.length > 0),
        includeWorkingPackage: settings.get<boolean>("IncludeWorkingPackage") ?? true,
    };
}

// Read once: a change to the port applies after a window reload
function buildServerConfig(apiToken: string): ValidationServerConfig {
    const settings = vscode.workspace.getConfiguration(UiConstants.configName);
    const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return {
        ...readLaunchSettings(),
        version: String(vscode.extensions.getExtension(UiConstants.extensionPublisher)?.packageJSON?.version ?? ""),
        port: Number(settings.get("port")) || DEFAULT_PORT,
        packagePath: workspaceFolder ? path.join(workspaceFolder, "output", "package.tgz") : undefined,
        outputFolderParent: path.join(workspaceFolder ?? os.homedir(), "fml-generated"),
        apiToken,
    };
}

// The id of the provider in package.json (contributes.mcpServerDefinitionProviders)
const MCP_PROVIDER_ID = "fhirMapBuilder.agentTools";

// The agent tools (ADR 0011): VS Code agents get a complete definition, built from the port setting and the token
// alone, so no server has to run for it. No change event: the port and the token are read once per window, and a definition
// pointing at a new port would reach a server nobody started.
function addAgentTools(
    config: ValidationServerConfig,
    validationServer: ValidationServer,
    context: vscode.ExtensionContext,
) {
    const address = serverAddress(config.port, config.apiToken);
    const data = mcpServerDefinition(address);
    const definition = new vscode.McpHttpServerDefinition(data.label, vscode.Uri.parse(data.uri), data.headers);
    context.subscriptions.push(
        vscode.lm.registerMcpServerDefinitionProvider(MCP_PROVIDER_ID, {
            provideMcpServerDefinitions: () => [definition],
            // Best effort: VS Code may not call it when it forwards the definition to the Copilot harness, where the
            // tools fail until the server runs (opening an FML file starts it). A server that cannot start fails with
            // its cause, which VS Code hands to the language model.
            resolveMcpServerDefinition: async (server) => {
                const running = await validationServer.ensureRunning();
                if (!running.ok) {
                    throw new Error(`the validation server could not start: ${running.message}`);
                }
                return server;
            },
        }),
        vscode.commands.registerCommand("fhirMapBuilder.CopyMcpServerConfiguration", async () => {
            await vscode.env.clipboard.writeText(mcpServerConfiguration(address));
            void vscode.window.showInformationMessage(
                "FHIR MapBuilder: MCP server configuration copied. Paste it into your MCP client's configuration;" +
                    " it holds the API token.",
            );
        }),
    );
}

function addAutoComplete(outputChannel: OutputChannel, context: vscode.ExtensionContext): FmlCompletionProvider {
    const catalogue = new DefinitionCatalogue(new PackageCache(outputChannel), {
        configurationUnreadable: (error) =>
            logData(`The SUSHI configuration could not be parsed: ${error}`, outputChannel),
        packageFailed: (packageKey, error) => {
            const message = `Could not load definition information for package ${packageKey}`;
            void vscode.window.showInformationMessage(message);
            logData(`${message} : ${error}`, outputChannel);
        },
    });
    const completionProviderInstance = new FmlCompletionProvider(catalogue);

    context.subscriptions.push(
        new SushiConfigWatcher(catalogue, outputChannel),
        vscode.languages.registerCompletionItemProvider(FML_MODE, completionProviderInstance, "."),
    );

    return completionProviderInstance;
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

// From the editor title menu, which passes the file; from the palette or the keybinding, on the active editor
function addMapDiagramCommand(mapParse: MapParse, context: vscode.ExtensionContext) {
    context.subscriptions.push(
        vscode.commands.registerCommand("fhirMapBuilder.ShowMapDiagram", (uri?: vscode.Uri) => {
            const editor = vscode.window.activeTextEditor;
            const file = uri?.fsPath ?? (editor && isFmlFile(editor.document) ? editor.document.uri.fsPath : undefined);
            if (file === undefined) {
                void vscode.window.showWarningMessage("Open an FML file to show its map diagram.");
                return;
            }
            MapDiagramPanel.show(context.extensionUri, mapParse, file);
        }),
    );
}

function addValidationCommand(newValidation: () => FmlValidation, context: vscode.ExtensionContext) {
    context.subscriptions.push(
        vscode.commands.registerCommand("fhirMapBuilder.Validation", async () => {
            const fmlValidation = newValidation();
            await fmlValidation.validateWithPossibilityToChooseFiles();
        }),
    );
}

function addValidationWithDefaultFilesCommand(newValidation: () => FmlValidation, context: vscode.ExtensionContext) {
    context.subscriptions.push(
        vscode.commands.registerCommand("fhirMapBuilder.ValidationWithDefaultFiles", async () => {
            const fmlValidation = newValidation();
            await fmlValidation.validateWithDefaultFiles();
        }),
    );
}

function addValidationAfterLoadingPackageCommand(newValidation: () => FmlValidation, context: vscode.ExtensionContext) {
    context.subscriptions.push(
        vscode.commands.registerCommand("fhirMapBuilder.ValidationAfterLoadingPackage", async () => {
            await newValidation().validateAfterLoadingPackage();
        }),
    );
}

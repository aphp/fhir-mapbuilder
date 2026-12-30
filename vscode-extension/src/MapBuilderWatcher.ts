import vscode, { FileSystemWatcher, OutputChannel, TextDocument, Uri, workspace, WorkspaceConfiguration } from "vscode";
import { FmlFileEvents, MapParse } from "./core/MapParse";
import type { PackageLoad, Result, StructureMapJson } from "./core/ServerResults";
import { loadedMessage, reportMissingDependencies } from "./PackageLoadMessages";
import { collectFilesWithExtension, executeWithProgress, logData } from "./utils";
import { UiConstants } from "./constants/UiConstants";

/** The validation server, as the watcher uses it. */
export interface MapBuilderWatcherServer {
    ensureRunning(): Promise<Result<unknown>>;
    parseStructureMap(filePath: string): Promise<Result<StructureMapJson>>;
    resetAndLoadEngine(): Promise<Result<PackageLoad>>;
}

/**
 * Watches the workspace for FML files and IG packages. It feeds the FML file events to the map parse, logs or shows
 * each published parse, and re-parses every map when a package is loaded.
 */
export class MapBuilderWatcher {
    logger: OutputChannel;
    config: WorkspaceConfiguration;
    server: MapBuilderWatcherServer;
    fmlWatcher!: FileSystemWatcher;
    packageWatcher!: FileSystemWatcher;
    /** The one place FML files are parsed (#312): subscribe to it for the result of each parse. */
    readonly mapParse: MapParse;
    // The files whose next published parse follows their creation: logged as new, not as updated
    private readonly added = new Set<string>();

    constructor(outputChannel: OutputChannel, server: MapBuilderWatcherServer) {
        this.logger = outputChannel;
        this.config = workspace.getConfiguration(UiConstants.configName);
        this.server = server;
        this.fmlWatcher = workspace.createFileSystemWatcher(UiConstants.fmlFilesPathToWatch);
        // Before the map parse subscribes: the file is marked before its parse starts
        this.fmlWatcher.onDidCreate((uri) => this.added.add(uri.fsPath));
        this.mapParse = new MapParse((file) => server.parseStructureMap(file), fmlFileEvents(this.fmlWatcher));
        this.mapParse.onParsed((file, result) => this.report(file, result));
        this.packageWatcher = workspace.createFileSystemWatcher(UiConstants.qaPathToWatch);
        this.packageWatcher.onDidChange(this.loadPackageAndParseFmlFiles, this);
        this.packageWatcher.onDidCreate(this.loadPackageAndParseFmlFiles, this);
        this.parseAllFmlFiles().then((nbFiles) => logData(`${nbFiles} have been successfully parsed!`, this.logger));
    }

    public async loadPackageAndParseFmlFiles() {
        await executeWithProgress("Loading new package in progress...", async () => {
            const result = await this.server.resetAndLoadEngine();
            if (result.ok) {
                logData(loadedMessage(result.data), this.logger);
                reportMissingDependencies(result.data, this.logger);
                this.parseAllFmlFiles().then((nbFiles) => logData(`${nbFiles} files are parsed!`, this.logger));
            } else {
                vscode.window.showErrorMessage(`Failed to load package: ${result.message}`);
            }
        });
    }

    public async parseFmlFilesFromPath(
        inputPath: string | Uri,
        document?: TextDocument,
        eventType: "add" | "change" = "add",
    ): Promise<number> {
        const targetPath = document?.uri.fsPath ?? (inputPath instanceof Uri ? inputPath.fsPath : inputPath);

        if (typeof targetPath !== "string") {
            return 0;
        }

        const fmlFilePaths: string[] = [];
        collectFilesWithExtension(targetPath, fmlFilePaths, ".fml");

        let parsedFileCount = 0;

        for (const filePath of fmlFilePaths) {
            if (eventType === "add") {
                this.added.add(filePath);
            } else {
                this.added.delete(filePath);
            }
            const parseResult = await this.mapParse.parse(filePath);
            if (parseResult.ok) {
                parsedFileCount++;
            }
        }

        return parsedFileCount;
    }

    // Each published parse, whoever asked for it: a log line on success, a toast on failure
    private report(filePath: string, result: Result<StructureMapJson>): void {
        const added = this.added.delete(filePath);
        if (result.ok) {
            const logMessage = added
                ? `New file detected: ${filePath}. The StructureMap has been parsed.`
                : `File updated: ${filePath}. As a result, the StructureMap has been parsed.`;
            logData(logMessage, this.logger);
        } else {
            vscode.window.showErrorMessage(`Error parsing StructureMap in file ${filePath}: ${result.message}`);
        }
    }

    // A server that cannot start fails every file for the same reason: check it once and log the cause instead of one
    // toast per file. Nothing is awaited before ensureRunning(), so at activation this call and activate()'s own share
    // one start, and one Java check.
    public async parseAllFmlFiles(): Promise<number> {
        const fmlFiles = this.getAllFmlFiles();
        if (fmlFiles.length === 0) {
            return 0;
        }
        const running = await this.server.ensureRunning();
        if (!running.ok) {
            logData(`Skipped parsing ${fmlFiles.length} .fml files: ${running.message}`, this.logger);
            return 0;
        }
        let successfullyParsedCount = 0;

        for (const filePath of fmlFiles) {
            successfullyParsedCount += await this.parseFmlFilesFromPath(filePath);
        }

        return successfullyParsedCount;
    }

    private getAllFmlFiles() {
        const fmlFiles: string[] = [];
        // No folder open (the agent tools can activate the extension without one, #339): nothing to parse
        (workspace.workspaceFolders ?? []).forEach((folder) => {
            const folderPath = folder.uri.fsPath;
            collectFilesWithExtension(folderPath, fmlFiles, ".fml");
        });
        return fmlFiles;
    }

    dispose() {
        this.fmlWatcher?.dispose();
        this.packageWatcher?.dispose();
    }
}

// The FML file watcher, by file path: the map parse does not know vscode
function fmlFileEvents(watcher: FileSystemWatcher): FmlFileEvents {
    return {
        onDidCreate: (listener) => watcher.onDidCreate((uri) => listener(uri.fsPath)),
        onDidChange: (listener) => watcher.onDidChange((uri) => listener(uri.fsPath)),
    };
}

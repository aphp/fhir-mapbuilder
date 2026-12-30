import vscode, { FileSystemWatcher, OutputChannel, TextDocument, Uri, workspace, WorkspaceConfiguration } from "vscode";
import { FmlFileEvents, MapParse } from "./core/MapParse";
import type { Result, StructureMapJson } from "./core/ServerResults";
import { WorkingPackage, type PackageServer } from "./core/WorkingPackage";
import { packageLoadView } from "./PackageLoadMessages";
import { collectFilesWithExtension, logData } from "./utils";
import { UiConstants } from "./constants/UiConstants";

/** The validation server, as the watcher uses it. */
export interface MapBuilderWatcherServer extends PackageServer {
    ensureRunning(): Promise<Result<unknown>>;
    parseStructureMap(filePath: string): Promise<Result<StructureMapJson>>;
}

/**
 * Watches the workspace for FML files and IG packages. It feeds the FML file events to the map parse, logs or shows
 * each published parse, and loads the package once it is built.
 */
export class MapBuilderWatcher {
    logger: OutputChannel;
    config: WorkspaceConfiguration;
    server: MapBuilderWatcherServer;
    fmlWatcher!: FileSystemWatcher;
    packageWatcher!: FileSystemWatcher;
    /** The one place FML files are parsed (#312): subscribe to it for the result of each parse. */
    readonly mapParse: MapParse;
    /** The one way to load the package (#399), for the commands too. */
    readonly workingPackage: WorkingPackage;
    // The files whose next published parse follows their creation: logged as new, not as updated
    private readonly added = new Set<string>();
    // The files the user created or changed, until their next published parse: a failure is notified
    private readonly touched = new Set<string>();
    // The files parsed along with all the others, until their next published parse: a failure is only logged (#430)
    private readonly parsedWithAll = new Set<string>();

    constructor(outputChannel: OutputChannel, server: MapBuilderWatcherServer) {
        this.logger = outputChannel;
        this.config = workspace.getConfiguration(UiConstants.configName);
        this.server = server;
        this.fmlWatcher = workspace.createFileSystemWatcher(UiConstants.fmlFilesPathToWatch);
        // Before the map parse subscribes: the file is marked before its parse starts
        this.fmlWatcher.onDidCreate((uri) => {
            this.added.add(uri.fsPath);
            this.touched.add(uri.fsPath);
        });
        this.fmlWatcher.onDidChange((uri) => this.touched.add(uri.fsPath));
        this.mapParse = new MapParse((file) => server.parseStructureMap(file), fmlFileEvents(this.fmlWatcher));
        this.mapParse.onParsed((file, result) => this.report(file, result));
        this.workingPackage = new WorkingPackage(server, async () => {
            const nbFiles = await this.parseAllFmlFiles();
            logData(`${nbFiles} files are parsed!`, this.logger);
        });
        this.packageWatcher = workspace.createFileSystemWatcher(UiConstants.qaPathToWatch);
        this.packageWatcher.onDidChange(this.loadPackageAndParseFmlFiles, this);
        this.packageWatcher.onDidCreate(this.loadPackageAndParseFmlFiles, this);
        this.parseAllFmlFiles().then((nbFiles) => logData(`${nbFiles} have been successfully parsed!`, this.logger));
    }

    public async loadPackageAndParseFmlFiles() {
        await this.workingPackage.load(packageLoadView(this.logger, (message) => logData(message, this.logger)));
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
        collectFilesWithExtension(targetPath, fmlFilePaths, ".fml", this.logger);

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

    // Each published parse, whoever asked for it: a log line on success, a toast on failure. When all the maps are
    // parsed, a failure is only logged, except for a map the user touched meanwhile: one publication answers both.
    private report(filePath: string, result: Result<StructureMapJson>): void {
        const added = this.added.delete(filePath);
        const touched = this.touched.delete(filePath);
        const parsedWithAll = this.parsedWithAll.delete(filePath);
        if (result.ok) {
            const logMessage = added
                ? `New file detected: ${filePath}. The StructureMap has been parsed.`
                : `File updated: ${filePath}. As a result, the StructureMap has been parsed.`;
            logData(logMessage, this.logger);
        } else {
            const message = `Error parsing StructureMap in file ${filePath}: ${result.message}`;
            logData(message, this.logger);
            if (touched || !parsedWithAll) {
                void vscode.window.showErrorMessage(message);
            }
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
            this.parsedWithAll.add(filePath);
            successfullyParsedCount += await this.parseFmlFilesFromPath(filePath);
        }

        return successfullyParsedCount;
    }

    private getAllFmlFiles() {
        const fmlFiles: string[] = [];
        // No folder open (the agent tools can activate the extension without one, #339): nothing to parse
        (workspace.workspaceFolders ?? []).forEach((folder) => {
            const folderPath = folder.uri.fsPath;
            collectFilesWithExtension(folderPath, fmlFiles, ".fml", this.logger);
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

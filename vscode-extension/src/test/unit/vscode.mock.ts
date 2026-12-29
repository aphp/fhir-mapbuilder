/**
 * Hand-written stub of the slice of the `vscode` API that the extension's source
 * files import at load time or exercise in logic (wayfinder #136 / spec #143).
 *
 * `_setup.ts` swaps this in for the real `vscode` module so the unit suites run
 * in plain Node, with no `@vscode/test-cli` host. Only the surface actually used
 * by `src/*.ts` is modelled. Mutable pieces — workspace folders, active editor,
 * configuration values, the installed extension — are reset by
 * `resetVscodeMock()`, which every suite should call in `teardown`.
 */

// --- Enums -----------------------------------------------------------------

export enum FileType {
    Unknown = 0,
    File = 1,
    Directory = 2,
    SymbolicLink = 64,
}

export enum ProgressLocation {
    SourceControl = 1,
    Window = 10,
    Notification = 15,
}

export enum ViewColumn {
    Active = -1,
    Beside = -2,
    One = 1,
    Two = 2,
}

export enum TextEditorRevealType {
    Default = 0,
    InCenter = 1,
    InCenterIfOutsideViewport = 2,
    AtTop = 3,
}

export enum ConfigurationTarget {
    Global = 1,
    Workspace = 2,
    WorkspaceFolder = 3,
}

// --- Value classes -------------------------------------------------------------

export class CompletionItem {
    label: unknown;
    kind?: unknown;
    detail?: string;
    insertText?: unknown;
    // `Models.EnhancedCompletionItem` widens CompletionItem with these.
    elements?: unknown;
    type?: string;

    constructor(label: unknown, kind?: unknown) {
        this.label = label;
        this.kind = kind;
    }
}

export class Uri {
    private constructor(public readonly fsPath: string) {}

    readonly scheme = "file";

    static file(path: string): Uri {
        return new Uri(path);
    }

    // The agent tools' URL (#339): kept as is, read back with toString()
    static parse(value: string): Uri {
        return new Uri(value);
    }

    static joinPath(base: Uri, ...segments: string[]): Uri {
        return new Uri([base.fsPath, ...segments].join("/"));
    }

    toString(): string {
        return this.fsPath;
    }
}

export enum DiagnosticSeverity {
    Error = 0,
    Warning = 1,
    Information = 2,
    Hint = 3,
}

export class Range {
    constructor(
        public readonly startLine: number,
        public readonly startCharacter: number,
        public readonly endLine: number,
        public readonly endCharacter: number,
    ) {}
}

export class Diagnostic {
    source?: string;
    constructor(
        public readonly range: Range,
        public readonly message: string,
        public readonly severity: DiagnosticSeverity = DiagnosticSeverity.Error,
    ) {}
}

/** Fires its listeners at once. */
export class EventEmitter<T> {
    private readonly listeners: ((value: T) => void)[] = [];
    readonly event = (listener: (value: T) => void): DisposableLike => {
        this.listeners.push(listener);
        return { dispose: () => {} };
    };
    fire(value: T): void {
        this.listeners.forEach((listener) => listener(value));
    }
}

/** A diagnostic collection keyed by fsPath, readable back by the tests. */
export class DiagnosticCollectionLike {
    readonly entries = new Map<string, Diagnostic[]>();
    disposed = false;
    constructor(public readonly name: string) {}
    set(uri: Uri, diagnostics: Diagnostic[]): void {
        this.entries.set(uri.fsPath, diagnostics);
    }
    delete(uri: Uri): void {
        this.entries.delete(uri.fsPath);
    }
    get(uri: Uri): Diagnostic[] | undefined {
        return this.entries.get(uri.fsPath);
    }
    dispose(): void {
        this.disposed = true;
    }
}

/** The MCP server definition the extension offers VS Code (#339). */
export class McpHttpServerDefinition {
    constructor(
        public readonly label: string,
        public uri: Uri,
        public headers: Record<string, string> = {},
        public version?: string,
    ) {}
}

// --- Shaped helpers ----------------------------------------------------------

export interface OutputChannelLike {
    name: string;
    append(value: string): void;
    appendLine(value: string): void;
    replace(value: string): void;
    clear(): void;
    show(): void;
    hide(): void;
    dispose(): void;
}

function makeOutputChannel(name: string): OutputChannelLike {
    return {
        name,
        append: () => {},
        appendLine: () => {},
        replace: () => {},
        clear: () => {},
        show: () => {},
        hide: () => {},
        dispose: () => {},
    };
}

type WatcherListener = (...args: unknown[]) => unknown;

export interface DisposableLike {
    dispose(): void;
}

export interface FileSystemWatcherLike {
    onDidChange(listener: WatcherListener, thisArg?: unknown): DisposableLike;
    onDidCreate(listener: WatcherListener, thisArg?: unknown): DisposableLike;
    onDidDelete(listener: WatcherListener, thisArg?: unknown): DisposableLike;
    dispose(): void;
}

function makeFileSystemWatcher(): FileSystemWatcherLike {
    const disposable: DisposableLike = { dispose: () => {} };
    return {
        onDidChange: () => disposable,
        onDidCreate: () => disposable,
        onDidDelete: () => disposable,
        dispose: () => {},
    };
}

export interface FileStatLike {
    type: FileType;
    ctime: number;
    mtime: number;
    size: number;
}

export interface FileSystemLike {
    stat(uri: Uri): Promise<FileStatLike>;
    readFile(uri: Uri): Promise<Uint8Array>;
    writeFile(uri: Uri, content: Uint8Array): Promise<void>;
    readDirectory(uri: Uri): Promise<Array<[string, FileType]>>;
}

function makeFileSystem(): FileSystemLike {
    return {
        stat: () => Promise.resolve({ type: FileType.File, ctime: 0, mtime: 0, size: 0 }),
        readFile: () => Promise.resolve(new Uint8Array()),
        writeFile: () => Promise.resolve(),
        readDirectory: () => Promise.resolve([]),
    };
}

export interface WorkspaceConfigurationLike {
    get<T = unknown>(section: string): T | undefined;
    get<T = unknown>(section: string, defaultValue: T): T;
    has(section: string): boolean;
    inspect(section: string): { key: string; globalValue?: unknown; workspaceValue?: unknown };
    update(section: string, value: unknown, target?: ConfigurationTarget): Promise<void>;
}

// As in VS Code: a workspace value, even an empty one, takes precedence over the user's
const userConfig = new Map<string, unknown>();
const workspaceConfig = new Map<string, unknown>();

const configuration: WorkspaceConfigurationLike = {
    get<T = unknown>(section: string, defaultValue?: T): T | undefined {
        const level = [workspaceConfig, userConfig].find((config) => config.has(section));
        return level ? (level.get(section) as T) : defaultValue;
    },
    has(section: string): boolean {
        return workspaceConfig.has(section) || userConfig.has(section);
    },
    inspect(section: string) {
        return {
            key: section,
            globalValue: userConfig.get(section),
            workspaceValue: workspaceConfig.get(section),
        };
    },
    update(section: string, value: unknown, target?: ConfigurationTarget): Promise<void> {
        (target === ConfigurationTarget.Global ? userConfig : workspaceConfig).set(section, value);
        return Promise.resolve();
    },
};

export interface WorkspaceFolderLike {
    uri: { fsPath: string };
    name?: string;
    index?: number;
}

export interface ActiveTextEditorLike {
    document: {
        uri: { fsPath: string };
        fileName?: string;
        getText?: () => string;
        lineAt?: (positionOrLine: unknown) => { text: string };
    };
}

export interface ExtensionLike {
    id: string;
    extensionPath: string;
    isActive: boolean;
    activate(): Promise<void>;
}

// --- Mutable state -----------------------------------------------------------

let installedExtension: ExtensionLike | undefined;

// --- Namespaces -----------------------------------------------------------------

export const workspace = {
    workspaceFolders: undefined as WorkspaceFolderLike[] | undefined,
    fs: makeFileSystem(),

    getConfiguration(_section?: string): WorkspaceConfigurationLike {
        return configuration;
    },

    createFileSystemWatcher(_glob: string): FileSystemWatcherLike {
        return makeFileSystemWatcher();
    },

    findFiles(_include: string, ..._rest: unknown[]): Promise<Uri[]> {
        return Promise.resolve([]);
    },

    registerTextDocumentContentProvider(..._args: unknown[]): DisposableLike {
        return { dispose: () => {} };
    },

    // Stubbed by the suites that open documents (map diagram #314)
    openTextDocument(_uri: Uri): Promise<unknown> {
        return Promise.reject(new Error("openTextDocument is not stubbed"));
    },
};

export const window = {
    activeTextEditor: undefined as ActiveTextEditorLike | undefined,

    createOutputChannel(name: string): OutputChannelLike {
        return makeOutputChannel(name);
    },

    showInformationMessage(..._args: unknown[]): Promise<string | undefined> {
        return Promise.resolve(undefined);
    },

    showErrorMessage(..._args: unknown[]): Promise<string | undefined> {
        return Promise.resolve(undefined);
    },

    showWarningMessage(..._args: unknown[]): Promise<string | undefined> {
        return Promise.resolve(undefined);
    },

    showInputBox(..._args: unknown[]): Promise<string | undefined> {
        return Promise.resolve(undefined);
    },

    showQuickPick(..._args: unknown[]): Promise<unknown> {
        return Promise.resolve(undefined);
    },

    showOpenDialog(..._args: unknown[]): Promise<Uri[] | undefined> {
        return Promise.resolve(undefined);
    },

    showSaveDialog(..._args: unknown[]): Promise<Uri | undefined> {
        return Promise.resolve(undefined);
    },

    // The map diagram (#314): stubbed by its suites
    visibleTextEditors: [] as unknown[],

    createWebviewPanel(..._args: unknown[]): unknown {
        throw new Error("createWebviewPanel is not stubbed");
    },

    onDidChangeActiveTextEditor(_listener: (editor: unknown) => void): DisposableLike {
        return { dispose: () => {} };
    },

    showTextDocument(..._args: unknown[]): Promise<unknown> {
        return Promise.reject(new Error("showTextDocument is not stubbed"));
    },

    async withProgress<R>(
        _options: unknown,
        task: (
            progress: { report(value: unknown): void },
            token: { isCancellationRequested: boolean },
        ) => Promise<R> | R,
    ): Promise<R> {
        return task({ report: () => {} }, { isCancellationRequested: false });
    },
};

export const languages = {
    registerCompletionItemProvider(..._args: unknown[]): DisposableLike {
        return { dispose: () => {} };
    },

    setTextDocumentLanguage(..._args: unknown[]): Promise<void> {
        return Promise.resolve();
    },

    createDiagnosticCollection(name: string): DiagnosticCollectionLike {
        return new DiagnosticCollectionLike(name);
    },
};

export const commands = {
    registerCommand(..._args: unknown[]): DisposableLike {
        return { dispose: () => {} };
    },

    executeCommand(..._args: unknown[]): Promise<unknown> {
        return Promise.resolve(undefined);
    },
};

// The agent tools (#339): suites stub registerMcpServerDefinitionProvider to read the provider back
export const lm = {
    registerMcpServerDefinitionProvider(..._args: unknown[]): DisposableLike {
        return { dispose: () => {} };
    },
};

export const env = {
    clipboard: {
        writeText(_value: string): Promise<void> {
            return Promise.resolve();
        },
    },
};

export const extensions = {
    getExtension(_extensionId: string): ExtensionLike | undefined {
        return installedExtension;
    },
};

// --- Test helpers ------------------------------------------------------------

/** Register (or clear) the extension returned by `extensions.getExtension`. */
export function setInstalledExtension(extension: Partial<ExtensionLike> | undefined): void {
    installedExtension = extension
        ? {
              id: "aphp.fhir-mapbuilder",
              extensionPath: "/ext",
              isActive: true,
              activate: () => Promise.resolve(),
              ...extension,
          }
        : undefined;
}

/** Set a `FhirMapBuilder.*` configuration value the SUT will read back, in the user settings. */
export function setConfig(section: string, value: unknown): void {
    userConfig.set(section, value);
}

/** Set a `FhirMapBuilder.*` configuration value in the workspace settings. */
export function setWorkspaceConfig(section: string, value: unknown): void {
    workspaceConfig.set(section, value);
}

/** Point the mock workspace at one or more folder paths. */
export function setWorkspaceFolders(fsPaths: string[] | undefined): void {
    workspace.workspaceFolders = fsPaths?.map((fsPath, index) => ({
        uri: { fsPath },
        name: `folder-${index}`,
        index,
    }));
}

/** Reset every mutable piece of the mock. Call in `teardown`. */
export function resetVscodeMock(): void {
    workspace.workspaceFolders = undefined;
    workspace.fs = makeFileSystem();
    window.activeTextEditor = undefined;
    window.visibleTextEditors = [];
    installedExtension = undefined;
    userConfig.clear();
    workspaceConfig.clear();
}

// Some source files use `import vscode, { … } from "vscode"` and reach for
// `vscode.window.*`; give the default export the same shape as the namespace.
export default {
    workspace,
    window,
    languages,
    commands,
    extensions,
    lm,
    env,
    McpHttpServerDefinition,
    Uri,
    FileType,
    ProgressLocation,
    ConfigurationTarget,
    ViewColumn,
    TextEditorRevealType,
    CompletionItem,
    Diagnostic,
    DiagnosticSeverity,
    Range,
};

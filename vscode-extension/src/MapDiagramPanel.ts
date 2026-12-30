/**
 * The map diagram panel (#314): the webview adapter of the session's `View`, and the `vscode` adapters of its editors
 * and save dialog. One panel per window, beside the editor, like Markdown's "Open Preview to the Side".
 */
import { randomBytes } from "crypto";
import path from "path";
import * as vscode from "vscode";
import { buildGroupDiagram, buildOverview } from "./core/MapDiagram";
import { mapDiagramHtml } from "./core/MapDiagramPaint";
import type { DiagramError, HostMessage, Scene, ScenePlace, ViewMessage } from "./core/MapDiagramScene";
import { MapDiagramSession, type FmlEditors, type MapParseSource, type View } from "./core/MapDiagramSession";
import { locate, type SourceRange, type SourceReference } from "./core/SourceLocator";

const VIEW_TYPE = "fhirMapBuilder.mapDiagram";

/** Whether the document is an FML file on disk: the only files the validation server parses. */
export function isFmlFile(document: vscode.TextDocument): boolean {
    return document.languageId === "fml" && document.uri.scheme === "file";
}

export class MapDiagramPanel implements View {
    private static current: { panel: MapDiagramPanel; session: MapDiagramSession } | undefined;

    private readonly listeners: {
        [T in Exclude<ViewMessage["type"], "ready">]?: (message: Extract<ViewMessage, { type: T }>) => void;
    } = {};
    // The last message sent: sent again when the webview (re)loads, as after it was hidden
    private last: HostMessage | undefined;

    /** Shows the map diagram of `file` beside its editor, in the panel already open if there is one. */
    static show(extensionUri: vscode.Uri, mapParse: MapParseSource, file: string): void {
        const current = MapDiagramPanel.current;
        if (current) {
            current.panel.webviewPanel.reveal(vscode.ViewColumn.Beside, true);
            current.session.open(file);
            return;
        }
        const webviewPanel = vscode.window.createWebviewPanel(
            VIEW_TYPE,
            "Map diagram",
            { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
            { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(extensionUri, "dist")] },
        );
        const panel = new MapDiagramPanel(webviewPanel, extensionUri);
        const session = new MapDiagramSession(panel, {
            mapParse,
            builders: { buildOverview, buildGroupDiagram },
            locate,
            editors: vscodeEditors,
            saveSvg,
        });
        MapDiagramPanel.current = { panel, session };
        webviewPanel.onDidDispose(() => {
            session.dispose();
            MapDiagramPanel.current = undefined;
        });
        session.open(file);
    }

    private constructor(
        private readonly webviewPanel: vscode.WebviewPanel,
        extensionUri: vscode.Uri,
    ) {
        const webview = webviewPanel.webview;
        webview.html = mapDiagramHtml({
            cspSource: webview.cspSource,
            nonce: randomBytes(16).toString("base64"),
            scriptUri: webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, "dist", "mapDiagramView.js")).toString(),
        });
        webview.onDidReceiveMessage((message: ViewMessage) => {
            if (message.type === "ready") {
                if (this.last) {
                    void webview.postMessage(this.last);
                }
                return;
            }
            const listener = this.listeners[message.type] as ((received: ViewMessage) => void) | undefined;
            listener?.(message);
        });
    }

    showScene(scene: Scene, place: ScenePlace): void {
        const title =
            place.group === undefined ? path.basename(place.file) : `${path.basename(place.file)} › ${place.group}`;
        this.post({ type: "scene", scene, place, title }, place.file);
    }

    showError(error: DiagramError, file: string): void {
        this.post({ type: "error", error, title: path.basename(file) }, file);
    }

    showParsing(file: string): void {
        this.post({ type: "parsing", title: path.basename(file) }, file);
    }

    onReveal(listener: (reference: SourceReference) => void): void {
        this.listeners.reveal = (message) => listener(message.reference);
    }

    onRevealPosition(listener: (line: number, column: number) => void): void {
        this.listeners.revealPosition = (message) => listener(message.line, message.column);
    }

    onOpenGroup(listener: (name: string | undefined) => void): void {
        this.listeners.openGroup = (message) => listener(message.name);
    }

    onExportSvg(listener: (svg: string) => void): void {
        this.listeners.exportSvg = (message) => listener(message.svg);
    }

    private post(message: HostMessage, file: string): void {
        this.last = message;
        this.webviewPanel.title = `Map diagram: ${path.basename(file)}`;
        void this.webviewPanel.webview.postMessage(message);
    }
}

const vscodeEditors: FmlEditors = {
    onDidChangeActiveFile: (listener) =>
        vscode.window.onDidChangeActiveTextEditor((editor) => {
            if (editor && isFmlFile(editor.document)) {
                listener(editor.document.uri.fsPath);
            }
        }),
    text: async (file) => (await vscode.workspace.openTextDocument(vscode.Uri.file(file))).getText(),
    reveal: (file, range) => void reveal(file, range),
};

// In the editor column that shows the file, or the first one: never in the panel's column
async function reveal(file: string, range: SourceRange): Promise<void> {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const shown = vscode.window.visibleTextEditors.find((editor) => editor.document === document);
    const selection = new vscode.Range(document.positionAt(range.start), document.positionAt(range.end));
    const editor = await vscode.window.showTextDocument(document, {
        viewColumn: shown?.viewColumn ?? vscode.ViewColumn.One,
        selection,
    });
    editor.revealRange(selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

/** Asks where to save, beside the map by default: `<map>.svg`, or `<map>-<group>.svg` for a group diagram. */
async function saveSvg(svg: string, place: ScenePlace): Promise<void> {
    const base = place.file.replace(/\.fml$/i, "");
    const target = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(place.group === undefined ? `${base}.svg` : `${base}-${place.group}.svg`),
        filters: { SVG: ["svg"] },
        saveLabel: "Export SVG",
    });
    if (target) {
        await vscode.workspace.fs.writeFile(target, Buffer.from(svg, "utf8"));
    }
}

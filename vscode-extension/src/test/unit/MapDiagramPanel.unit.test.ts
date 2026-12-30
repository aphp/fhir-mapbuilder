/**
 * Unit suite for `src/MapDiagramPanel.ts` (#314): the webview panel and editor adapters of the map diagram session,
 * against the `vscode` stub, with a fake webview and the real map diagram module.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import { MapDiagramPanel } from "../../MapDiagramPanel";
import type { HostMessage, ViewMessage } from "../../core/MapDiagramScene";
import type { ParsedListener } from "../../core/MapParse";
import type { Result, StructureMapJson } from "../../core/ServerResults";
import { standardTeardown } from "./_helpers";
import { Uri, ViewColumn, window, workspace } from "./vscode.mock";

const A = "/ws/a.fml";
const B = "/ws/b.fml";
const FML = 'map "http://example.org/a" = "A"\n\ngroup main(source src, target tgt) {\n  src -> tgt;\n}\n';

const map: StructureMapJson = {
    resourceType: "StructureMap",
    name: "A",
    group: [
        {
            name: "main",
            input: [
                { name: "src", mode: "source" },
                { name: "tgt", mode: "target" },
            ],
            rule: [],
        },
    ],
};

/** A webview panel the test reads and drives: what the panel posts, and the webview's messages. */
class FakeWebviewPanel {
    title = "";
    revealed: unknown[] = [];
    readonly posted: HostMessage[] = [];
    private receive: (message: ViewMessage) => void = () => {};
    private disposed: () => void = () => {};
    readonly webview = {
        html: "",
        cspSource: "vscode-webview:",
        asWebviewUri: (uri: Uri) => uri,
        postMessage: (message: HostMessage) => {
            this.posted.push(message);
            return Promise.resolve(true);
        },
        onDidReceiveMessage: (listener: (message: ViewMessage) => void) => {
            this.receive = listener;
        },
    };
    reveal(...args: unknown[]): void {
        this.revealed.push(args);
    }
    onDidDispose(listener: () => void): void {
        this.disposed = listener;
    }
    send(message: ViewMessage): void {
        this.receive(message);
    }
    dispose(): void {
        this.disposed();
    }
    get last(): HostMessage {
        return this.posted[this.posted.length - 1];
    }
}

class FakeMapParse {
    readonly results = new Map<string, Result<StructureMapJson>>();
    listeners: ParsedListener[] = [];
    onParsed(listener: ParsedListener) {
        this.listeners.push(listener);
        return { dispose: () => (this.listeners = this.listeners.filter((other) => other !== listener)) };
    }
    latest(file: string) {
        return this.results.get(file);
    }
    parse(): Promise<Result<StructureMapJson>> {
        return new Promise(() => {});
    }
}

/** A text document of the FML above, as the editor adapter reads it. */
function document(file: string) {
    return {
        uri: Uri.file(file),
        languageId: "fml",
        getText: () => FML,
        positionAt: (offset: number) => ({ offset }),
    };
}

// Lets the scenes reach the panel: elkjs lays them out asynchronously, slowly the first time
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function until(condition: () => boolean): Promise<void> {
    for (let tries = 0; !condition() && tries < 250; tries++) {
        await settle();
    }
}

suite("MapDiagramPanel", () => {
    let panels: FakeWebviewPanel[];
    let created: sinon.SinonStub;
    let mapParse: FakeMapParse;
    let activeEditor: (editor: unknown) => void;
    let activeEditorDisposed: boolean;
    const extensionUri = Uri.file("/ext") as never;

    setup(() => {
        panels = [];
        created = sinon.stub(window, "createWebviewPanel").callsFake(() => {
            const panel = new FakeWebviewPanel();
            panels.push(panel);
            return panel;
        });
        activeEditorDisposed = false;
        sinon.stub(window, "onDidChangeActiveTextEditor").callsFake((listener) => {
            activeEditor = listener;
            return { dispose: () => (activeEditorDisposed = true) };
        });
        mapParse = new FakeMapParse();
        mapParse.results.set(A, { ok: true, data: map });
        mapParse.results.set(B, { ok: false, message: "broken" });
    });

    teardown(() => {
        panels.forEach((panel) => panel.dispose());
        standardTeardown();
    });

    test("opens a webview beside the editor that loads the bundled script, and shows the overview", async () => {
        MapDiagramPanel.show(extensionUri, mapParse, A);
        await until(() => panels[0].posted.length > 0);

        assert.strictEqual(created.callCount, 1);
        assert.deepStrictEqual(created.firstCall.args[2], { viewColumn: ViewColumn.Beside, preserveFocus: true });
        assert.strictEqual(created.firstCall.args[3].enableScripts, true);
        assert.match(panels[0].webview.html, /<script nonce="[^"]+" src="\/ext\/dist\/mapDiagramView.js">/);
        assert.strictEqual(panels[0].title, "Map diagram: a.fml");
        const shown = panels[0].last;
        assert.strictEqual(shown.type, "scene");
        assert.deepStrictEqual(shown.type === "scene" && shown.place, { file: A });
        assert.strictEqual(shown.title, "a.fml");
    });

    test("a group diagram's title names its group", async () => {
        MapDiagramPanel.show(extensionUri, mapParse, A);
        await until(() => panels[0].posted.length > 0);
        panels[0].send({ type: "openGroup", name: "main" });
        await until(() => panels[0].posted.length > 1);

        assert.strictEqual(panels[0].last.title, "a.fml › main");
    });

    test("one panel per window: showing another file reveals it and switches", async () => {
        MapDiagramPanel.show(extensionUri, mapParse, A);
        MapDiagramPanel.show(extensionUri, mapParse, B);
        await settle();

        assert.strictEqual(created.callCount, 1);
        assert.strictEqual(panels[0].revealed.length, 1);
        assert.deepStrictEqual(panels[0].last, { type: "error", error: { message: "broken" }, title: "b.fml" });
    });

    test("a map not parsed yet shows that it is being parsed", async () => {
        MapDiagramPanel.show(extensionUri, mapParse, "/ws/c.fml");
        await settle();

        assert.deepStrictEqual(panels[0].last, { type: "parsing", title: "c.fml" });
        assert.strictEqual(panels[0].title, "Map diagram: c.fml");
    });

    test("a reloaded webview gets the last message again", async () => {
        MapDiagramPanel.show(extensionUri, mapParse, B);
        await settle();

        panels[0].send({ type: "ready" });

        assert.strictEqual(panels[0].posted.length, 2);
        assert.deepStrictEqual(panels[0].posted[1], panels[0].posted[0]);
    });

    test("follows the active editor when it shows an FML file on disk, and only then", async () => {
        MapDiagramPanel.show(extensionUri, mapParse, A);
        await until(() => panels[0].posted.length > 0);

        activeEditor(undefined);
        activeEditor({ document: { ...document(B), languageId: "json" } });
        await settle();
        assert.strictEqual(panels[0].last.title, "a.fml");

        activeEditor({ document: document(B) });
        await settle();
        assert.strictEqual(panels[0].last.title, "b.fml");
    });

    test("a click on a group reveals it in the editor column that shows the map", async () => {
        const doc = document(A);
        sinon.stub(workspace, "openTextDocument").resolves(doc);
        window.visibleTextEditors = [{ document: doc, viewColumn: ViewColumn.Two }];
        const revealRange = sinon.spy();
        const showTextDocument = sinon.stub(window, "showTextDocument").resolves({ revealRange });
        MapDiagramPanel.show(extensionUri, mapParse, A);

        panels[0].send({ type: "reveal", reference: { group: "main" } });
        await settle();

        assert.strictEqual(showTextDocument.callCount, 1);
        const [shownDocument, options] = showTextDocument.firstCall.args as [unknown, { viewColumn: number }];
        assert.strictEqual(shownDocument, doc);
        assert.strictEqual(options.viewColumn, ViewColumn.Two);
        const start = FML.indexOf("group main");
        // The stub's Range keeps its arguments as given: here the start and end positions
        const range = revealRange.firstCall.args[0] as { startLine: unknown; startCharacter: unknown };
        assert.deepStrictEqual(
            [range.startLine, range.startCharacter],
            [{ offset: start }, { offset: FML.length - 1 }],
        );
    });

    test("the position of an error reveals its token, in the first column when the map is not shown", async () => {
        sinon.stub(workspace, "openTextDocument").resolves(document(A));
        const showTextDocument = sinon.stub(window, "showTextDocument").resolves({ revealRange: () => {} });
        MapDiagramPanel.show(extensionUri, mapParse, A);

        panels[0].send({ type: "revealPosition", line: 3, column: 11 });
        await settle();

        const options = showTextDocument.firstCall.args[1] as { viewColumn: number };
        assert.strictEqual(options.viewColumn, ViewColumn.One);
    });

    test("export asks where to save, beside the map, and writes the SVG there", async () => {
        const target = Uri.file("/out/a-main.svg");
        const ask = sinon.stub(window, "showSaveDialog").resolves(target);
        const write = sinon.stub(workspace.fs, "writeFile").resolves();
        MapDiagramPanel.show(extensionUri, mapParse, A);
        await until(() => panels[0].posted.length > 0);
        panels[0].send({ type: "openGroup", name: "main" });
        await until(() => panels[0].posted.length > 1);

        panels[0].send({ type: "exportSvg", svg: "<svg/>" });
        await settle();

        const options = ask.firstCall.args[0] as { defaultUri: Uri };
        assert.strictEqual(options.defaultUri.fsPath, "/ws/a-main.svg");
        assert.strictEqual(write.firstCall.args[0], target);
        assert.strictEqual(Buffer.from(write.firstCall.args[1]).toString("utf8"), "<svg/>");
    });

    test("export writes nothing when the save is cancelled", async () => {
        sinon.stub(window, "showSaveDialog").resolves(undefined);
        const write = sinon.stub(workspace.fs, "writeFile").resolves();
        MapDiagramPanel.show(extensionUri, mapParse, A);
        await until(() => panels[0].posted.length > 0);

        panels[0].send({ type: "exportSvg", svg: "<svg/>" });
        await settle();

        assert.strictEqual(write.callCount, 0);
    });

    test("closing the panel ends its session; the next show opens a new panel", async () => {
        MapDiagramPanel.show(extensionUri, mapParse, A);
        panels[0].dispose();

        assert.strictEqual(activeEditorDisposed, true);
        assert.strictEqual(mapParse.listeners.length, 0);
        MapDiagramPanel.show(extensionUri, mapParse, A);
        assert.strictEqual(created.callCount, 2);
    });
});

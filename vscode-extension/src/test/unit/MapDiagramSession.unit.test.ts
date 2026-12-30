/**
 * Unit suite for `src/core/MapDiagramSession.ts` (#314): the session behind a recording `View`, with a fake map parse, fake
 * scene builders, a fake source locator and fake editors. No `vscode`.
 */
import * as assert from "assert";
import type { DiagramError, Scene, ScenePlace } from "../../core/MapDiagramScene";
import { FmlEditors, MapDiagramSession, SceneBuilders, View } from "../../core/MapDiagramSession";
import type { ParsedListener } from "../../core/MapParse";
import type { SourceRange, SourceReference } from "../../core/SourceLocator";
import type { Result, StructureMapJson } from "../../core/ServerResults";

type Parsed = Result<StructureMapJson>;

const A = "/ws/a.fml";
const B = "/ws/b.fml";

function map(name: string, ...groups: string[]): StructureMapJson {
    return { resourceType: "StructureMap", name, group: groups.map((group) => ({ name: group })) };
}

function parsed(structureMap: StructureMapJson): Parsed {
    return { ok: true, data: structureMap };
}

/** A scene that says what it was built from: `overview of <map>` or `<group> of <map>`. */
function scene(title: string): Scene {
    return { width: 1, height: 1, boxes: [], edges: [{ id: title, from: "", to: "", points: [], style: "solid" }] };
}

function titleOf(shown: Scene): string {
    return shown.edges[0].id;
}

/** Builds tagged scenes, at once or when the test releases them. */
class FakeBuilders implements SceneBuilders {
    held = false;
    private readonly pending: (() => void)[] = [];

    buildOverview = (structureMap: StructureMapJson) => this.answer(`overview of ${structureMap.name}`);
    buildGroupDiagram = (structureMap: StructureMapJson, group: string): Promise<Scene | undefined> => {
        const groups = (structureMap.group as { name: string }[]).map((candidate) => candidate.name);
        if (!groups.includes(group)) {
            return Promise.resolve(undefined);
        }
        return this.answer(`${group} of ${structureMap.name}`);
    };

    release(): void {
        this.pending.splice(0).forEach((resolve) => resolve());
    }

    private answer(title: string): Promise<Scene> {
        if (!this.held) {
            return Promise.resolve(scene(title));
        }
        return new Promise((resolve) => this.pending.push(() => resolve(scene(title))));
    }
}

/** The map parse: results set beforehand, parses recorded, publications fired by the test. */
class FakeMapParse {
    readonly results = new Map<string, Parsed>();
    readonly parses: string[] = [];
    private readonly listeners: ParsedListener[] = [];

    onParsed(listener: ParsedListener) {
        this.listeners.push(listener);
        return { dispose: () => this.listeners.splice(this.listeners.indexOf(listener), 1) };
    }
    latest(file: string): Parsed | undefined {
        return this.results.get(file);
    }
    parse(file: string): Promise<Parsed> {
        this.parses.push(file);
        return new Promise(() => {}); // the answer comes through publish()
    }
    publish(file: string, result: Parsed): void {
        this.results.set(file, result);
        [...this.listeners].forEach((listener) => listener(file, result));
    }
    get subscribers(): number {
        return this.listeners.length;
    }
}

class FakeEditors implements FmlEditors {
    readonly texts = new Map<string, string>();
    readonly revealed: { file: string; range: SourceRange }[] = [];
    private readonly listeners: ((file: string) => void)[] = [];

    onDidChangeActiveFile(listener: (file: string) => void) {
        this.listeners.push(listener);
        return { dispose: () => this.listeners.splice(this.listeners.indexOf(listener), 1) };
    }
    activate(file: string): void {
        [...this.listeners].forEach((listener) => listener(file));
    }
    async text(file: string): Promise<string> {
        return this.texts.get(file) ?? "";
    }
    reveal(file: string, range: SourceRange): void {
        this.revealed.push({ file, range });
    }
    get subscribers(): number {
        return this.listeners.length;
    }
}

/** Records what the session shows; the test plays the webview's clicks. */
class RecordingView implements View {
    readonly shown: (
        { scene: string; place: ScenePlace } | { error: DiagramError; file: string } | { parsing: string }
    )[] = [];
    reveal!: (reference: SourceReference) => void;
    revealPosition!: (line: number, column: number) => void;
    openGroup!: (name: string | undefined) => void;
    exportSvg!: (svg: string) => void;

    showScene(shownScene: Scene, place: ScenePlace): void {
        this.shown.push({ scene: titleOf(shownScene), place });
    }
    showError(error: DiagramError, file: string): void {
        this.shown.push({ error, file });
    }
    showParsing(file: string): void {
        this.shown.push({ parsing: file });
    }
    onReveal(listener: (reference: SourceReference) => void): void {
        this.reveal = listener;
    }
    onRevealPosition(listener: (line: number, column: number) => void): void {
        this.revealPosition = listener;
    }
    onOpenGroup(listener: (name: string | undefined) => void): void {
        this.openGroup = listener;
    }
    onExportSvg(listener: (svg: string) => void): void {
        this.exportSvg = listener;
    }
    get last() {
        return this.shown[this.shown.length - 1];
    }
}

// Lets the scenes built so far reach the view
const settle = () => new Promise((resolve) => setImmediate(resolve));

suite("MapDiagramSession", () => {
    let mapParse: FakeMapParse;
    let builders: FakeBuilders;
    let editors: FakeEditors;
    let view: RecordingView;
    let located: { text: string; reference: SourceReference }[];
    let location: SourceRange | undefined;
    let saved: { svg: string; place: ScenePlace }[];
    let session: MapDiagramSession;

    setup(() => {
        mapParse = new FakeMapParse();
        builders = new FakeBuilders();
        editors = new FakeEditors();
        view = new RecordingView();
        located = [];
        location = { start: 3, end: 7 };
        saved = [];
        session = new MapDiagramSession(view, {
            mapParse,
            builders,
            locate: (text, reference) => {
                located.push({ text, reference });
                return location;
            },
            editors,
            saveSvg: async (svg, place) => {
                saved.push({ svg, place });
            },
        });
    });

    test("opening on a parsed file shows the overview of its latest parse, without parsing it again", async () => {
        mapParse.results.set(A, parsed(map("a", "main")));

        session.open(A);
        await settle();

        assert.deepStrictEqual(view.shown, [{ scene: "overview of a", place: { file: A } }]);
        assert.deepStrictEqual(mapParse.parses, []);
    });

    test("opening on an unparsed file asks the map parse for a parse, then shows what it publishes", async () => {
        session.open(A);
        await settle();
        assert.deepStrictEqual(mapParse.parses, [A]);
        assert.deepStrictEqual(view.shown, [{ parsing: A }]);

        mapParse.publish(A, parsed(map("a", "main")));
        await settle();

        assert.deepStrictEqual(view.shown, [{ parsing: A }, { scene: "overview of a", place: { file: A } }]);
    });

    test("switching to a file not parsed yet drops the scene still being built for the previous one", async () => {
        mapParse.results.set(A, parsed(map("a", "main", "sub")));
        session.open(A);
        await settle();
        builders.held = true;
        mapParse.publish(A, parsed(map("a2", "main", "sub")));

        editors.activate(B);
        builders.release();
        await settle();

        assert.deepStrictEqual(view.shown.slice(1), [{ parsing: B }]);
        view.exportSvg("<svg/>");
        view.openGroup("sub");
        await settle();
        assert.deepStrictEqual(saved, []);
        assert.deepStrictEqual(view.shown.slice(1), [{ parsing: B }]);
    });

    test("follows the active FML file", async () => {
        mapParse.results.set(A, parsed(map("a", "main")));
        mapParse.results.set(B, parsed(map("b", "main")));
        session.open(A);
        await settle();

        editors.activate(B);
        await settle();

        assert.deepStrictEqual(view.last, { scene: "overview of b", place: { file: B } });
    });

    test("ignores the results of other files", async () => {
        mapParse.results.set(A, parsed(map("a", "main")));
        session.open(A);
        await settle();

        mapParse.publish(B, parsed(map("b", "main")));
        await settle();

        assert.deepStrictEqual(view.shown, [{ scene: "overview of a", place: { file: A } }]);
    });

    test("a scene built for a file the session has left is never shown", async () => {
        mapParse.results.set(A, parsed(map("a", "main")));
        mapParse.results.set(B, parsed(map("b", "main")));
        builders.held = true;
        session.open(A);
        editors.activate(B);
        builders.release();
        await settle();

        assert.deepStrictEqual(view.shown, [{ scene: "overview of b", place: { file: B } }]);
    });

    test("an older parse whose scene is built last is never shown over a newer one", async () => {
        session.open(A);
        builders.held = true;
        mapParse.publish(A, parsed(map("old", "main")));
        builders.held = false;
        mapParse.publish(A, parsed(map("new", "main")));
        await settle();
        builders.release();
        await settle();

        assert.deepStrictEqual(view.shown, [{ parsing: A }, { scene: "overview of new", place: { file: A } }]);
    });

    test("a syntax error replaces the diagram with the parser's message, line and column", async () => {
        mapParse.results.set(A, parsed(map("a", "main")));
        session.open(A);
        await settle();

        mapParse.publish(A, {
            ok: false,
            message: "Invalid FML at line 3, column 12: Found 'x'",
            problem: { type: "fml-syntax", detail: "Found 'x'", line: 3, column: 12 },
        });
        await settle();

        assert.deepStrictEqual(view.last, { error: { message: "Found 'x'", line: 3, column: 12 }, file: A });
    });

    test("a failure without a position, as an unreachable server, is shown with its message", async () => {
        mapParse.publish(A, { ok: false, message: "The validation server could not start" });
        session.open(A);
        await settle();

        assert.deepStrictEqual(view.shown, [{ error: { message: "The validation server could not start" }, file: A }]);
    });

    test("an error no older scene can overwrite: a scene still being built is dropped", async () => {
        session.open(A);
        builders.held = true;
        mapParse.publish(A, parsed(map("a", "main")));
        mapParse.publish(A, { ok: false, message: "broken" });
        builders.release();
        await settle();

        assert.deepStrictEqual(view.shown, [{ parsing: A }, { error: { message: "broken" }, file: A }]);
    });

    test("opening a group shows its group diagram, and no name goes back to the overview", async () => {
        mapParse.results.set(A, parsed(map("a", "main", "sub")));
        session.open(A);
        await settle();

        view.openGroup("sub");
        await settle();
        assert.deepStrictEqual(view.last, { scene: "sub of a", place: { file: A, group: "sub" } });

        view.openGroup(undefined);
        await settle();
        assert.deepStrictEqual(view.last, { scene: "overview of a", place: { file: A } });
    });

    test("an open group diagram survives a re-parse of its map", async () => {
        mapParse.results.set(A, parsed(map("a", "main", "sub")));
        session.open(A);
        view.openGroup("sub");
        await settle();

        mapParse.publish(A, parsed(map("a2", "main", "sub")));
        await settle();

        assert.deepStrictEqual(view.last, { scene: "sub of a2", place: { file: A, group: "sub" } });
    });

    test("falls back to the overview when the open group disappears from the map", async () => {
        mapParse.results.set(A, parsed(map("a", "main", "sub")));
        session.open(A);
        view.openGroup("sub");
        await settle();

        mapParse.publish(A, parsed(map("a2", "main")));
        await settle();

        assert.deepStrictEqual(view.last, { scene: "overview of a2", place: { file: A } });
    });

    test("an open group diagram survives an error, and comes back once the map parses again", async () => {
        mapParse.results.set(A, parsed(map("a", "main", "sub")));
        session.open(A);
        view.openGroup("sub");
        await settle();

        mapParse.publish(A, { ok: false, message: "broken" });
        mapParse.publish(A, parsed(map("a2", "main", "sub")));
        await settle();

        assert.deepStrictEqual(view.last, { scene: "sub of a2", place: { file: A, group: "sub" } });
    });

    test("another file opens on its overview", async () => {
        mapParse.results.set(A, parsed(map("a", "main", "sub")));
        mapParse.results.set(B, parsed(map("b", "main", "sub")));
        session.open(A);
        view.openGroup("sub");
        await settle();

        editors.activate(B);
        await settle();

        assert.deepStrictEqual(view.last, { scene: "overview of b", place: { file: B } });
    });

    test("opening a group while the map does not parse does nothing", async () => {
        mapParse.results.set(A, { ok: false, message: "broken" });
        session.open(A);
        view.openGroup("sub");
        await settle();

        assert.deepStrictEqual(view.shown, [{ error: { message: "broken" }, file: A }]);
    });

    test("a scene that cannot be built is shown as an error", async () => {
        mapParse.results.set(A, parsed(map("a", "main")));
        builders.buildOverview = () => Promise.reject(new Error("layout failed"));
        session.open(A);
        await settle();

        assert.deepStrictEqual(view.shown, [{ error: { message: "layout failed" }, file: A }]);
    });

    test("a group diagram that cannot be built is shown as an error, not replaced by the overview", async () => {
        mapParse.results.set(A, parsed(map("a", "main", "sub")));
        builders.buildGroupDiagram = () => Promise.reject(new Error("layout failed"));
        session.open(A);
        await settle();

        view.openGroup("sub");
        await settle();

        assert.deepStrictEqual(view.last, { error: { message: "layout failed" }, file: A });
    });

    test("reveal asks the source locator for the range in the editor's text, and reveals it", async () => {
        editors.texts.set(A, "map text");
        session.open(A);

        view.reveal({ group: "main", rule: "r1" });
        await settle();

        assert.deepStrictEqual(located, [{ text: "map text", reference: { group: "main", rule: "r1" } }]);
        assert.deepStrictEqual(editors.revealed, [{ file: A, range: { start: 3, end: 7 } }]);
    });

    test("reveal does nothing when the source locator does not find the node", async () => {
        location = undefined;
        session.open(A);

        view.reveal({ group: "gone" });
        await settle();

        assert.deepStrictEqual(editors.revealed, []);
    });

    test("the position of an error reveals the token that ends at its column", async () => {
        editors.texts.set(A, "map x\r\ngroup main(source src) {\n");
        session.open(A);

        view.revealPosition(2, 11);
        await settle();

        // Line 2 starts at offset 7; the token `main` ends at column 11
        assert.deepStrictEqual(editors.revealed, [{ file: A, range: { start: 13, end: 17 } }]);
    });

    test("export saves the SVG for the diagram shown", async () => {
        mapParse.results.set(A, parsed(map("a", "main", "sub")));
        session.open(A);
        view.openGroup("sub");
        await settle();

        view.exportSvg("<svg/>");
        await settle();

        assert.deepStrictEqual(saved, [{ svg: "<svg/>", place: { file: A, group: "sub" } }]);
    });

    test("export does nothing while no diagram is shown", async () => {
        mapParse.results.set(A, { ok: false, message: "broken" });
        session.open(A);

        view.exportSvg("<svg/>");
        await settle();

        assert.deepStrictEqual(saved, []);
    });

    test("the active editor coming back to the file shown does not build its diagram again", async () => {
        mapParse.results.set(A, parsed(map("a", "main")));
        session.open(A);
        await settle();

        editors.activate(A);
        await settle();

        assert.strictEqual(view.shown.length, 1);
    });

    test("once disposed, the session follows nothing", async () => {
        mapParse.results.set(A, parsed(map("a", "main")));
        session.open(A);
        await settle();

        session.dispose();

        assert.strictEqual(mapParse.subscribers, 0);
        assert.strictEqual(editors.subscribers, 0);
    });
});

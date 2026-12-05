/**
 * The map diagram session (#314, ADR 0010): decides what the map diagram view shows. It follows the active FML file,
 * turns each published parse of that file into a scene or an error, and answers the view's clicks. Pure, no `vscode`:
 * the view, the editors and the save dialog are narrow interfaces, adapted in `MapDiagramPanel`.
 */
import type { Scene } from "./MapDiagram";
import type { ParsedListener } from "./MapParse";
import { tokenRangeEndingAt, type SourceRange, type SourceReference } from "./SourceLocator";
import type { Result, ServerProblem, StructureMapJson } from "./ValidationServer";

/** Which part of the map diagram of which file a scene is: the group overview, or the group diagram of `group`. */
export interface ScenePlace {
    file: string;
    group?: string;
}

/** Why there is no diagram: the parser's message and, for a syntax error, its 1-based line and column. */
export interface DiagramError {
    message: string;
    line?: number;
    column?: number;
}

/** The seam between the session and what paints it: the webview panel, or a recording fake. */
export interface View {
    showScene(scene: Scene, place: ScenePlace): void;
    showError(error: DiagramError, file: string): void;
    /** The map of `file` is being parsed: no diagram of it yet. */
    showParsing(file: string): void;
    /** A click on a group or rule box. */
    onReveal(listener: (reference: SourceReference) => void): void;
    /** A click on the position of an error. */
    onRevealPosition(listener: (line: number, column: number) => void): void;
    /** A click on a group of the overview or a group call box; no name goes back to the overview. */
    onOpenGroup(listener: (name: string | undefined) => void): void;
    onExportSvg(listener: (svg: string) => void): void;
}

interface Disposable {
    dispose(): void;
}

/** The map parse (#312), as the session uses it. */
export interface MapParseSource {
    onParsed(listener: ParsedListener): Disposable;
    latest(file: string): Result<StructureMapJson> | undefined;
    parse(file: string): Promise<Result<StructureMapJson>>;
}

/** The map diagram module (#313). */
export interface SceneBuilders {
    buildOverview(structureMap: StructureMapJson): Promise<Scene>;
    /** Undefined when the map has no group of this name; rejects when the diagram cannot be built. */
    buildGroupDiagram(structureMap: StructureMapJson, group: string): Promise<Scene | undefined>;
}

/** The FML editors of the window, by file path. */
export interface FmlEditors {
    /** Called when an FML file becomes the active editor; other editors, and the view itself, are not reported. */
    onDidChangeActiveFile(listener: (file: string) => void): Disposable;
    /** The text of the file as the editor holds it, saved or not. */
    text(file: string): Promise<string>;
    /** Shows the file beside the view, with the range selected and in sight. */
    reveal(file: string, range: SourceRange): void;
}

export interface SessionDependencies {
    mapParse: MapParseSource;
    builders: SceneBuilders;
    /** The source locator (#316). */
    locate(fmlText: string, reference: SourceReference): SourceRange | undefined;
    editors: FmlEditors;
    /** Asks where to save the SVG of the diagram shown, then saves it. */
    saveSvg(svg: string, place: ScenePlace): Promise<void>;
}

export class MapDiagramSession {
    private file: string | undefined;
    // The group whose diagram is open, kept across re-parses and errors of the same file
    private group: string | undefined;
    // The latest map of the file that parsed, undefined while it does not parse
    private structureMap: StructureMapJson | undefined;
    // The diagram the view shows, undefined while it shows an error or nothing yet
    private shown: ScenePlace | undefined;
    // The number of the latest render: only its scene or error reaches the view
    private renders = 0;
    private readonly subscriptions: Disposable[];

    constructor(
        private readonly view: View,
        private readonly deps: SessionDependencies,
    ) {
        this.subscriptions = [
            deps.mapParse.onParsed((file, result) => {
                if (file === this.file) {
                    void this.show(file, result);
                }
            }),
            // The view taking the focus is not reported: the session stays on its file
            deps.editors.onDidChangeActiveFile((file) => {
                if (file !== this.file) {
                    this.open(file);
                }
            }),
        ];
        view.onOpenGroup((name) => {
            if (this.file !== undefined && this.structureMap !== undefined) {
                this.group = name;
                void this.render(this.file, this.structureMap);
            }
        });
        view.onReveal((reference) => void this.reveal((text) => deps.locate(text, reference)));
        view.onRevealPosition((line, column) => void this.reveal((text) => tokenEndingAt(text, line, column)));
        view.onExportSvg((svg) => {
            if (this.shown !== undefined) {
                void deps.saveSvg(svg, this.shown);
            }
        });
    }

    /** Stops following the parses and the active editor: the view is gone. */
    dispose(): void {
        this.subscriptions.forEach((subscription) => subscription.dispose());
    }

    // Reveals the range found in the text the editor holds now, which may differ from the parsed one
    private async reveal(find: (text: string) => SourceRange | undefined): Promise<void> {
        const file = this.file;
        if (file === undefined) {
            return;
        }
        const range = find(await this.deps.editors.text(file));
        if (range) {
            this.deps.editors.reveal(file, range);
        }
    }

    /**
     * Shows the diagram of `file`, from its group overview: its latest parse, or else asks for a parse (which starts
     * the validation server if needed), shows that the map is being parsed, and shows the diagram when the map parse
     * publishes it. Nothing of another file stays on screen: a scene still being built for it is dropped.
     */
    open(file: string): void {
        if (file !== this.file) {
            this.file = file;
            this.group = undefined;
        }
        // Every render under way is for a file left or a parse older than the one shown next
        this.renders++;
        this.shown = undefined;
        const latest = this.deps.mapParse.latest(file);
        if (latest) {
            this.show(file, latest);
        } else {
            this.structureMap = undefined;
            this.view.showParsing(file);
            void this.deps.mapParse.parse(file);
        }
    }

    private show(file: string, result: Result<StructureMapJson>): void {
        if (result.ok) {
            this.structureMap = result.data;
            void this.render(file, result.data);
        } else {
            // No stale diagram: the error replaces it, and a click can no longer open a group of the old map
            this.structureMap = undefined;
            this.renders++;
            this.shown = undefined;
            this.view.showError(errorOf(result), file);
        }
    }

    /**
     * Shows the open group's diagram, or the overview when no group is open or the map no longer has it. A scene
     * whose build ends after a newer render started is dropped.
     */
    private async render(file: string, structureMap: StructureMapJson): Promise<void> {
        const render = ++this.renders;
        const group = this.group;
        let shown: { scene: Scene; place: ScenePlace } | { error: DiagramError };
        try {
            shown = await this.build(file, structureMap, group);
        } catch (error) {
            shown = { error: { message: error instanceof Error ? error.message : String(error) } };
        }
        if (render !== this.renders) {
            return;
        }
        if ("error" in shown) {
            this.shown = undefined;
            this.view.showError(shown.error, file);
        } else {
            this.group = shown.place.group;
            this.shown = shown.place;
            this.view.showScene(shown.scene, shown.place);
        }
    }

    private async build(
        file: string,
        structureMap: StructureMapJson,
        group: string | undefined,
    ): Promise<{ scene: Scene; place: ScenePlace }> {
        if (group !== undefined) {
            const scene = await this.deps.builders.buildGroupDiagram(structureMap, group);
            // Undefined when the group is gone from the map: back to the overview
            if (scene !== undefined) {
                return { scene, place: { file, group } };
            }
        }
        return { scene: await this.deps.builders.buildOverview(structureMap), place: { file } };
    }
}

// The token of a syntax error: the parser's column marks where it ends, as for the diagnostics
function tokenEndingAt(text: string, line: number, column: number): SourceRange | undefined {
    const lines = text.split("\n");
    if (line < 1 || line > lines.length) {
        return undefined;
    }
    const lineStart = lines.slice(0, line - 1).reduce((offset, previous) => offset + previous.length + 1, 0);
    const { start, end } = tokenRangeEndingAt(lines[line - 1].replace(/\r$/, ""), column);
    return { start: lineStart + start, end: lineStart + end };
}

// The parser's own message and position when the server reports a syntax error (ADR 0008), else the failure's message
function errorOf(failure: { message: string; problem?: ServerProblem }): DiagramError {
    const problem = failure.problem;
    if (problem?.type !== "fml-syntax") {
        return { message: failure.message };
    }
    const error: DiagramError = { message: problem.detail };
    if (problem.line !== undefined && problem.column !== undefined) {
        error.line = problem.line;
        error.column = problem.column;
    }
    return error;
}

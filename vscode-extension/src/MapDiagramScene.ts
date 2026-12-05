/**
 * What the map diagram modules share (#313, #314, ADR 0010): the laid-out scene, the text metrics its boxes are sized
 * with, and the messages the panel and the webview exchange. Types and constants only: no elkjs, no DOM and no
 * `vscode`, so the webview script can import it.
 */
import type { SourceReference } from "./SourceLocator";

// ---- The scene ----------------------------------------------------------------------------------------------------

/**
 * `group`: a group of the overview. `source`, `target`: an input of the group diagram's group. `variable`: a variable a
 * rule introduces (`as n`). `rule`: a rule, labelled by its transforms. `call`: a group a rule calls (`then g(…)`).
 */
export const BOX_KINDS = ["group", "source", "target", "variable", "rule", "call"] as const;

export type BoxKind = (typeof BOX_KINDS)[number];

/** Where an edge leaves (east) or reaches (west) a box. Coordinates are absolute, on the box's border. */
export interface Port {
    id: string;
    label: string;
    side: "west" | "east";
    x: number;
    y: number;
}

export interface Box {
    id: string;
    kind: BoxKind;
    label: string;
    lines: string[];
    x: number;
    y: number;
    width: number;
    height: number;
    ports: Port[];
    /** Drawn faded: a group defined in an imported map. */
    greyed: boolean;
    /** What a click on the box leads to in the FML text (#316); absent when the box is not clickable. */
    reference?: SourceReference;
}

export type EdgeStyle = "solid" | "dashed" | "greyed";

export interface Edge {
    id: string;
    /** Port ids. */
    from: string;
    to: string;
    /** The route, from the `from` port to the `to` port, with orthogonal segments. */
    points: { x: number; y: number }[];
    style: EdgeStyle;
}

export interface Scene {
    width: number;
    height: number;
    boxes: Box[];
    edges: Edge[];
}

/**
 * Text metrics the scene's boxes are sized with (MapDiagram) and painted with (MapDiagramPaint, beside the font), in
 * pixels.
 */
export const TEXT = { charWidth: 7.5, lineHeight: 18, padding: 8 };

// ---- What the view shows ------------------------------------------------------------------------------------------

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

/** From the panel to the webview. */
export type HostMessage =
    | { type: "scene"; scene: Scene; place: ScenePlace; title: string }
    | { type: "error"; error: DiagramError; title: string }
    | { type: "parsing"; title: string };

/** From the webview to the panel; `ready` once its script listens, after each (re)load. */
export type ViewMessage =
    | { type: "ready" }
    | { type: "reveal"; reference: SourceReference }
    | { type: "revealPosition"; line: number; column: number }
    | { type: "openGroup"; name?: string }
    | { type: "exportSvg"; svg: string };

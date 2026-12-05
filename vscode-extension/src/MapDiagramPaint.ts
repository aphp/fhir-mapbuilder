/**
 * What the map diagram webview paints (#314): the SVG of a scene and the page around it. Pure strings, no DOM and no
 * `vscode`, so both the extension host and the webview script use it. There is no layout here: every coordinate comes
 * from the scene (`MapDiagram`). The webview script imports this module, never MapDiagram, which would bundle elkjs.
 */
import { BOX_KINDS, TEXT, type Box, type Scene } from "./MapDiagramScene";

/**
 * The value of a theme variable: `var(…)` in the webview, so the diagram follows the theme as it changes; the value it
 * has now in an exported SVG, which leaves VS Code.
 */
export type ThemeValue = (variable: string, fallback: string) => string;

export const cssVariable: ThemeValue = (variable, fallback) => `var(${variable}, ${fallback})`;

/** The theme variables the diagram is painted with, and their values outside VS Code (the Light Modern theme). */
export const THEME = {
    background: ["--vscode-editor-background", "#ffffff"],
    foreground: ["--vscode-editor-foreground", "#3b3b3b"],
    muted: ["--vscode-descriptionForeground", "#3b3b3b"],
    fill: ["--vscode-editorWidget-background", "#f8f8f8"],
    focus: ["--vscode-focusBorder", "#005fb8"],
    edge: ["--vscode-editorLineNumber-foreground", "#6e7681"],
    disabled: ["--vscode-disabledForeground", "#8b949e"],
    group: ["--vscode-charts-blue", "#1a85ff"],
    source: ["--vscode-charts-blue", "#1a85ff"],
    target: ["--vscode-charts-green", "#388a34"],
    variable: ["--vscode-charts-purple", "#652d90"],
    rule: ["--vscode-charts-orange", "#d18616"],
    call: ["--vscode-charts-yellow", "#bf8803"],
    // Monospace, as the sizes of the scene are computed for (TEXT, MapDiagramScene)
    font: ["--vscode-editor-font-family", "Consolas, 'Courier New', monospace"],
} as const;

/** 12px: a monospace glyph is at most 0.6em, 7.2px, within the 7.5px per character the boxes are sized for. */
const FONT_SIZE = 12;

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escape(text: string): string {
    return text.replace(/[&<>"']/g, (char) => ENTITIES[char]);
}

/**
 * A coordinate or size of the scene. The webview gets the scene in a message, where nothing holds it to its type: a
 * value that is not a finite number is painted as 0, never as text.
 */
function num(value: number): number {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
}

function style(theme: ThemeValue): string {
    const value = (key: keyof typeof THEME) => theme(THEME[key][0], THEME[key][1]);
    const kinds = BOX_KINDS.map((kind) => `.${kind} rect{stroke:${value(kind)}}`).join("");
    return (
        `svg{background:${value("background")}}` +
        `text{font-family:${value("font")};font-size:${FONT_SIZE}px;fill:${value("muted")};dominant-baseline:central}` +
        `text.label{fill:${value("foreground")};font-weight:bold}` +
        `rect{fill:${value("fill")};stroke-width:1.5}` +
        kinds +
        `.greyed rect{stroke:${value("disabled")};stroke-dasharray:4 3}` +
        `.greyed text{fill:${value("disabled")}}` +
        `.clickable{cursor:pointer}` +
        `.clickable:hover rect{stroke:${value("focus")};stroke-width:2.5}` +
        `.port{fill:${value("edge")}}` +
        `.edge{fill:none;stroke:${value("edge")};stroke-width:1.2}` +
        `.edge.dashed{stroke-dasharray:6 4}` +
        `.edge.greyed{stroke:${value("disabled")}}` +
        `#arrow path{fill:${value("edge")}}` +
        `#arrow-greyed path{fill:${value("disabled")}}`
    );
}

function marker(id: string): string {
    return (
        `<marker id="${id}" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" ` +
        `markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0L8,4L0,8z"/></marker>`
    );
}

/**
 * What a click on a box does: a group of the overview opens its group diagram and reveals the group, a group call box
 * opens the group it calls, any other box reveals its group or rule. A box without reference (greyed, imported) does
 * nothing.
 */
function actions(box: Box): string {
    if (!box.reference || box.greyed) {
        return "";
    }
    const open = box.kind === "group" || box.kind === "call" ? ` data-open="${escape(box.reference.group)}"` : "";
    const reveal = box.kind === "call" ? "" : ` data-reveal="${escape(JSON.stringify(box.reference))}"`;
    return open + reveal;
}

function paintBox(box: Box, joined: Set<string>): string {
    const classes = [
        "box",
        escape(box.kind),
        ...(box.greyed ? ["greyed"] : []),
        ...(actions(box) ? ["clickable"] : []),
    ];
    const textX = num(box.x) + TEXT.padding;
    const lineY = (line: number) => num(box.y) + TEXT.padding / 2 + (line + 0.5) * TEXT.lineHeight;
    const texts = [box.label, ...box.lines].map(
        (text, line) =>
            `<text${line === 0 ? ` class="label"` : ""} x="${textX}" y="${lineY(line)}">${escape(text)}</text>`,
    );
    const ports = box.ports
        .filter((port) => joined.has(port.id))
        .map((port) => `<circle class="port" cx="${num(port.x)}" cy="${num(port.y)}" r="2.5"/>`);
    return (
        `<g class="${classes.join(" ")}"${actions(box)}>` +
        `<rect x="${num(box.x)}" y="${num(box.y)}" width="${num(box.width)}" height="${num(box.height)}" rx="3"/>` +
        texts.join("") +
        ports.join("") +
        `</g>`
    );
}

/** The SVG of a scene, self-contained: its style uses the theme values given. */
export function paintScene(scene: Scene, theme: ThemeValue): string {
    // A dot only where an edge leaves or arrives
    const [width, height] = [num(scene.width), num(scene.height)];
    const joined = new Set(scene.edges.flatMap((edge) => [edge.from, edge.to]));
    const edges = scene.edges.map((edge) => {
        const points = edge.points.map(({ x, y }) => `${num(x)},${num(y)}`).join(" ");
        const arrow = edge.style === "greyed" ? "arrow-greyed" : "arrow";
        return `<polyline class="edge ${escape(edge.style)}" points="${points}" marker-end="url(#${arrow})"/>`;
    });
    return (
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
        `viewBox="0 0 ${width} ${height}">` +
        `<style>${style(theme)}</style>` +
        `<defs>${marker("arrow")}${marker("arrow-greyed")}</defs>` +
        `<g class="edges">${edges.join("")}</g>` +
        `<g class="boxes">${scene.boxes.map((box) => paintBox(box, joined)).join("")}</g>` +
        `</svg>`
    );
}

/** The webview page: a toolbar, the canvas the script paints in, and the error. The script does the rest. */
export function mapDiagramHtml(page: { cspSource: string; nonce: string; scriptUri: string }): string {
    const csp = [
        "default-src 'none'",
        `style-src ${page.cspSource} 'unsafe-inline'`,
        `script-src 'nonce-${page.nonce}'`,
    ].join("; ");
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Map diagram</title>
<style>
html, body { height: 100%; margin: 0; padding: 0; overflow: hidden; }
body { display: flex; flex-direction: column; background: var(--vscode-editor-background); color: var(--vscode-foreground);
    font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
#toolbar { display: flex; align-items: center; gap: 8px; padding: 6px 10px;
    border-bottom: 1px solid var(--vscode-panel-border, transparent); }
#title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground);
    border: none; padding: 3px 10px; border-radius: 2px; cursor: pointer; font: inherit; }
button:hover { background: var(--vscode-button-secondaryHoverBackground); }
button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
[hidden] { display: none !important; }
#canvas { flex: 1; overflow: hidden; position: relative; cursor: grab; }
#canvas.panning { cursor: grabbing; }
#scene { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
#message { margin: 16px; padding: 10px 12px; white-space: pre-wrap; }
#message.error { border-left: 3px solid var(--vscode-editorError-foreground);
    background: var(--vscode-inputValidation-errorBackground, transparent); }
a { color: var(--vscode-textLink-foreground); }
a:hover { color: var(--vscode-textLink-activeForeground); }
</style>
</head>
<body>
<div id="toolbar">
<button id="overview" hidden title="Back to the group overview">&#8592; Overview</button>
<span id="title"></span>
<button id="fit" hidden title="Fit the diagram to the view">Fit</button>
<button id="export" hidden title="Save the diagram as an SVG file">Export SVG</button>
</div>
<div id="canvas" hidden><div id="scene"></div></div>
<div id="message"><span id="text">Parsing the map&#8230;</span><br><a id="position" href="#" hidden></a></div>
<script nonce="${page.nonce}" src="${page.scriptUri}"></script>
</body>
</html>`;
}

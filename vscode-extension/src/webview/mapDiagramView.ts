/**
 * The map diagram webview script (#314): paints what the panel sends and reports the clicks. Bundled by esbuild for
 * the browser; it holds no layout logic and no StructureMap knowledge, only pan and zoom.
 */
import { cssVariable, paintScene, type ThemeValue } from "../core/MapDiagramPaint";
import type { HostMessage, Scene, ViewMessage } from "../core/MapDiagramScene";

declare function acquireVsCodeApi(): { postMessage(message: ViewMessage): void };

const vscode = acquireVsCodeApi();
const post = (message: ViewMessage) => vscode.postMessage(message);

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = element<HTMLDivElement>("canvas");
const sceneHolder = element<HTMLDivElement>("scene");
const title = element<HTMLSpanElement>("title");
const overview = element<HTMLButtonElement>("overview");
const message = element<HTMLDivElement>("message");
const text = element<HTMLSpanElement>("text");
const position = element<HTMLAnchorElement>("position");
// Shown only with a diagram
const diagramButtons = [element<HTMLButtonElement>("fit"), element<HTMLButtonElement>("export")];

const MIN_ZOOM = 0.1;
// A new diagram opens fitted, but never smaller than this, where its text stays readable: pan to see the rest
const READABLE_ZOOM = 0.75;
const MAX_ZOOM = 4;
// A press that moves less than this is a click, not a pan
const CLICK_SLOP = 4;

let scene: Scene | undefined;
// What is shown, to keep the zoom when the same diagram is painted again after a save
let shownPlace = "";
let view = { x: 0, y: 0, zoom: 1 };
let errorAt: { line: number; column: number } | undefined;

function applyView(): void {
    sceneHolder.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
}

function fit(minimum = MIN_ZOOM): void {
    if (!scene) {
        return;
    }
    const zoom = Math.min(1, canvas.clientWidth / scene.width, canvas.clientHeight / scene.height);
    view = { zoom: Math.max(zoom, minimum), x: 0, y: 0 };
    applyView();
}

function showMessage(textContent: string, isError: boolean): void {
    canvas.hidden = true;
    diagramButtons.forEach((button) => (button.hidden = true));
    message.hidden = false;
    message.classList.toggle("error", isError);
    text.textContent = textContent;
}

window.addEventListener("message", (event: MessageEvent<HostMessage>) => {
    const data = event.data;
    title.textContent = data.title;
    if (data.type === "error" || data.type === "parsing") {
        scene = undefined;
        shownPlace = "";
        overview.hidden = true;
        // No diagram of the file yet, while it is being parsed: the page's first message again
        const error = data.type === "error" ? data.error : undefined;
        errorAt =
            error?.line !== undefined && error.column !== undefined
                ? { line: error.line, column: error.column }
                : undefined;
        position.hidden = errorAt === undefined;
        position.textContent = errorAt ? `Go to line ${errorAt.line}, column ${errorAt.column}` : "";
        showMessage(error ? error.message : "Parsing the map…", error !== undefined);
        return;
    }
    const shown = data.scene;
    scene = shown;
    message.hidden = true;
    canvas.hidden = false;
    diagramButtons.forEach((button) => (button.hidden = false));
    overview.hidden = data.place.group === undefined;
    sceneHolder.innerHTML = paintScene(shown, cssVariable);
    const place = JSON.stringify(data.place);
    if (place !== shownPlace) {
        shownPlace = place;
        fit(READABLE_ZOOM);
    }
});

position.addEventListener("click", (event) => {
    event.preventDefault();
    if (errorAt) {
        post({ type: "revealPosition", ...errorAt });
    }
});
overview.addEventListener("click", () => post({ type: "openGroup" }));
element("fit").addEventListener("click", () => fit());
element("export").addEventListener("click", () => {
    if (scene) {
        // The theme's values now: the file leaves VS Code, where the variables mean nothing
        const styles = getComputedStyle(document.documentElement);
        const resolved: ThemeValue = (variable, fallback) => styles.getPropertyValue(variable).trim() || fallback;
        post({ type: "exportSvg", svg: paintScene(scene, resolved) });
    }
});

// Pan by dragging, zoom with the wheel around the pointer; a press that does not move is a click on a box
let press: { x: number; y: number; viewX: number; viewY: number; moved: boolean } | undefined;

canvas.addEventListener("pointerdown", (event) => {
    press = { x: event.clientX, y: event.clientY, viewX: view.x, viewY: view.y, moved: false };
    canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", (event) => {
    if (!press) {
        return;
    }
    const [dx, dy] = [event.clientX - press.x, event.clientY - press.y];
    if (press.moved || Math.hypot(dx, dy) > CLICK_SLOP) {
        press.moved = true;
        canvas.classList.add("panning");
        view = { ...view, x: press.viewX + dx, y: press.viewY + dy };
        applyView();
    }
});
canvas.addEventListener("pointerup", (event) => {
    const wasClick = press !== undefined && !press.moved;
    press = undefined;
    canvas.classList.remove("panning");
    if (!wasClick) {
        return;
    }
    // Pointer capture retargets the event to the canvas: find the box under the pointer
    const box = document.elementFromPoint(event.clientX, event.clientY)?.closest<SVGGElement>(".clickable");
    if (box?.dataset.open !== undefined) {
        post({ type: "openGroup", name: box.dataset.open });
    }
    if (box?.dataset.reveal !== undefined) {
        post({ type: "reveal", reference: JSON.parse(box.dataset.reveal) });
    }
});
canvas.addEventListener(
    "wheel",
    (event) => {
        event.preventDefault();
        const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * Math.exp(-event.deltaY * 0.0015)));
        const bounds = canvas.getBoundingClientRect();
        const [px, py] = [event.clientX - bounds.left, event.clientY - bounds.top];
        view = { zoom, x: px - ((px - view.x) * zoom) / view.zoom, y: py - ((py - view.y) * zoom) / view.zoom };
        applyView();
    },
    { passive: false },
);

// The panel sends again what it last showed: the webview is new, or reloaded after being hidden
post({ type: "ready" });

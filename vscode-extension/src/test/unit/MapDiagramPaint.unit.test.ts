/**
 * Unit suite for `src/core/MapDiagramPaint.ts` (#314): the SVG the webview paints from a scene, and the page around it.
 * Plain strings in and out, no DOM.
 */
import * as assert from "assert";
import type { Box, Scene } from "../../core/MapDiagramScene";
import { cssVariable, mapDiagramHtml, paintScene } from "../../core/MapDiagramPaint";

function box(overrides: Partial<Box>): Box {
    return {
        id: "b0",
        kind: "rule",
        label: "copy",
        lines: [],
        x: 10,
        y: 20,
        width: 100,
        height: 26,
        ports: [],
        greyed: false,
        ...overrides,
    };
}

function scene(boxes: Box[], edges: Scene["edges"] = []): Scene {
    return { width: 300, height: 200, boxes, edges };
}

/** The opening tag of the `<g>` painted for a box, found by its label. */
function boxTag(svg: string, label: string): string {
    const at = svg.indexOf(`>${label}</text>`);
    assert.ok(at >= 0, `no box labelled ${label}`);
    const start = svg.lastIndexOf("<g ", at);
    return svg.slice(start, svg.indexOf(">", start) + 1);
}

suite("MapDiagramPaint", () => {
    test("paints the scene at its size, each box at its place with its label and lines", () => {
        const svg = paintScene(scene([box({ label: "copy", lines: ["where src.a"] })]), cssVariable);

        assert.match(svg, /^<svg [^>]*width="300" height="200" viewBox="0 0 300 200"/);
        assert.match(svg, /<rect [^>]*x="10" y="20" width="100" height="26"/);
        // The label on the first line of text, the lines below, from the box's padding (TEXT)
        assert.match(svg, /<text [^>]*x="18" y="33"[^>]*>copy<\/text>/);
        assert.match(svg, /<text [^>]*x="18" y="51"[^>]*>where src.a<\/text>/);
    });

    test("escapes the text of the map", () => {
        const svg = paintScene(scene([box({ label: "a<b", lines: ["'x' & \"y\""] })]), cssVariable);

        assert.ok(svg.includes(">a&lt;b</text>"));
        assert.ok(svg.includes(">&#39;x&#39; &amp; &quot;y&quot;</text>"));
    });

    test("never lets a scene that is not what its type says inject markup", () => {
        // The webview gets the scene in a message: at run time, nothing guarantees its numbers and names
        const injected = '"><script>alert(1)</script>' as never;
        const svg = paintScene(
            {
                width: injected,
                height: 200,
                boxes: [
                    box({
                        kind: injected,
                        x: injected,
                        ports: [{ id: "p", side: "east", label: "", x: injected, y: 1 }],
                    }),
                ],
                edges: [{ id: "e", from: "p", to: "p", style: injected, points: [{ x: injected, y: 2 }] }],
            },
            cssVariable,
        );

        assert.ok(!svg.includes("<script"), svg);
    });

    test("a group of the overview opens and reveals; a call box opens; a rule box reveals", () => {
        const svg = paintScene(
            scene([
                box({ kind: "group", label: "Main", reference: { group: "Main" } }),
                box({ kind: "call", label: "Child", reference: { group: "Child" } }),
                box({ kind: "rule", label: "create", reference: { group: "Main", rule: "r&1" } }),
            ]),
            cssVariable,
        );

        assert.match(boxTag(svg, "Main"), /data-open="Main"/);
        assert.match(boxTag(svg, "Main"), /data-reveal="\{&quot;group&quot;:&quot;Main&quot;\}"/);
        assert.match(boxTag(svg, "Child"), /data-open="Child"/);
        assert.doesNotMatch(boxTag(svg, "Child"), /data-reveal/);
        assert.doesNotMatch(boxTag(svg, "create"), /data-open/);
        assert.match(
            boxTag(svg, "create"),
            /data-reveal="\{&quot;group&quot;:&quot;Main&quot;,&quot;rule&quot;:&quot;r&amp;1&quot;\}"/,
        );
    });

    test("a greyed box, from an imported map, answers no click", () => {
        const svg = paintScene(scene([box({ kind: "group", label: "Elsewhere", greyed: true })]), cssVariable);

        assert.match(boxTag(svg, "Elsewhere"), /class="box group greyed"/);
        assert.doesNotMatch(boxTag(svg, "Elsewhere"), /data-open|data-reveal|clickable/);
    });

    test("draws each edge along its route, with its style", () => {
        const svg = paintScene(
            scene(
                [],
                [
                    {
                        id: "e0",
                        from: "p0",
                        to: "p1",
                        style: "dashed",
                        points: [
                            { x: 1, y: 2 },
                            { x: 1, y: 8 },
                            { x: 5, y: 8 },
                        ],
                    },
                ],
            ),
            cssVariable,
        );

        assert.match(svg, /<polyline class="edge dashed" points="1,2 1,8 5,8"/);
    });

    test("marks only the ports an edge leaves or reaches", () => {
        const ports = [
            { id: "p0", label: "", side: "east" as const, x: 110, y: 33 },
            { id: "p1", label: "", side: "west" as const, x: 10, y: 33 },
        ];
        const edge = { id: "e0", from: "p0", to: "elsewhere", style: "solid" as const, points: [] };

        const svg = paintScene(scene([box({ ports })], [edge]), cssVariable);

        assert.match(svg, /<circle class="port" cx="110" cy="33"/);
        assert.doesNotMatch(svg, /cx="10"/);
    });

    test("takes its colours and font from the theme value it is given", () => {
        const painted = paintScene(scene([]), cssVariable);
        const exported = paintScene(scene([]), (name, fallback) =>
            name === "--vscode-editor-background" ? "#123456" : fallback,
        );

        assert.ok(painted.includes("var(--vscode-editor-background, #ffffff)"));
        assert.ok(exported.includes("#123456"));
        assert.ok(!exported.includes("var("));
    });

    test("the page loads its script by nonce only, under a strict content security policy", () => {
        const html = mapDiagramHtml({ cspSource: "vscode-resource:", nonce: "n0nce", scriptUri: "dist/view.js" });

        assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
        assert.match(html, /script-src 'nonce-n0nce'/);
        assert.match(html, /<script nonce="n0nce" src="dist\/view.js"><\/script>/);
    });
});

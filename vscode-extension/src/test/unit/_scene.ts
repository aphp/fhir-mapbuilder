/**
 * Queries and property checks on a map diagram scene (#313), shared by its suites. They read the scene only through
 * its public shape: boxes, ports and edges.
 */
import * as assert from "assert";
import type { Box, BoxKind, Edge, Port, Scene } from "../../core/MapDiagramScene";

export function boxesOf(scene: Scene, kind: BoxKind): Box[] {
    return scene.boxes.filter((box) => box.kind === kind);
}

/** The only box of this kind and label. */
export function boxNamed(scene: Scene, kind: BoxKind, label: string): Box {
    const found = boxesOf(scene, kind).filter((box) => box.label === label);
    assert.strictEqual(found.length, 1, `${found.length} ${kind} boxes labelled ${label}`);
    return found[0];
}

export function portOf(box: Box, label: string, side: Port["side"]): Port {
    const found = box.ports.filter((port) => port.label === label && port.side === side);
    assert.strictEqual(found.length, 1, `${box.label} has ${found.length} ${side} ports labelled ${label}`);
    return found[0];
}

export function ownerOf(scene: Scene, portId: string): Box {
    const owner = scene.boxes.find((box) => box.ports.some((port) => port.id === portId));
    assert.ok(owner, `no box owns port ${portId}`);
    return owner;
}

/** The edges that leave a port of `from` and reach a port of `to`. */
export function edgesBetween(scene: Scene, from: Box, to: Box): Edge[] {
    const owns = (box: Box, id: string) => box.ports.some((port) => port.id === id);
    return scene.edges.filter((edge) => owns(from, edge.from) && owns(to, edge.to));
}

/** The edges from one port to another. */
export function edgesJoining(scene: Scene, from: Port, to: Port): Edge[] {
    return scene.edges.filter((edge) => edge.from === from.id && edge.to === to.id);
}

const EPSILON = 0.5;

/**
 * The input columns of a group diagram (#336): the source inputs left-aligned on the scene's left edge, the target
 * inputs right-aligned on its right edge.
 */
export function assertInputColumns(scene: Scene): void {
    const left = Math.min(...scene.boxes.map((box) => box.x));
    const right = Math.max(...scene.boxes.map((box) => box.x + box.width));
    for (const box of boxesOf(scene, "source")) {
        assert.ok(Math.abs(box.x - left) <= EPSILON, `${box.label} is not in the source column`);
    }
    for (const box of boxesOf(scene, "target")) {
        assert.ok(Math.abs(box.x + box.width - right) <= EPSILON, `${box.label} is not in the target column`);
    }
}

/** How many times a segment of one edge crosses a segment of another, where neither ends. */
export function crossingsOf(scene: Scene): number {
    const segments = scene.edges.map((edge) => edge.points.slice(1).map((point, i) => [edge.points[i], point]));
    const strictlyBetween = (value: number, a: number, b: number) =>
        value > Math.min(a, b) + EPSILON && value < Math.max(a, b) - EPSILON;
    let crossings = 0;
    for (let i = 0; i < segments.length; i++) {
        for (let j = 0; j < segments.length; j++) {
            if (i === j) {
                continue;
            }
            for (const [a, b] of segments[i]) {
                for (const [c, d] of segments[j]) {
                    // a-b horizontal, c-d vertical: each crossing is counted once, from its horizontal segment
                    if (
                        Math.abs(a.y - b.y) <= EPSILON &&
                        Math.abs(c.x - d.x) <= EPSILON &&
                        strictlyBetween(c.x, a.x, b.x) &&
                        strictlyBetween(a.y, c.y, d.y)
                    ) {
                        crossings++;
                    }
                }
            }
        }
    }
    return crossings;
}

function near(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
    return Math.abs(a.x - b.x) <= EPSILON && Math.abs(a.y - b.y) <= EPSILON;
}

/**
 * What holds for every scene: unique ids, ports on their box's border, edges that start and end at their ports with
 * orthogonal segments, and no two boxes overlapping.
 */
export function assertWellFormed(scene: Scene): void {
    const ids = new Set<string>();
    const ports = new Map<string, Port>();
    for (const box of scene.boxes) {
        assert.ok(!ids.has(box.id), `duplicate id ${box.id}`);
        ids.add(box.id);
        assert.ok(box.width > 0 && box.height > 0, `${box.id} has no size`);
        assert.ok(box.x >= 0 && box.y >= 0, `${box.id} is outside the scene`);
        assert.ok(box.x + box.width <= scene.width + EPSILON, `${box.id} is wider than the scene`);
        assert.ok(box.y + box.height <= scene.height + EPSILON, `${box.id} is taller than the scene`);
        for (const port of box.ports) {
            assert.ok(!ports.has(port.id), `duplicate port ${port.id}`);
            ports.set(port.id, port);
            const borderX = port.side === "west" ? box.x : box.x + box.width;
            assert.ok(Math.abs(port.x - borderX) <= EPSILON, `${port.id} is off its ${port.side} border`);
            assert.ok(port.y >= box.y && port.y <= box.y + box.height, `${port.id} is outside its box`);
        }
    }
    for (const edge of scene.edges) {
        assert.ok(!ids.has(edge.id), `duplicate id ${edge.id}`);
        ids.add(edge.id);
        const from = ports.get(edge.from);
        const to = ports.get(edge.to);
        assert.ok(from, `${edge.id} leaves an unknown port ${edge.from}`);
        assert.ok(to, `${edge.id} reaches an unknown port ${edge.to}`);
        assert.strictEqual(from.side, "east", `${edge.id} leaves a west port`);
        assert.strictEqual(to.side, "west", `${edge.id} reaches an east port`);
        assert.ok(edge.points.length >= 2, `${edge.id} has no route`);
        assert.ok(near(edge.points[0], from), `${edge.id} does not start at its port`);
        assert.ok(near(edge.points[edge.points.length - 1], to), `${edge.id} does not end at its port`);
        for (let i = 1; i < edge.points.length; i++) {
            const [a, b] = [edge.points[i - 1], edge.points[i]];
            assert.ok(
                Math.abs(a.x - b.x) <= EPSILON || Math.abs(a.y - b.y) <= EPSILON,
                `${edge.id} has a slanted segment`,
            );
        }
    }
    for (let i = 0; i < scene.boxes.length; i++) {
        for (let j = i + 1; j < scene.boxes.length; j++) {
            const [a, b] = [scene.boxes[i], scene.boxes[j]];
            const apart =
                a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
            assert.ok(apart, `${a.id} overlaps ${b.id}`);
        }
    }
}

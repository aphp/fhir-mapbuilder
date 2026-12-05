/**
 * The map diagram (#313, ADR 0010): turns a parsed StructureMap into a laid-out scene that the webview only paints.
 * Pure, no `vscode`; elkjs lays the scene out here, in the extension host.
 *
 * This is the only module that knows the StructureMap shape. At the Matchbox 5 migration (#248), check it here.
 */
import ELK, { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk.bundled.js";
import type { SourceReference } from "./SourceLocator";
import type { StructureMapJson } from "./ValidationServer";

// ---- The scene ----------------------------------------------------------------------------------------------------

export type BoxKind = "group" | "rule" | "call";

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

// ---- The StructureMap, as far as the diagram reads it --------------------------------------------------------------

interface SmGroup {
    name: string;
    typeMode?: string;
    input?: SmInput[];
    rule?: SmRule[];
}

interface SmInput {
    name: string;
    type?: string;
    mode: string;
}

interface SmRule {
    name?: string;
    source?: SmSource[];
    target?: SmTarget[];
    rule?: SmRule[];
    dependent?: { name: string; variable?: string[] }[];
    documentation?: string;
}

interface SmSource {
    context: string;
    element?: string;
    type?: string;
    variable?: string;
    condition?: string;
    check?: string;
    logMessage?: string;
}

interface SmTarget {
    context?: string;
    element?: string;
    variable?: string;
    transform?: string;
    parameter?: Record<string, unknown>[];
}

/** The variable the parser gives both sides of `src.a -> tgt.a` (HAPI's `AUTO_VAR_NAME`). */
const AUTO_VARIABLE = "vvv";
/** The dependent the parser may give a rule that leaves its group to the engine (HAPI's `DEF_GROUP_NAME`). */
const DEFAULT_GROUP = "DefaultMappingGroupAnonymousAlias";

function groupsOf(structureMap: StructureMapJson): SmGroup[] {
    return (structureMap.group as SmGroup[] | undefined) ?? [];
}

function eachRule(rules: SmRule[] | undefined, visit: (rule: SmRule) => void): void {
    for (const rule of rules ?? []) {
        visit(rule);
        eachRule(rule.rule, visit);
    }
}

function explicitCalls(rule: SmRule): string[] {
    return (rule.dependent ?? []).map((dependent) => dependent.name).filter((name) => name !== DEFAULT_GROUP);
}

/**
 * A rule the engine completes by calling a `<<types>>` group chosen by the types of its source and target, as
 * `src.a as a -> tgt.a as b;` or `src.a -> tgt.a;`: one variable on each side, no transform but `create` without
 * parameter, and nothing after `then`.
 */
function callsByTypes(rule: SmRule): boolean {
    const [sources, targets] = [rule.source ?? [], rule.target ?? []];
    return (
        sources.length === 1 &&
        sources[0].variable !== undefined &&
        targets.length === 1 &&
        targets[0].variable !== undefined &&
        (targets[0].transform === undefined || targets[0].transform === "create") &&
        (targets[0].parameter ?? []).length === 0 &&
        explicitCalls(rule).length === 0 &&
        (rule.rule ?? []).length === 0
    );
}

function inputLine(input: SmInput): string {
    return `${input.mode} ${input.name}${input.type ? ` : ${input.type}` : ""}`;
}

// ---- Before layout ------------------------------------------------------------------------------------------------

type PlainPort = Pick<Port, "id" | "label" | "side">;
type PlainBox = Omit<Box, "x" | "y" | "width" | "height" | "ports"> & { ports: PlainPort[] };
type PlainEdge = Omit<Edge, "points">;

class Draft {
    readonly boxes: PlainBox[] = [];
    readonly edges: PlainEdge[] = [];
    private readonly joined = new Set<string>();

    box(kind: BoxKind, label: string, fields: Partial<PlainBox> = {}): PlainBox {
        const box: PlainBox = {
            id: `b${this.boxes.length}`,
            kind,
            label,
            lines: [],
            greyed: false,
            ports: [],
            ...fields,
        };
        this.boxes.push(box);
        return box;
    }

    /** The box's port for this label and side, added on first use. */
    port(box: PlainBox, label: string, side: Port["side"]): PlainPort {
        let port = box.ports.find((candidate) => candidate.label === label && candidate.side === side);
        if (!port) {
            port = { id: `${box.id}.${box.ports.length}`, label, side };
            box.ports.push(port);
        }
        return port;
    }

    /** Joins two ports once: a second edge between the same ports is dropped. */
    edge(from: PlainPort, to: PlainPort, style: EdgeStyle): void {
        const key = `${from.id}>${to.id}`;
        if (!this.joined.has(key)) {
            this.joined.add(key);
            this.edges.push({ id: `e${this.edges.length}`, from: from.id, to: to.id, style });
        }
    }
}

/**
 * The group overview: a box per group of the map and per group it calls from an imported map (greyed, not
 * clickable), and an edge per calling group and called group: dashed when the engine picks the group by types.
 */
export async function buildOverview(structureMap: StructureMapJson): Promise<Scene> {
    const draft = new Draft();
    const groups = groupsOf(structureMap);
    const boxes = new Map<string, PlainBox>();
    for (const group of groups) {
        const lines = (group.input ?? []).map(inputLine);
        boxes.set(group.name, draft.box("group", group.name, { lines, reference: { group: group.name } }));
    }
    const boxOf = (name: string): PlainBox => {
        let box = boxes.get(name);
        if (!box) {
            box = draft.box("group", name, { greyed: true });
            boxes.set(name, box);
        }
        return box;
    };
    const byTypes = groups.filter((group) => group.typeMode === "types" || group.typeMode === "type-and-types");
    for (const group of groups) {
        const caller = draft.port(boxOf(group.name), "", "east");
        eachRule(group.rule, (rule) => {
            for (const name of explicitCalls(rule)) {
                const called = boxOf(name);
                draft.edge(caller, draft.port(called, "", "west"), called.greyed ? "greyed" : "solid");
            }
            if (callsByTypes(rule)) {
                const type = rule.source![0].type;
                for (const candidate of byTypes) {
                    const source = candidate.input?.find((input) => input.mode === "source");
                    if (type === undefined || source?.type === type) {
                        draft.edge(caller, draft.port(boxOf(candidate.name), "", "west"), "dashed");
                    }
                }
            }
        });
    }
    return layout(draft);
}

// ---- Layout -------------------------------------------------------------------------------------------------------

/** Text metrics the sizes are computed with; the webview paints with a font of this size (#314). */
export const TEXT = { charWidth: 7.5, lineHeight: 18, padding: 8 };

const elk = new ELK();

function sizeOf(box: PlainBox): { width: number; height: number } {
    const longest = Math.max(box.label.length, ...box.lines.map((line) => line.length));
    return {
        width: Math.ceil(longest * TEXT.charWidth) + 2 * TEXT.padding,
        height: (1 + box.lines.length) * TEXT.lineHeight + TEXT.padding,
    };
}

/** The port's offset from the box's top: its line of text, or the label's line. */
function portOffset(box: PlainBox, port: PlainPort): number {
    const line = port.label === "" ? -1 : box.lines.indexOf(port.label);
    return TEXT.padding / 2 + (line + 1.5) * TEXT.lineHeight;
}

async function layout(draft: Draft): Promise<Scene> {
    const graph: ElkNode = {
        id: "root",
        layoutOptions: {
            "elk.algorithm": "layered",
            "elk.direction": "RIGHT",
            "elk.edgeRouting": "ORTHOGONAL",
            "elk.spacing.nodeNode": "24",
            "elk.layered.spacing.nodeNodeBetweenLayers": "48",
            "elk.padding": "[top=12,left=12,bottom=12,right=12]",
        },
        children: draft.boxes.map((box) => {
            const { width, height } = sizeOf(box);
            return {
                id: box.id,
                width,
                height,
                layoutOptions: { "elk.portConstraints": "FIXED_POS" },
                ports: box.ports.map((port) => ({
                    id: port.id,
                    x: port.side === "west" ? 0 : width,
                    y: portOffset(box, port),
                    width: 0,
                    height: 0,
                    layoutOptions: { "elk.port.side": port.side === "west" ? "WEST" : "EAST" },
                })),
            };
        }),
        edges: draft.edges.map((edge): ElkExtendedEdge => ({ id: edge.id, sources: [edge.from], targets: [edge.to] })),
    };
    const laid = await elk.layout(graph);
    const nodes = new Map((laid.children ?? []).map((node) => [node.id, node]));
    const routes = new Map((laid.edges ?? []).map((edge) => [edge.id, edge]));
    return {
        width: laid.width ?? 0,
        height: laid.height ?? 0,
        boxes: draft.boxes.map((box) => {
            const node = nodes.get(box.id)!;
            const [x, y] = [node.x ?? 0, node.y ?? 0];
            const ports = new Map((node.ports ?? []).map((port) => [port.id, port]));
            return {
                ...box,
                x,
                y,
                width: node.width ?? 0,
                height: node.height ?? 0,
                ports: box.ports.map((port) => ({
                    ...port,
                    x: x + (ports.get(port.id)?.x ?? 0),
                    y: y + (ports.get(port.id)?.y ?? 0),
                })),
            };
        }),
        edges: draft.edges.map((edge) => {
            const section = routes.get(edge.id)?.sections?.[0];
            const points = section ? [section.startPoint, ...(section.bendPoints ?? []), section.endPoint] : [];
            return { ...edge, points: points.map(({ x, y }) => ({ x, y })) };
        }),
    };
}

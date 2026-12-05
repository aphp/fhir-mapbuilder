/**
 * The map diagram (#313, ADR 0010): turns a parsed StructureMap into a laid-out scene that the webview only paints.
 * Pure, no `vscode`; elkjs lays the scene out here, in the extension host.
 *
 * This is the only module that knows the StructureMap shape. At the Matchbox 5 migration (#248), check it here.
 */
import ELK, { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk.bundled.js";
import { TEXT } from "./MapDiagramPaint";
import type { SourceReference } from "./SourceLocator";
import type { StructureMapJson } from "./ValidationServer";

// ---- The scene ----------------------------------------------------------------------------------------------------

/**
 * `group`: a group of the overview. `source`, `target`: an input of the group diagram's group. `variable`: a variable a
 * rule introduces (`as n`). `rule`: a rule, labelled by its transforms. `call`: a group a rule calls (`then g(…)`).
 */
export type BoxKind = "group" | "source" | "target" | "variable" | "rule" | "call";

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
 * clickable), and an edge per calling group and called group: dashed when the engine picks the group by types, drawn
 * only when the rule's source declares its type.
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
            // Only a declared source type tells which groups the engine may pick: without one, no edge. The
            // `<<types>>` groups of imported maps are unknown, so implicit calls to them are never drawn.
            const type = rule.source?.[0]?.type;
            if (type !== undefined && callsByTypes(rule)) {
                for (const candidate of byTypes) {
                    const source = candidate.input?.find((input) => input.mode === "source");
                    if (source?.type === type) {
                        draft.edge(caller, draft.port(boxOf(candidate.name), "", "west"), "dashed");
                    }
                }
            }
        });
    }
    return layout(draft);
}

/** Variables in scope: a rule's own, then its parent rules', then the group's inputs. */
class Scope {
    private readonly boxes = new Map<string, PlainBox>();

    constructor(private readonly parent?: Scope) {}

    find(name: string): PlainBox | undefined {
        return this.boxes.get(name) ?? this.parent?.find(name);
    }

    add(name: string, box: PlainBox): void {
        this.boxes.set(name, box);
    }
}

/** `src.name` for an element of a variable, `src` for the variable itself. */
function pathOf(context: string, element: string | undefined): string {
    return element === undefined ? context : `${context}.${element}`;
}

function parameterText(parameter: Record<string, unknown>): string {
    const [key, value] = Object.entries(parameter).find(([name]) => name.startsWith("value")) ?? ["", ""];
    return key === "valueString" ? `'${String(value)}'` : String(value);
}

/** `src.a -> tgt.a;`, which the parser turns into a `create` between two `vvv` variables. */
function isCopyShortcut(rule: SmRule): boolean {
    const [source, target] = [rule.source?.[0], rule.target?.[0]];
    return source?.variable === AUTO_VARIABLE && target?.variable === AUTO_VARIABLE && callsByTypes(rule);
}

function ruleLabel(rule: SmRule): string {
    const transforms = (rule.target ?? []).map((target) =>
        isCopyShortcut(rule) ? "copy" : (target.transform ?? "create"),
    );
    if (transforms.length > 0) {
        return [...new Set(transforms)].join(", ");
    }
    return (rule.rule ?? []).length > 0 || explicitCalls(rule).length > 0 ? "then" : "rule";
}

function ruleLines(rule: SmRule): string[] {
    const lines = rule.name === undefined ? [] : [rule.name];
    for (const source of rule.source ?? []) {
        if (source.condition !== undefined) {
            lines.push(`where ${source.condition}`);
        }
        if (source.check !== undefined) {
            lines.push(`check ${source.check}`);
        }
        if (source.logMessage !== undefined) {
            lines.push(`log ${source.logMessage}`);
        }
    }
    for (const target of rule.target ?? []) {
        if ((target.parameter ?? []).length > 0) {
            lines.push(`${target.transform ?? "create"}(${target.parameter!.map(parameterText).join(", ")})`);
        }
    }
    return lines;
}

/**
 * One group diagram: the group's inputs and the variables its rules introduce, each with the paths the map uses as
 * ports; a box per rule, joined from its source paths and to its target paths and variables; a box per group a rule
 * calls. Nested rules take their contexts from the variables of their parent rules, so the diagram stays flat.
 * Undefined when the map has no group of this name.
 */
export async function buildGroupDiagram(structureMap: StructureMapJson, groupName: string): Promise<Scene | undefined> {
    const groups = groupsOf(structureMap);
    const group = groups.find((candidate) => candidate.name === groupName);
    if (!group) {
        return undefined;
    }
    const local = new Set(groups.map((candidate) => candidate.name));
    const draft = new Draft();
    const scope = new Scope();
    for (const input of group.input ?? []) {
        const kind = input.mode === "target" ? "target" : "source";
        const label = input.type ? `${input.name} : ${input.type}` : input.name;
        scope.add(input.name, draft.box(kind, label, { reference: { group: group.name } }));
    }

    /** The port of a path of a variable in scope, the path becoming one of its lines. */
    const pathPort = (inScope: Scope, context: string, element: string | undefined, side: Port["side"]) => {
        const box = inScope.find(context);
        if (!box) {
            return undefined;
        }
        const path = pathOf(context, element);
        if (element !== undefined && !box.lines.includes(path)) {
            box.lines.push(path);
        }
        return draft.port(box, path, side);
    };

    const addRule = (rule: SmRule, parent: Scope) => {
        const ruleScope = new Scope(parent);
        const reference = rule.name === undefined ? { group: group.name } : { group: group.name, rule: rule.name };
        const box = draft.box("rule", ruleLabel(rule), { lines: ruleLines(rule), reference });
        const [into, out] = [draft.port(box, "", "west"), draft.port(box, "", "east")];
        const introduce = (name: string | undefined, type: string | undefined) => {
            if (name !== undefined && name !== AUTO_VARIABLE) {
                const variable = draft.box("variable", type ? `${name} : ${type}` : name, { reference });
                ruleScope.add(name, variable);
                draft.edge(out, draft.port(variable, name, "west"), "solid");
            }
        };
        for (const source of rule.source ?? []) {
            const from = pathPort(ruleScope, source.context, source.element, "east");
            if (from) {
                draft.edge(from, into, "solid");
            }
            introduce(source.variable, source.type);
        }
        for (const target of rule.target ?? []) {
            const to =
                target.context === undefined ? undefined : pathPort(ruleScope, target.context, target.element, "west");
            if (to) {
                draft.edge(out, to, "solid");
            }
            introduce(target.variable, undefined);
        }
        for (const dependent of (rule.dependent ?? []).filter((candidate) => candidate.name !== DEFAULT_GROUP)) {
            const imported = !local.has(dependent.name);
            const call = draft.box("call", dependent.name, {
                lines: [`(${(dependent.variable ?? []).join(", ")})`],
                greyed: imported,
                reference: imported ? undefined : { group: dependent.name },
            });
            draft.edge(out, draft.port(call, "", "west"), imported ? "greyed" : "solid");
        }
        (rule.rule ?? []).forEach((child) => addRule(child, ruleScope));
    };
    (group.rule ?? []).forEach((rule) => addRule(rule, scope));
    return layout(draft);
}

// ---- Layout -------------------------------------------------------------------------------------------------------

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

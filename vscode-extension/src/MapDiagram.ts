/**
 * The map diagram (#313, ADR 0010): turns a parsed StructureMap into a laid-out scene that the webview only paints.
 * Pure, no `vscode`; elkjs lays the scene out here, in the extension host.
 *
 * This is the only module that knows the StructureMap shape. At the Matchbox 5 migration (#248), check it here.
 */
import ELK, { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk.bundled.js";
import { TEXT, type Box, type BoxKind, type Edge, type EdgeStyle, type Port, type Scene } from "./MapDiagramScene";
import type { SourceReference } from "./SourceLocator";
import type { StructureMapJson } from "./ValidationServer";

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
    dependent?: SmDependent[];
    documentation?: string;
}

interface SmDependent {
    name: string;
    variable?: string[];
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

/** The groups a rule calls by name (`then g(…)`), without the parser's placeholder. */
function explicitCalls(rule: SmRule): SmDependent[] {
    return (rule.dependent ?? []).filter((dependent) => dependent.name !== DEFAULT_GROUP);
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

/** `name : Type`, or `name` when the type is not declared. */
function typedName(name: string, type: string | undefined): string {
    return type ? `${name} : ${type}` : name;
}

function inputLine(input: SmInput): string {
    return `${input.mode} ${typedName(input.name, input.type)}`;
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
            for (const { name } of explicitCalls(rule)) {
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

/** The label of a target's box: its transform. */
function transformLabel(rule: SmRule, target: SmTarget): string {
    return isCopyShortcut(rule) ? "copy" : (target.transform ?? "create");
}

/** The label of the box of a rule without target. */
function thenLabel(rule: SmRule): string {
    return (rule.rule ?? []).length > 0 || explicitCalls(rule).length > 0 ? "then" : "rule";
}

/** The rule's name, then, when `withSources`, its sources' where, check and log. */
function ruleLines(rule: SmRule, withSources: boolean): string[] {
    const lines = rule.name === undefined ? [] : [rule.name];
    for (const source of withSources ? (rule.source ?? []) : []) {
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
    return lines;
}

/** `transform(p1, p2)`, for a target with parameters. */
function parameterLines(target: SmTarget): string[] {
    const parameters = target.parameter ?? [];
    return parameters.length === 0
        ? []
        : [`${target.transform ?? "create"}(${parameters.map(parameterText).join(", ")})`];
}

/** The variables a target's parameters name (`valueId`). */
function parameterVariables(target: SmTarget): string[] {
    return (target.parameter ?? []).flatMap((parameter) =>
        typeof parameter.valueId === "string" ? [parameter.valueId] : [],
    );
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
    /** The target inputs and the variables of targets: what a called group of an imported map may fill. */
    const targetSide = new Set<PlainBox>();
    for (const input of group.input ?? []) {
        const kind = input.mode === "target" ? "target" : "source";
        const box = draft.box(kind, typedName(input.name, input.type), { reference: { group: group.name } });
        scope.add(input.name, box);
        if (kind === "target") {
            targetSide.add(box);
        }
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

    /**
     * The box of a variable named by `… as name`: it stands for the element it names, shown as its first line
     * (`= src.a`), and its whole-variable port is `name`.
     */
    const variableBox = (
        name: string,
        type: string | undefined,
        element: string | undefined,
        reference: SourceReference,
    ) =>
        draft.box("variable", typedName(name, type), {
            lines: element === undefined ? [] : [`= ${element}`],
            reference,
        });

    const addRule = (rule: SmRule, parent: Scope) => {
        const ruleScope = new Scope(parent);
        /** The variables the rule's targets make, each with the port of the element it stands for, if any. */
        const made = new Map<string, PlainPort | undefined>();
        /** The made variables a call fills: the call, not the variable, leads to their element. */
        const filled = new Set<string>();
        const reference = rule.name === undefined ? { group: group.name } : { group: group.name, rule: rule.name };
        const named = (variable: string | undefined): variable is string =>
            variable !== undefined && variable !== AUTO_VARIABLE;
        // A rule that only names its sources (`src.a as a then { … }`) has no box: its variables carry its name
        const onlyNames =
            (rule.target ?? []).length === 0 &&
            explicitCalls(rule).length === 0 &&
            (rule.source ?? []).length > 0 &&
            (rule.source ?? []).every((source) => named(source.variable));
        // A box per target, in order, each named by its transform; a single box for a rule without target. The rule's
        // sources, and their where, check and log, go to the first.
        const targets = rule.target ?? [];
        const steps = (onlyNames ? [] : targets.length === 0 ? [undefined] : targets).map((target, index) => {
            const lines = ruleLines(rule, index === 0);
            const box =
                target === undefined
                    ? draft.box("rule", thenLabel(rule), { lines, reference })
                    : draft.box("rule", transformLabel(rule, target), {
                          lines: [...lines, ...parameterLines(target)],
                          reference,
                      });
            return { into: draft.port(box, "", "west"), out: draft.port(box, "", "east") };
        });
        const into = steps[0]?.into;
        for (const source of rule.source ?? []) {
            const from = pathPort(ruleScope, source.context, source.element, "east");
            if (named(source.variable)) {
                // src.a -> [a] -> rule: the variable is the element, and the rule reads it
                const variable = variableBox(
                    source.variable,
                    source.type,
                    pathOf(source.context, source.element),
                    reference,
                );
                if (onlyNames && rule.name !== undefined) {
                    variable.lines.push(`"${rule.name}"`);
                }
                ruleScope.add(source.variable, variable);
                if (from) {
                    draft.edge(from, draft.port(variable, source.variable, "west"), "solid");
                }
                if (into) {
                    draft.edge(draft.port(variable, source.variable, "east"), into, "solid");
                }
            } else if (from && into) {
                draft.edge(from, into, "solid");
            }
        }
        targets.forEach((target, index) => {
            const { into: step, out } = steps[index];
            // A variable a parameter names feeds the transform: a target can use the variable of an earlier one
            for (const name of parameterVariables(target)) {
                const owner = ruleScope.find(name);
                if (owner && owner.kind !== "target") {
                    draft.edge(draft.port(owner, name, "east"), step, "solid");
                }
            }
            const to =
                target.context === undefined ? undefined : pathPort(ruleScope, target.context, target.element, "west");
            if (named(target.variable)) {
                // transform -> [v]: the variable is the element the transform makes, joined to it below
                const element = target.context === undefined ? undefined : pathOf(target.context, target.element);
                const variable = variableBox(target.variable, undefined, element, reference);
                ruleScope.add(target.variable, variable);
                targetSide.add(variable);
                made.set(target.variable, to);
                draft.edge(out, draft.port(variable, target.variable, "west"), "solid");
            } else if (to) {
                draft.edge(out, to, "solid");
            }
        });
        const last = steps[steps.length - 1]?.out;
        for (const dependent of explicitCalls(rule)) {
            const imported = !local.has(dependent.name);
            const style = imported ? "greyed" : "solid";
            const call = draft.box("call", dependent.name, {
                lines: [`(${(dependent.variable ?? []).join(", ")})`],
                greyed: imported,
                reference: imported ? undefined : { group: dependent.name },
            });
            const [into, out] = [draft.port(call, "", "west"), draft.port(call, "", "east")];
            const inputs = groups.find((candidate) => candidate.name === dependent.name)?.input;
            // The variables the call takes as sources and, among them, those the rule's own targets make
            const taken: string[] = [];
            const fed: string[] = [];
            (dependent.variable ?? []).forEach((name, index) => {
                const owner = ruleScope.find(name);
                if (!owner) {
                    return;
                }
                // An imported group's inputs are unknown: a variable on the target side is taken as one of its targets
                const mode = imported ? (targetSide.has(owner) ? "target" : "source") : inputs?.[index]?.mode;
                if (mode === "target" && made.has(name)) {
                    // `-> tgt.a as v then g(…, v)`: the rule makes v, g fills it by reference, then v is tgt.a
                    draft.edge(draft.port(owner, name, "east"), into, style);
                    const element = made.get(name);
                    if (element) {
                        draft.edge(out, element, style);
                    }
                    filled.add(name);
                } else if (mode === "target") {
                    // The called group fills a variable made elsewhere: the call feeds it
                    draft.edge(out, draft.port(owner, name, "west"), style);
                } else {
                    taken.push(name);
                    if (made.has(name)) {
                        // `-> (…) as v then g(v)`: the variable the rule makes is what the call reads
                        draft.edge(draft.port(owner, name, "east"), into, style);
                        fed.push(name);
                    }
                }
            });
            // The rule leads to the call, unless the call reads only variables the rule makes
            if (fed.length === 0 || fed.length < taken.length) {
                draft.edge(last!, into, style);
            }
        }
        // transform -> [v] -> tgt.a: the variable is the element the transform makes
        for (const [name, element] of made) {
            if (element && !filled.has(name)) {
                draft.edge(draft.port(ruleScope.find(name)!, name, "east"), element, "solid");
            }
        }
        (rule.rule ?? []).forEach((child) => addRule(child, ruleScope));
    };
    (group.rule ?? []).forEach((rule) => addRule(rule, scope));
    return layout(draft, { inputColumns: true });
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

/** The layer elkjs must put a box in: the group diagram's inputs each get a layer of their own, at either end. */
const LAYER_CONSTRAINT: Partial<Record<BoxKind, string>> = { source: "FIRST_SEPARATE", target: "LAST_SEPARATE" };

/**
 * The scene of the draft, laid out by elkjs. With `inputColumns`, for a group diagram, the inputs go to their columns
 * (`pinInputColumns`): elkjs must then lay out the whole diagram at once, an input without edges included.
 */
async function layout(draft: Draft, { inputColumns = false } = {}): Promise<Scene> {
    const graph: ElkNode = {
        id: "root",
        layoutOptions: {
            ...(inputColumns && { "elk.separateConnectedComponents": "false" }),
            "elk.algorithm": "layered",
            "elk.direction": "RIGHT",
            "elk.edgeRouting": "ORTHOGONAL",
            "elk.spacing.nodeNode": "24",
            "elk.layered.spacing.nodeNodeBetweenLayers": "48",
            "elk.padding": "[top=12,left=12,bottom=12,right=12]",
        },
        children: draft.boxes.map((box) => {
            const { width, height } = sizeOf(box);
            const constraint = inputColumns ? LAYER_CONSTRAINT[box.kind] : undefined;
            return {
                id: box.id,
                width,
                height,
                layoutOptions: {
                    "elk.portConstraints": "FIXED_POS",
                    ...(constraint && { "elk.layered.layering.layerConstraint": constraint }),
                },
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
    const scene: Scene = {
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
    return inputColumns ? pinInputColumns(scene) : scene;
}

/**
 * The input columns of a group diagram (#336). elkjs puts the source inputs alone in the first layer and the target
 * inputs alone in the last, in the order that crosses fewest edges, each at the height of what it feeds or what fills
 * it. Only their alignment is left: the sources share the scene's left edge, the targets its right edge. A target a
 * rule reads back stays in its column. Boxes move sideways only, so the edges at their ports just lengthen: elkjs
 * routes an edge leaving a read-back target past the widest box of the last layer, so it still leaves forwards.
 * Centring each column on the mid-line was tried and dropped: it crossed twice as many edges.
 */
function pinInputColumns(scene: Scene): Scene {
    const left = Math.min(...scene.boxes.map((box) => box.x));
    const right = Math.max(...scene.boxes.map((box) => box.x + box.width));
    const xOf: Partial<Record<BoxKind, (box: Box) => number>> = {
        source: () => left,
        target: (box) => right - box.width,
    };
    const ports = new Map<string, Port>();
    for (const box of scene.boxes) {
        const dx = (xOf[box.kind]?.(box) ?? box.x) - box.x;
        box.x += dx;
        for (const port of box.ports) {
            port.x += dx;
            ports.set(port.id, port);
        }
    }
    // Each end segment is horizontal, so moving its end along x keeps it so
    for (const edge of scene.edges) {
        const [first, last] = [edge.points[0], edge.points[edge.points.length - 1]];
        if (first && last) {
            first.x = ports.get(edge.from)!.x;
            last.x = ports.get(edge.to)!.x;
        }
    }
    return scene;
}

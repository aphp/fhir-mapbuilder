/**
 * `src/core/MapDiagram.ts` (#313) on every StructureMap of the reference corpus (#246), as `/parse` returns them: real
 * maps, written by hand. The expectations walk the StructureMap on their own and check properties of the scenes.
 */
import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { buildGroupDiagram, buildOverview } from "../../core/MapDiagram";
import type { Box, Scene } from "../../core/MapDiagramScene";
import type { StructureMapJson } from "../../core/ServerResults";
import { assertInputColumns, assertWellFormed, boxesOf, ownerOf } from "./_scene";

// out/test/unit → repository root.
const EXPECTED = path.resolve(
    __dirname,
    "../../../..",
    "fhir-mapbuilder-validation/src/test/resources/reference-corpus/expected",
);

interface Rule {
    name: string;
    source?: { context: string; element?: string; type?: string; variable?: string }[];
    target?: { context?: string; element?: string; variable?: string }[];
    rule?: Rule[];
    dependent?: { name: string }[];
}
interface Group {
    name: string;
    input?: { name: string; mode: string; type?: string }[];
    rule?: Rule[];
}

const maps = fs
    .readdirSync(EXPECTED)
    .map((id) => ({ id, answer: JSON.parse(fs.readFileSync(path.join(EXPECTED, id, "parse.json"), "utf8")) }))
    .filter(({ answer }) => answer.status === 200)
    .map(({ id, answer }) => ({ id, structureMap: answer.body as StructureMapJson }));

function groupsOf(structureMap: StructureMapJson): Group[] {
    return structureMap.group as Group[];
}

function rulesNamed(scene: Scene, name: string): Box[] {
    return boxesOf(scene, "rule").filter((box) => box.reference?.rule === name);
}

/** The boxes whose port labelled `label` has an edge to (or from) one of these boxes. */
function joined(scene: Scene, boxes: Box[], label: string, direction: "into" | "out of"): Box[] {
    const ids = new Set(boxes.flatMap((box) => box.ports.map((port) => port.id)));
    return scene.edges
        .filter((edge) => ids.has(direction === "into" ? edge.to : edge.from))
        .map((edge) => (direction === "into" ? edge.from : edge.to))
        .map((portId) => ownerOf(scene, portId))
        .filter((box) => box.ports.some((port) => port.label === label));
}

/** The variable boxes the rules of this name introduced as `… as name` (rule names repeat across parents). */
function variablesOf(scene: Scene, rule: string, name: string): Box[] {
    return boxesOf(scene, "variable").filter(
        (box) => box.reference?.rule === rule && (box.label === name || box.label.startsWith(`${name} : `)),
    );
}

suite("MapDiagram on the reference corpus", function () {
    // The largest groups have hundreds of rules: elkjs takes a while under coverage.
    this.timeout(60_000);
    let pathsChecked = 0;

    test("the corpus has parsed maps", () => {
        assert.ok(maps.length > 10, `only ${maps.length} parsed maps in ${EXPECTED}`);
    });

    suiteTeardown(() => {
        // Guards against a check that silently matches nothing.
        assert.ok(pathsChecked > 1000, `only ${pathsChecked} paths checked`);
    });

    for (const { id, structureMap } of maps) {
        test(`${id}: overview`, async () => {
            const scene = await buildOverview(structureMap);
            assertWellFormed(scene);
            const names = groupsOf(structureMap).map((group) => group.name);
            const groupBoxes = boxesOf(scene, "group");
            assert.deepStrictEqual(
                groupBoxes.filter((box) => !box.greyed).map((box) => box.label),
                names,
            );
            for (const box of groupBoxes) {
                assert.strictEqual(box.reference === undefined, box.greyed, `${box.label}: greyed or clickable`);
            }
            for (const group of groupsOf(structureMap)) {
                const visit = (rule: Rule) => {
                    for (const dependent of rule.dependent ?? []) {
                        const [from, to] = [group.name, dependent.name].map((name) =>
                            groupBoxes.find((box) => box.label === name)!,
                        );
                        const edges = scene.edges.filter(
                            (edge) =>
                                from.ports.some((p) => p.id === edge.from) && to.ports.some((p) => p.id === edge.to),
                        );
                        assert.strictEqual(edges.length, 1, `${group.name} → ${dependent.name}`);
                        assert.strictEqual(edges[0].style, to.greyed ? "greyed" : "solid");
                    }
                    (rule.rule ?? []).forEach(visit);
                };
                (group.rule ?? []).forEach(visit);
            }
            // An implicit call is drawn only to a group whose source type a rule of the caller declares
            for (const edge of scene.edges.filter((candidate) => candidate.style === "dashed")) {
                const [caller, called] = [edge.from, edge.to].map((portId) =>
                    groupsOf(structureMap).find((group) => group.name === ownerOf(scene, portId).label)!,
                );
                const calledType = (called.input ?? []).find((input) => input.mode === "source")?.type;
                const declared: (string | undefined)[] = [];
                const collect = (rule: Rule) => {
                    declared.push(...(rule.source ?? []).map((source) => source.type));
                    (rule.rule ?? []).forEach(collect);
                };
                (caller.rule ?? []).forEach(collect);
                assert.ok(
                    calledType !== undefined && declared.includes(calledType),
                    `${caller.name} ⇢ ${called.name}: no rule declares the type ${calledType}`,
                );
            }
        });

        test(`${id}: group diagrams`, async () => {
            for (const group of groupsOf(structureMap)) {
                const built = await buildGroupDiagram(structureMap, group.name);
                assert.ok(built, `no group diagram for ${group.name}`);
                const scene: Scene = built;
                assertWellFormed(scene);
                assertInputColumns(scene);
                const inputs = new Set((group.input ?? []).map((input) => input.name));

                /** `introduced` maps a variable name to the rule that introduced it, nearest ancestor first. */
                const named = (variable: string | undefined): variable is string =>
                    variable !== undefined && variable !== "vvv";
                const visit = (rule: Rule, introduced: Map<string, string>) => {
                    const rules = rulesNamed(scene, rule.name);
                    // A rule that only names its sources has no box: the boxes of its variables stand for it
                    const onlyNames =
                        (rule.target ?? []).length === 0 &&
                        (rule.dependent ?? []).length === 0 &&
                        (rule.source ?? []).length > 0 &&
                        (rule.source ?? []).every((source) => named(source.variable));
                    assert.strictEqual(rules.length === 0, onlyNames, `${group.name}.${rule.name}: box or not`);
                    const own = new Map(introduced);
                    const expectOwner = (context: string, boxes: Box[], label: string) => {
                        assert.ok(boxes.length > 0, `${group.name}.${rule.name}: no edge with ${label}`);
                        const introducer = own.get(context);
                        const owners = boxes.filter((box) =>
                            introducer === undefined
                                ? inputs.has(context) && (box.kind === "source" || box.kind === "target")
                                : box.kind === "variable" && box.reference?.rule === introducer,
                        );
                        assert.ok(owners.length > 0, `${group.name}.${rule.name}: ${label} from the wrong variable`);
                        pathsChecked++;
                    };
                    // A named variable sits between the path it names and the rule: path -> [v] -> rule -> [w] -> path
                    const throughVariable = (name: string, direction: "into" | "out of"): Box[] => {
                        const variables = variablesOf(scene, rule.name, name);
                        assert.ok(variables.length > 0, `${group.name}.${rule.name}: no box for ${name}`);
                        if (rules.length > 0) {
                            const linked = joined(scene, rules, name, direction);
                            assert.ok(
                                variables.some((variable) => linked.includes(variable)),
                                `${group.name}.${rule.name}: ${name} not on the rule`,
                            );
                        }
                        return variables;
                    };
                    for (const source of rule.source ?? []) {
                        const label = source.element ? `${source.context}.${source.element}` : source.context;
                        const reaching = named(source.variable) ? throughVariable(source.variable, "into") : rules;
                        expectOwner(source.context, joined(scene, reaching, label, "into"), label);
                        if (named(source.variable)) {
                            own.set(source.variable, rule.name);
                        }
                    }
                    for (const target of rule.target ?? []) {
                        const variables = named(target.variable) ? throughVariable(target.variable, "out of") : [];
                        // A variable passed to a call that fills it reaches its element through the call
                        const fillers = joined(scene, variables, "", "out of").filter((box) => box.kind === "call");
                        const reaching = named(target.variable) ? [...variables, ...fillers] : rules;
                        if (target.context !== undefined) {
                            const label = target.element ? `${target.context}.${target.element}` : target.context;
                            expectOwner(target.context, joined(scene, reaching, label, "out of"), label);
                        }
                        if (named(target.variable)) {
                            own.set(target.variable, rule.name);
                        }
                    }
                    // A call is reached from the rule, or from the variables its targets make when it reads only them
                    const made = (rule.target ?? []).flatMap((target) =>
                        named(target.variable) ? variablesOf(scene, rule.name, target.variable) : [],
                    );
                    for (const dependent of rule.dependent ?? []) {
                        const calls = joined(scene, [...rules, ...made], "", "out of").filter(
                            (box) => box.kind === "call" && box.label === dependent.name,
                        );
                        assert.ok(calls.length > 0, `${group.name}.${rule.name} does not call ${dependent.name}`);
                    }
                    (rule.rule ?? []).forEach((child) => visit(child, own));
                };
                (group.rule ?? []).forEach((rule) => visit(rule, new Map()));
            }
        });
    }
});

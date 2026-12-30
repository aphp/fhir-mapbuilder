/**
 * Unit suite for `src/core/MapDiagram.ts` (#313), on small hand-written StructureMaps: StructureMap JSON in, laid-out
 * scene out, through elkjs. It checks properties of the scene, never exact coordinates.
 */
import * as assert from "assert";
import { buildGroupDiagram, buildOverview } from "../../core/MapDiagram";
import type { Scene } from "../../core/MapDiagramScene";
import type { StructureMapJson } from "../../core/ServerResults";
import {
    assertInputColumns,
    assertWellFormed,
    boxesOf,
    boxNamed,
    crossingsOf,
    edgesBetween,
    edgesJoining,
    portOf,
} from "./_scene";

function map(body: Record<string, unknown>): StructureMapJson {
    return { resourceType: "StructureMap", name: "Test", ...body };
}

/** The group diagram of a group the map has. */
async function groupDiagram(structureMap: StructureMapJson, name: string): Promise<Scene> {
    const scene = await buildGroupDiagram(structureMap, name);
    assert.ok(scene, `no group ${name}`);
    return scene;
}

function group(name: string, rule: unknown[] = [], extra: Record<string, unknown> = {}) {
    return {
        name,
        input: [
            { name: "src", mode: "source", type: "A" },
            { name: "tgt", mode: "target", type: "B" },
        ],
        rule,
        ...extra,
    };
}

function call(name: string, ...variable: string[]) {
    return { name: "r", source: [{ context: "src" }], dependent: [{ name, variable }] };
}

suite("MapDiagram overview", () => {
    test("draws one clickable box per group and an edge per call", async () => {
        const scene = await buildOverview(
            map({ group: [group("Main", [call("Child", "src", "tgt")]), group("Child")] }),
        );

        const main = boxNamed(scene, "group", "Main");
        const child = boxNamed(scene, "group", "Child");
        assert.deepStrictEqual(main.reference, { group: "Main" });
        assert.deepStrictEqual(child.reference, { group: "Child" });
        assert.strictEqual(main.greyed, false);
        const edges = edgesBetween(scene, main, child);
        assert.strictEqual(edges.length, 1);
        assert.strictEqual(edges[0].style, "solid");
        assert.strictEqual(scene.edges.length, 1);
        assertWellFormed(scene);
    });

    test("greys a group called but defined in an imported map, and makes it unclickable", async () => {
        const scene = await buildOverview(
            map({ import: ["http://example.org/StructureMap/Other"], group: [group("Main", [call("Elsewhere")])] }),
        );

        const elsewhere = boxNamed(scene, "group", "Elsewhere");
        assert.strictEqual(elsewhere.greyed, true);
        assert.strictEqual(elsewhere.reference, undefined);
        assert.deepStrictEqual(
            edgesBetween(scene, boxNamed(scene, "group", "Main"), elsewhere).map((edge) => edge.style),
            ["greyed"],
        );
        assertWellFormed(scene);
    });

    test("draws one edge per pair of groups however many rules make the call", async () => {
        const scene = await buildOverview(
            map({
                group: [group("Main", [call("Child"), { ...call("Child"), rule: [call("Child")] }]), group("Child")],
            }),
        );

        assert.strictEqual(scene.edges.length, 1);
    });

    test("dashes the implicit calls a rule makes to the <<types>> groups its source's declared type picks", async () => {
        // `src.a as a -> tgt.a as b;`: one source and one target variable, no transform, no dependent
        const byTypes = {
            name: "a",
            source: [{ context: "src", element: "a", variable: "a" }],
            target: [{ context: "tgt", contextType: "variable", element: "a", variable: "b" }],
        };
        // `src.a -> tgt.a;`: the parser fills in `vvv` and `create`
        const shortcut = {
            name: "c",
            source: [{ context: "src", element: "c", variable: "vvv" }],
            target: [{ context: "tgt", contextType: "variable", element: "c", variable: "vvv", transform: "create" }],
        };
        const typed = {
            name: "d",
            source: [{ context: "src", element: "d", type: "D", variable: "d" }],
            target: [{ context: "tgt", element: "d", variable: "e" }],
        };
        const scene = await buildOverview(
            map({
                group: [
                    group("Main", [byTypes]),
                    group("Shortcut", [shortcut]),
                    group("Typed", [typed]),
                    group("ForC", [], { typeMode: "types", input: [{ name: "s", mode: "source", type: "C" }] }),
                    group("ForD", [], {
                        typeMode: "type-and-types",
                        input: [{ name: "s", mode: "source", type: "D" }],
                    }),
                    group("Plain", [], { typeMode: "none" }),
                ],
            }),
        );

        const [main, shortcutGroup, typedGroup] = ["Main", "Shortcut", "Typed"].map((name) =>
            boxNamed(scene, "group", name),
        );
        const [forC, forD, plain] = ["ForC", "ForD", "Plain"].map((name) => boxNamed(scene, "group", name));
        // Without the source's type, nothing tells which group the engine picks: no edge, even for a primitive copy
        for (const caller of [main, shortcutGroup]) {
            for (const called of [forC, forD, plain]) {
                assert.deepStrictEqual(edgesBetween(scene, caller, called), []);
            }
        }
        // With it, only the groups whose first source has that type
        assert.deepStrictEqual(edgesBetween(scene, typedGroup, forC), []);
        assert.deepStrictEqual(edgesBetween(scene, typedGroup, plain), []);
        assert.strictEqual(scene.edges.length, 1);
        assert.deepStrictEqual(
            edgesBetween(scene, typedGroup, forD).map((edge) => edge.style),
            ["dashed"],
        );
        assertWellFormed(scene);
    });

    test("lists each group's inputs and gives no implicit call to a rule with a transform or a dependent", async () => {
        const copy = {
            name: "a",
            source: [{ context: "src", element: "a", variable: "a" }],
            target: [{ context: "tgt", element: "a", variable: "b", transform: "copy", parameter: [{ valueId: "a" }] }],
        };
        const scene = await buildOverview(
            map({ group: [group("Main", [copy]), group("ForTypes", [], { typeMode: "types" })] }),
        );

        assert.deepStrictEqual(scene.edges, []);
        assert.deepStrictEqual(boxNamed(scene, "group", "Main").lines, ["source src : A", "target tgt : B"]);
    });
});

const src = (element: string, more: Record<string, unknown> = {}) => ({ context: "src", element, ...more });
const tgt = (element: string, more: Record<string, unknown> = {}) => ({
    context: "tgt",
    contextType: "variable",
    element,
    ...more,
});

/** A map of one group `Main(source src : A, target tgt : B)` with these rules, and a group `Child`. */
function mainWith(...rules: unknown[]): StructureMapJson {
    return map({ group: [group("Main", rules), group("Child")] });
}

suite("MapDiagram group diagram", () => {
    test("joins a source path to the rule and the rule to a target path", async () => {
        const rule = {
            name: "setId",
            source: [src("name", { variable: "n" })],
            target: [tgt("identifier", { transform: "copy", parameter: [{ valueId: "n" }] })],
        };
        const scene = await groupDiagram(mainWith(rule), "Main");

        const source = boxNamed(scene, "source", "src : A");
        const target = boxNamed(scene, "target", "tgt : B");
        const copy = boxNamed(scene, "rule", "copy");
        assert.deepStrictEqual(source.reference, { group: "Main" });
        assert.deepStrictEqual(copy.reference, { group: "Main", rule: "setId" });
        assert.deepStrictEqual(source.lines, ["src.name"]);
        assert.deepStrictEqual(target.lines, ["tgt.identifier"]);
        // `src.name as n`: the box n stands for src.name and feeds the rule, clickable to the rule
        const n = boxNamed(scene, "variable", "n");
        assert.deepStrictEqual(n.reference, { group: "Main", rule: "setId" });
        assert.deepStrictEqual(n.lines, ["= src.name"]);
        assert.strictEqual(edgesJoining(scene, portOf(source, "src.name", "east"), portOf(n, "n", "west")).length, 1);
        assert.strictEqual(edgesJoining(scene, portOf(n, "n", "east"), portOf(copy, "", "west")).length, 1);
        assert.strictEqual(
            edgesJoining(scene, portOf(copy, "", "east"), portOf(target, "tgt.identifier", "west")).length,
            1,
        );
        assert.strictEqual(scene.edges.length, 3);
        assertWellFormed(scene);
    });

    test("draws one box per target, its sources on the first, each box to its own target", async () => {
        const rule = {
            name: "two",
            source: [src("a"), { context: "other", element: "b" }],
            target: [
                tgt("x", { transform: "evaluate", parameter: [{ valueString: "1" }] }),
                tgt("y", { transform: "copy", parameter: [{ valueString: "y" }] }),
                { context: "out", element: "z", transform: "copy", parameter: [{ valueString: "z" }] },
            ],
        };
        const structureMap = map({
            group: [
                group("Main", [rule], {
                    input: [
                        { name: "src", mode: "source", type: "A" },
                        { name: "other", mode: "source" },
                        { name: "tgt", mode: "target", type: "B" },
                        { name: "out", mode: "target", type: "C" },
                    ],
                }),
            ],
        });
        const scene = await groupDiagram(structureMap, "Main");

        // One box per target, in the rule's order, each named by its transform and carrying the rule's name
        const boxes = boxesOf(scene, "rule");
        assert.deepStrictEqual(
            boxes.map((box) => box.label),
            ["evaluate", "copy", "copy"],
        );
        for (const box of boxes) {
            assert.strictEqual(box.lines[0], "two");
            assert.deepStrictEqual(box.reference, { group: "Main", rule: "two" });
        }
        const [evaluate, copyY, copyZ] = boxes;
        const [source, other] = [boxNamed(scene, "source", "src : A"), boxNamed(scene, "source", "other")];
        const [target, out] = [boxNamed(scene, "target", "tgt : B"), boxNamed(scene, "target", "out : C")];
        // The rule's sources feed its first transform only
        assert.strictEqual(
            edgesJoining(scene, portOf(source, "src.a", "east"), portOf(evaluate, "", "west")).length,
            1,
        );
        assert.strictEqual(
            edgesJoining(scene, portOf(other, "other.b", "east"), portOf(evaluate, "", "west")).length,
            1,
        );
        assert.strictEqual(edgesBetween(scene, source, copyY).length + edgesBetween(scene, other, copyZ).length, 0);
        assert.strictEqual(
            edgesJoining(scene, portOf(evaluate, "", "east"), portOf(target, "tgt.x", "west")).length,
            1,
        );
        assert.strictEqual(edgesJoining(scene, portOf(copyY, "", "east"), portOf(target, "tgt.y", "west")).length, 1);
        assert.strictEqual(edgesJoining(scene, portOf(copyZ, "", "east"), portOf(out, "out.z", "west")).length, 1);
        assert.strictEqual(scene.edges.length, 5);
        assertWellFormed(scene);
    });

    test("shows the implicit copy shortcut as a copy, without the parser's variable", async () => {
        const shortcut = {
            name: "a",
            source: [src("a", { variable: "vvv" })],
            target: [tgt("a", { variable: "vvv", transform: "create" })],
        };
        const scene = await groupDiagram(mainWith(shortcut), "Main");

        const copy = boxNamed(scene, "rule", "copy");
        assert.strictEqual(boxesOf(scene, "variable").length, 0);
        assert.strictEqual(
            edgesJoining(scene, portOf(boxNamed(scene, "source", "src : A"), "src.a", "east"), portOf(copy, "", "west"))
                .length,
            1,
        );
        assert.strictEqual(
            edgesJoining(scene, portOf(copy, "", "east"), portOf(boxNamed(scene, "target", "tgt : B"), "tgt.a", "west"))
                .length,
            1,
        );
        assert.strictEqual(scene.edges.length, 2);
    });

    test("hangs nested rules off the variables their parent introduced, each in its own scope", async () => {
        const nested = (name: string) => ({
            name,
            source: [{ context: "i", element: "code", variable: "vvv" }],
            target: [{ context: "e", contextType: "variable", element: "code", variable: "vvv", transform: "create" }],
        });
        const parent = (name: string, child: string) => ({
            name,
            source: [src("item", { variable: "i" })],
            target: [tgt("entry", { variable: "e" })],
            rule: [nested(child)],
        });
        const scene = await groupDiagram(
            mainWith(parent("first", "firstCode"), parent("second", "secondCode")),
            "Main",
        );

        for (const [name, child] of [
            ["first", "firstCode"],
            ["second", "secondCode"],
        ]) {
            const rule = scene.boxes.find((box) => box.kind === "rule" && box.reference?.rule === name)!;
            const childRule = scene.boxes.find((box) => box.kind === "rule" && box.reference?.rule === child)!;
            const [i, e] = ["i", "e"].map((variable) =>
                scene.boxes.find(
                    (box) => box.kind === "variable" && box.label === variable && box.reference?.rule === name,
                )!,
            );
            assert.ok(rule && childRule && i && e, `${name} lost a box`);
            const [src_, tgt_] = [boxNamed(scene, "source", "src : A"), boxNamed(scene, "target", "tgt : B")];
            // src.item -> i -> rule -> e -> tgt.entry: each variable stands for the element it names
            assert.strictEqual(edgesJoining(scene, portOf(src_, "src.item", "east"), portOf(i, "i", "west")).length, 1);
            assert.strictEqual(edgesJoining(scene, portOf(i, "i", "east"), portOf(rule, "", "west")).length, 1);
            assert.strictEqual(edgesJoining(scene, portOf(rule, "", "east"), portOf(e, "e", "west")).length, 1);
            assert.strictEqual(
                edgesJoining(scene, portOf(e, "e", "east"), portOf(tgt_, "tgt.entry", "west")).length,
                1,
            );
            assert.deepStrictEqual([i.lines[0], e.lines[0]], ["= src.item", "= tgt.entry"]);
            assert.strictEqual(
                edgesJoining(scene, portOf(i, "i.code", "east"), portOf(childRule, "", "west")).length,
                1,
            );
            assert.strictEqual(
                edgesJoining(scene, portOf(childRule, "", "east"), portOf(e, "e.code", "west")).length,
                1,
            );
            // A target without transform creates its element
            assert.strictEqual(rule.label, "create");
        }
        assertWellFormed(scene);
    });

    test("ends a rule's variables with the rule: a later rule sees the group's input again", async () => {
        const shadowing = { name: "shadowing", source: [src("item", { variable: "i" })] };
        const later = {
            name: "later",
            source: [{ context: "i", element: "other" }],
            target: [tgt("x", { transform: "copy", parameter: [{ valueString: "x" }] })],
        };
        const inputs = [
            { name: "src", mode: "source", type: "A" },
            { name: "i", mode: "source", type: "I" },
            { name: "tgt", mode: "target", type: "B" },
        ];
        const scene = await groupDiagram(
            map({ group: [group("Main", [shadowing, later], { input: inputs })] }),
            "Main",
        );

        const laterBox = boxNamed(scene, "rule", "copy");
        assert.strictEqual(
            edgesJoining(
                scene,
                portOf(boxNamed(scene, "source", "i : I"), "i.other", "east"),
                portOf(laterBox, "", "west"),
            ).length,
            1,
        );
        assert.deepStrictEqual(boxNamed(scene, "variable", "i").lines, ["= src.item", '"shadowing"']);
    });

    test("draws a group call box per dependent, greyed when the group is imported", async () => {
        const rule = {
            name: "calls",
            source: [src("item", { variable: "i" })],
            target: [tgt("entry", { variable: "e" })],
            dependent: [
                { name: "Child", variable: ["i", "e"] },
                { name: "Elsewhere", variable: ["i"] },
            ],
        };
        const scene = await groupDiagram(mainWith(rule), "Main");

        const rule_ = boxNamed(scene, "rule", "create");
        const child = boxNamed(scene, "call", "Child");
        const elsewhere = boxNamed(scene, "call", "Elsewhere");
        assert.deepStrictEqual(child.lines, ["(i, e)"]);
        assert.deepStrictEqual(child.reference, { group: "Child" });
        assert.strictEqual(child.greyed, false);
        assert.strictEqual(elsewhere.greyed, true);
        assert.strictEqual(elsewhere.reference, undefined);
        assert.deepStrictEqual(
            edgesBetween(scene, rule_, child).map((edge) => edge.style),
            ["solid"],
        );
        assert.deepStrictEqual(
            edgesBetween(scene, rule_, elsewhere).map((edge) => edge.style),
            ["greyed"],
        );
        assertWellFormed(scene);
    });

    test("joins the call to the target it passes, which the called group fills", async () => {
        // src as s where (…) then Child(s, tgt)
        const rule = {
            name: "r",
            source: [{ context: "src", variable: "s", condition: "x" }],
            dependent: [{ name: "Child", variable: ["s", "tgt"] }],
        };
        const scene = await groupDiagram(mainWith(rule), "Main");

        const then = boxNamed(scene, "rule", "then");
        const child = boxNamed(scene, "call", "Child");
        // The source reaches the call through the rule, which carries its where
        assert.strictEqual(edgesBetween(scene, then, child).length, 1);
        assert.strictEqual(edgesBetween(scene, boxNamed(scene, "variable", "s"), child).length, 0);
        assert.strictEqual(
            edgesJoining(scene, portOf(child, "", "east"), portOf(boxNamed(scene, "target", "tgt : B"), "tgt", "west"))
                .length,
            1,
        );
        assertWellFormed(scene);
    });

    test("feeds a call from the variables its rule makes, and lets the call fill the element of a target one", async () => {
        // src.code as c -> (%c.substring(0, 3)) as etab, tgt.partOf as hopital then Child(etab, hopital)
        const rule = {
            name: "hopital",
            source: [src("code", { variable: "c" })],
            target: [
                { variable: "etab", transform: "evaluate", parameter: [{ valueString: "%c.substring(0, 3)" }] },
                tgt("partOf", { variable: "hopital" }),
            ],
            dependent: [{ name: "Child", variable: ["etab", "hopital"] }],
        };
        const scene = await groupDiagram(mainWith(rule), "Main");

        const child = boxNamed(scene, "call", "Child");
        const [etab, hopital] = [boxNamed(scene, "variable", "etab"), boxNamed(scene, "variable", "hopital")];
        const partOf = portOf(boxNamed(scene, "target", "tgt : B"), "tgt.partOf", "west");
        // etab -> Child, and create -> hopital -> Child: the rule makes hopital, Child fills it by reference
        assert.strictEqual(edgesJoining(scene, portOf(etab, "etab", "east"), portOf(child, "", "west")).length, 1);
        assert.strictEqual(
            edgesJoining(
                scene,
                portOf(boxNamed(scene, "rule", "create"), "", "east"),
                portOf(hopital, "hopital", "west"),
            ).length,
            1,
        );
        assert.strictEqual(
            edgesJoining(scene, portOf(hopital, "hopital", "east"), portOf(child, "", "west")).length,
            1,
        );
        // Child -> tgt.partOf: once filled, hopital is tgt.partOf
        assert.strictEqual(edgesJoining(scene, portOf(child, "", "east"), partOf).length, 1);
        assert.strictEqual(edgesBetween(scene, child, hopital).length, 0);
        assert.strictEqual(scene.edges.filter((edge) => edge.to === partOf.id).length, 1);
        // The call reads only what the rule makes: no rule box leads to it
        for (const step of boxesOf(scene, "rule")) {
            assert.strictEqual(edgesBetween(scene, step, child).length, 0, step.label);
        }
        assertWellFormed(scene);
    });

    test("annotates the first transform with the rule's where, check and log, and each with its parameters", async () => {
        const rule = {
            name: "guarded",
            source: [src("a", { variable: "a", condition: "a.exists()", check: "a.count() = 1", logMessage: "a" })],
            target: [
                tgt("x", { transform: "copy", parameter: [{ valueId: "a" }] }),
                tgt("y", { transform: "truncate", parameter: [{ valueId: "a" }, { valueInteger: 3 }] }),
            ],
        };
        const scene = await groupDiagram(mainWith(rule), "Main");

        assert.deepStrictEqual(boxNamed(scene, "rule", "copy").lines, [
            "guarded",
            "where a.exists()",
            "check a.count() = 1",
            "log a",
            "copy(a)",
        ]);
        assert.deepStrictEqual(boxNamed(scene, "rule", "truncate").lines, ["guarded", "truncate(a, 3)"]);
    });

    test("joins a variable a parameter names to its transform, so a rule's targets chain", async () => {
        // srcGender -> translate(srcGender, …) as genderCode, ref.reference = append('Concept/', genderCode) "ref"
        const rule = {
            name: "refConcept",
            source: [src("gender", { variable: "srcGender" })],
            target: [tgt("code", { variable: "ref", transform: "create", parameter: [{ valueString: "Reference" }] })],
            rule: [
                {
                    name: "ref",
                    source: [{ context: "srcGender" }],
                    target: [
                        {
                            variable: "genderCode",
                            transform: "translate",
                            parameter: [{ valueId: "srcGender" }, { valueString: "cm" }, { valueString: "code" }],
                        },
                        {
                            context: "ref",
                            element: "reference",
                            transform: "append",
                            parameter: [{ valueString: "Concept/" }, { valueId: "genderCode" }],
                        },
                    ],
                },
            ],
        };
        const scene = await groupDiagram(mainWith(rule), "Main");

        const [srcGender, genderCode, ref] = ["srcGender", "genderCode", "ref"].map((name) =>
            boxNamed(scene, "variable", name),
        );
        const [translate, append] = [boxNamed(scene, "rule", "translate"), boxNamed(scene, "rule", "append")];
        // srcGender -> translate -> genderCode -> append -> ref.reference
        assert.strictEqual(
            edgesJoining(scene, portOf(srcGender, "srcGender", "east"), portOf(translate, "", "west")).length,
            1,
        );
        assert.strictEqual(
            edgesJoining(scene, portOf(translate, "", "east"), portOf(genderCode, "genderCode", "west")).length,
            1,
        );
        assert.strictEqual(
            edgesJoining(scene, portOf(genderCode, "genderCode", "east"), portOf(append, "", "west")).length,
            1,
        );
        assert.strictEqual(
            edgesJoining(scene, portOf(append, "", "east"), portOf(ref, "ref.reference", "west")).length,
            1,
        );
        // append takes nothing from the rule's source but what its parameters name
        assert.strictEqual(edgesBetween(scene, srcGender, append).length, 0);
        assertWellFormed(scene);
    });

    test("gives a rule that only names its source no box of its own, and draws a target without context as its variable", async () => {
        const rule = {
            name: "loop",
            source: [src("item", { variable: "i" })],
            rule: [
                {
                    name: "make",
                    source: [{ context: "i" }],
                    target: [
                        {
                            contextType: "variable",
                            variable: "c",
                            transform: "create",
                            parameter: [{ valueString: "Coding" }],
                        },
                    ],
                },
            ],
        };
        const scene = await groupDiagram(mainWith(rule), "Main");

        // `src.item as i then { … } "loop"`: the box i carries the rule's name, there is no "then" box
        assert.deepStrictEqual(
            boxesOf(scene, "rule").map((box) => box.label),
            ["create"],
        );
        const make = boxNamed(scene, "rule", "create");
        const i = boxNamed(scene, "variable", "i");
        assert.deepStrictEqual(i.lines, ["= src.item", '"loop"']);
        assert.deepStrictEqual(i.reference, { group: "Main", rule: "loop" });
        assert.strictEqual(
            edgesJoining(
                scene,
                portOf(boxNamed(scene, "source", "src : A"), "src.item", "east"),
                portOf(i, "i", "west"),
            ).length,
            1,
        );
        // A whole variable is its own port
        assert.strictEqual(edgesJoining(scene, portOf(i, "i", "east"), portOf(make, "", "west")).length, 1);
        assert.strictEqual(
            edgesJoining(scene, portOf(make, "", "east"), portOf(boxNamed(scene, "variable", "c"), "c", "west")).length,
            1,
        );
        assertWellFormed(scene);
    });

    test("names a target variable after the element it creates, between the rule and that element", async () => {
        // tgt.code = create('Reference') as ref then { … ref.reference = … }
        const rule = {
            name: "refConcept",
            source: [{ context: "src" }],
            target: [tgt("code", { variable: "ref", transform: "create", parameter: [{ valueString: "Reference" }] })],
            rule: [
                {
                    name: "ref",
                    source: [{ context: "src" }],
                    target: [
                        { context: "ref", element: "reference", transform: "copy", parameter: [{ valueString: "x" }] },
                    ],
                },
            ],
        };
        const scene = await groupDiagram(mainWith(rule), "Main");

        const create = boxNamed(scene, "rule", "create");
        const ref = boxNamed(scene, "variable", "ref");
        const target = boxNamed(scene, "target", "tgt : B");
        assert.deepStrictEqual(ref.lines, ["= tgt.code", "ref.reference"]);
        assert.strictEqual(edgesJoining(scene, portOf(create, "", "east"), portOf(ref, "ref", "west")).length, 1);
        assert.strictEqual(
            edgesJoining(scene, portOf(ref, "ref", "east"), portOf(target, "tgt.code", "west")).length,
            1,
        );
        // The rule no longer points at tgt.code itself: ref is tgt.code
        assert.strictEqual(edgesBetween(scene, create, target).length, 0);
        assert.strictEqual(
            edgesJoining(
                scene,
                portOf(boxNamed(scene, "rule", "copy"), "", "east"),
                portOf(ref, "ref.reference", "west"),
            ).length,
            1,
        );
        assertWellFormed(scene);
    });

    test("still draws a rule whose context names no variable in scope, without its edge", async () => {
        const stray = {
            name: "stray",
            source: [{ context: "nowhere", element: "a" }],
            target: [tgt("a", { transform: "copy", parameter: [{ valueId: "nowhere" }] })],
        };
        const scene = await groupDiagram(mainWith(stray), "Main");

        assert.deepStrictEqual(
            edgesBetween(scene, boxNamed(scene, "rule", "copy"), boxNamed(scene, "target", "tgt : B")).length,
            1,
        );
        assert.strictEqual(scene.edges.length, 1);
    });

    test("aligns the source inputs on the left edge and the target inputs on the right edge, unused ones included", async () => {
        const inputs = [
            { name: "a", mode: "source", type: "A" },
            { name: "longerSourceName", mode: "source", type: "B" },
            { name: "unread", mode: "source" },
            { name: "x", mode: "target", type: "X" },
            { name: "readBack", mode: "target", type: "Y" },
            { name: "unfilled", mode: "target" },
        ];
        const rules = [
            { name: "direct", source: [{ context: "a", element: "p" }], target: [{ context: "x", element: "p" }] },
            {
                name: "chained",
                source: [{ context: "longerSourceName", element: "q", variable: "q" }],
                target: [
                    { variable: "v", transform: "copy", parameter: [{ valueId: "q" }] },
                    { context: "x", element: "q", transform: "copy", parameter: [{ valueId: "v" }] },
                ],
            },
            // A rule that reads a target back: the target still sits in the right column
            { name: "back", source: [{ context: "readBack", element: "z" }], target: [{ context: "x", element: "z" }] },
            { name: "fill", source: [{ context: "a", element: "r" }], target: [{ context: "readBack", element: "z" }] },
        ];
        const scene = await groupDiagram(map({ group: [{ name: "Main", input: inputs, rule: rules }] }), "Main");

        assert.strictEqual(boxesOf(scene, "source").length, 3);
        assert.strictEqual(boxesOf(scene, "target").length, 3);
        assertInputColumns(scene);
        assertWellFormed(scene);
    });

    test("keeps no room for a target column in a group without target inputs", async () => {
        const inputs = [{ name: "src", mode: "source" }];
        const rules = [{ name: "loop", source: [{ context: "src", element: "a", variable: "a" }] }];
        const scene = await groupDiagram(map({ group: [{ name: "Main", input: inputs, rule: rules }] }), "Main");

        assert.deepStrictEqual(boxesOf(scene, "target"), []);
        // The scene ends at its rightmost box, past the padding elkjs keeps on each side
        const right = Math.max(...scene.boxes.map((box) => box.x + box.width));
        assert.ok(scene.width - right <= 12 + 0.5, `${scene.width - right} px kept on the right`);
        assertInputColumns(scene);
        assertWellFormed(scene);
    });

    test("orders an input column to cross fewest edges, not as the inputs are declared", async () => {
        const inputs = [
            { name: "a", mode: "source" },
            { name: "b", mode: "source" },
            { name: "x", mode: "target" },
            { name: "y", mode: "target" },
        ];
        // a feeds y and b feeds x: in declaration order on both sides, the two edges would cross
        const rules = [
            { name: "ay", source: [{ context: "a", element: "p" }], target: [{ context: "y", element: "p" }] },
            { name: "bx", source: [{ context: "b", element: "q" }], target: [{ context: "x", element: "q" }] },
        ];
        const scene = await groupDiagram(map({ group: [{ name: "Main", input: inputs, rule: rules }] }), "Main");

        const order = (kind: "source" | "target") =>
            boxesOf(scene, kind)
                .sort((first, second) => first.y - second.y)
                .map((box) => box.label);
        assert.notDeepStrictEqual([...order("source"), ...order("target")], ["a", "b", "x", "y"]);
        assert.strictEqual(crossingsOf(scene), 0);
        assertInputColumns(scene);
        assertWellFormed(scene);
    });

    test("has no diagram for a group the map does not have", async () => {
        assert.strictEqual(await buildGroupDiagram(mainWith(), "Nope"), undefined);
    });
});

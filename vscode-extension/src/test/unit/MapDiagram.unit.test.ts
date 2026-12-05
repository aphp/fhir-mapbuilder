/**
 * Unit suite for `src/MapDiagram.ts` (#313), on small hand-written StructureMaps: StructureMap JSON in, laid-out
 * scene out, through elkjs. It checks properties of the scene, never exact coordinates.
 */
import * as assert from "assert";
import { buildOverview } from "../../MapDiagram";
import type { StructureMapJson } from "../../ValidationServer";
import { assertWellFormed, boxNamed, edgesBetween } from "./_scene";

function map(body: Record<string, unknown>): StructureMapJson {
    return { resourceType: "StructureMap", name: "Test", ...body };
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

    test("dashes the implicit calls a rule makes to the <<types>> groups", async () => {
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
        // Without the source's type, the engine may pick any <<types>> group
        for (const caller of [main, shortcutGroup]) {
            assert.deepStrictEqual(
                edgesBetween(scene, caller, forC).map((edge) => edge.style),
                ["dashed"],
            );
            assert.deepStrictEqual(
                edgesBetween(scene, caller, forD).map((edge) => edge.style),
                ["dashed"],
            );
            assert.deepStrictEqual(edgesBetween(scene, caller, plain), []);
        }
        // With it, only the groups whose first source has that type
        assert.deepStrictEqual(edgesBetween(scene, typedGroup, forC), []);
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

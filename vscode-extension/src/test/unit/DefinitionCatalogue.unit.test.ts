/**
 * Unit suite for `src/core/DefinitionCatalogue.ts` (#405): packages in memory, no `vscode`. What the catalogue knows is
 * read as completion reads it, by asking for the elements of an input.
 */
import * as assert from "assert";
import { DefinitionCatalogue, type PackageStore } from "../../core/DefinitionCatalogue";

type Element = { path?: string; max?: string | number };

const CORE = "hl7.fhir.r4.core#4.0.1";
const PATIENT = "http://hl7/Patient";

function definition(url: string, ...elements: (string | Element)[]): string {
    const element = elements.map((e) => (typeof e === "string" ? { path: e, max: "1" } : e));
    return JSON.stringify({ url, type: "Any", snapshot: { element } });
}

/** Packages in memory, by `id#version`: those of the cache, and those a registry has. */
class MemoryStore implements PackageStore {
    readonly fetched: string[] = [];
    readonly broken = new Set<string>();
    /** What a registry waits for before it answers. */
    registryAnswers: Promise<void> = Promise.resolve();

    constructor(
        readonly cache: Record<string, string[]>,
        readonly registry: Record<string, string[]> = {},
    ) {}

    async versions(packageId: string): Promise<string[]> {
        return Object.keys(this.cache)
            .filter((key) => key.startsWith(`${packageId}#`))
            .map((key) => key.slice(packageId.length + 1));
    }

    async fetch(packageId: string, version: string): Promise<boolean> {
        const key = `${packageId}#${version}`;
        this.fetched.push(key);
        await this.registryAnswers;
        if (this.registry[key]) {
            this.cache[key] = this.registry[key];
        }
        return key in this.registry;
    }

    async readDefinitions(packageId: string, version: string, visit: (content: string) => void): Promise<void> {
        const key = `${packageId}#${version}`;
        if (this.broken.has(key)) {
            throw new Error("EIO");
        }
        this.cache[key].forEach(visit);
    }
}

suite("DefinitionCatalogue", () => {
    let logs: string[];
    let failures: string[];

    setup(() => {
        logs = [];
        failures = [];
    });

    function catalogueOf(store: PackageStore): DefinitionCatalogue {
        return new DefinitionCatalogue(store, {
            configurationUnreadable: (error) => logs.push(`${error}`),
            packageFailed: (packageKey) => failures.push(packageKey),
        });
    }

    /** What the catalogue answers for a source of the structure `url`. */
    function ask(catalogue: DefinitionCatalogue, url: string) {
        const map = `uses "${url}" alias Any as source\ngroup main(source src : Any) {\n  src.`;
        return catalogue.elementsAt(map, map.length);
    }

    /** Lets the packages fetched in the background arrive. */
    function settle(): Promise<void> {
        return new Promise((resolve) => setImmediate(resolve));
    }

    suite("the elements of an input", () => {
        async function elementsOf(...elements: (string | Element)[]): Promise<readonly string[]> {
            const catalogue = catalogueOf(new MemoryStore({ [CORE]: [definition(PATIENT, ...elements)] }));
            await catalogue.update(undefined);
            return ask(catalogue, PATIENT).elements;
        }

        test("are the first level of the definition, in its order", async () => {
            assert.deepStrictEqual(
                await elementsOf("Patient", "Patient.name", "Patient.name.given", "Patient.gender"),
                ["name", "gender"],
            );
        });

        test("leave out those that are not allowed, and those whose cardinality is unknown", async () => {
            const elements = [
                { path: "Patient.a", max: "0" },
                { path: "Patient.b", max: 0 },
                { path: "Patient.c" },
                { max: "1" },
                { path: "Patient.d", max: 3 },
                { path: "Patient.e", max: "*" },
            ];
            assert.deepStrictEqual(await elementsOf(...elements), ["d", "e"]);
        });

        test("name a choice without its suffix, and a slice once", async () => {
            assert.deepStrictEqual(await elementsOf("Patient.value[x]", "Patient.name", "Patient.name"), [
                "value",
                "name",
            ]);
        });

        test("are asked with a dot after the name of an input", async () => {
            const catalogue = catalogueOf(new MemoryStore({ [CORE]: [definition(PATIENT, "Patient.name")] }));
            await catalogue.update(undefined);
            const map = `uses "${PATIENT}" alias Any as source\ngroup main(source src : Any) {\n  src.name other.`;
            const at = (typed: string) => catalogue.elementsAt(map, map.indexOf(typed) + typed.length);
            assert.deepStrictEqual(at("  src."), { elements: ["name"], buildNeeded: false });
            assert.deepStrictEqual(at("  src"), { elements: [], buildNeeded: false });
            assert.deepStrictEqual(at(" other."), { elements: [], buildNeeded: false });
        });

        test("need a build when the definition is an unknown one of the project", async () => {
            const catalogue = catalogueOf(new MemoryStore({ [CORE]: [] }));
            await catalogue.update("canonical: http://acme/ig\n");
            assert.deepStrictEqual(ask(catalogue, "http://acme/ig/Foo"), { elements: [], buildNeeded: true });
            assert.deepStrictEqual(ask(catalogue, "http://elsewhere/Bar"), { elements: [], buildNeeded: false });
        });
    });

    suite("the packages of the project", () => {
        /** The packages asked for with this configuration, when the cache is empty. */
        async function packagesOf(configuration: string | undefined): Promise<string[]> {
            const store = new MemoryStore({});
            await catalogueOf(store).update(configuration);
            return store.fetched;
        }

        test("are the R4 core package without a configuration", async () => {
            assert.deepStrictEqual(await packagesOf(undefined), [CORE]);
        });

        test("are its dependencies, its own package and the core package", async () => {
            const configuration = [
                "id: acme.ig",
                "fhirVersion: 4.0.1",
                "dependencies:",
                "  pkg.a: 1.2.3",
                "  pkg.b: 2",
                "  pkg.without.version:",
                "  pkg.d:",
                "    version: 3.4.5",
            ].join("\n");
            assert.deepStrictEqual(await packagesOf(configuration), [
                "pkg.a#1.2.3",
                "pkg.b#2",
                "pkg.d#3.4.5",
                "acme.ig#dev",
                CORE,
            ]);
        });

        const coreOf: [string, string][] = [
            ["4.0.1", CORE],
            ["'#4.0.1'", CORE],
            ["4.1.0", "hl7.fhir.r4b.core#4.1.0"],
            ["4.3.0", "hl7.fhir.r4b.core#4.3.0"],
            ["5.0.0", "hl7.fhir.r5.core#5.0.0"],
            ["[foo, 5.0.0, 4.0.1]", "hl7.fhir.r5.core#5.0.0"],
            ["not-a-version", CORE],
        ];
        coreOf.forEach(([fhirVersion, core]) =>
            test(`have the core package ${core} for the FHIR version ${fhirVersion}`, async () => {
                assert.deepStrictEqual(await packagesOf(`fhirVersion: ${fhirVersion}\n`), [core]);
            }),
        );

        test("are read in the highest version of the cache that a range allows", async () => {
            const store = new MemoryStore({
                [CORE]: [],
                "acme.core#1.2.3": [definition("http://acme/Old", "Any.a")],
                "acme.core#1.2.10": [definition("http://acme/New", "Any.a")],
                "acme.core#1.3.0": [definition("http://acme/Other", "Any.a")],
            });
            const catalogue = catalogueOf(store);
            await catalogue.update("dependencies:\n  acme.core: 1.2.x\n");
            assert.deepStrictEqual(ask(catalogue, "http://acme/New").elements, ["a"]);
            assert.deepStrictEqual(ask(catalogue, "http://acme/Old").elements, []);
            assert.deepStrictEqual(store.fetched, []);
        });

        test("are asked for by their range when the cache has no version for it", async () => {
            assert.deepStrictEqual(await packagesOf("dependencies:\n  acme.core: 9.9.x\n"), ["acme.core#9.9.x", CORE]);
        });
    });

    suite("an update", () => {
        test("does not make the packages grow, with or without dependencies in the configuration", async () => {
            for (const configuration of ["id: acme.ig\n", "id: acme.ig\ndependencies:\n  pkg.a: 1.0.0\n", undefined]) {
                const store = new MemoryStore({});
                const catalogue = catalogueOf(store);
                await catalogue.update(configuration);
                const once = store.fetched.splice(0);
                await catalogue.update(configuration);
                await catalogue.update(configuration);
                assert.deepStrictEqual(store.fetched, [...once, ...once]);
            }
        });

        test("forgets a dependency that is no longer in the configuration", async () => {
            const catalogue = catalogueOf(
                new MemoryStore({ [CORE]: [], "pkg.a#1.0.0": [definition("http://a/A", "A.a")] }),
            );
            await catalogue.update("canonical: http://acme\ndependencies:\n  pkg.a: 1.0.0\n");
            assert.deepStrictEqual(ask(catalogue, "http://a/A").elements, ["a"]);
            await catalogue.update("canonical: http://acme\n");
            assert.deepStrictEqual(ask(catalogue, "http://a/A").elements, []);
        });

        ["dependencies: [", "", undefined].forEach((unreadable) =>
            test(`keeps the last project known when the configuration is ${JSON.stringify(unreadable)}`, async () => {
                const catalogue = catalogueOf(
                    new MemoryStore({ [CORE]: [], "pkg.a#1.0.0": [definition("http://a/A", "A.a")] }),
                );
                await catalogue.update("canonical: http://acme\ndependencies:\n  pkg.a: 1.0.0\n");
                await catalogue.update(unreadable);
                assert.deepStrictEqual(ask(catalogue, "http://a/A").elements, ["a"]);
                assert.strictEqual(ask(catalogue, "http://elsewhere/B").buildNeeded, false);
                assert.strictEqual(logs.length, unreadable === undefined ? 0 : 1);
            }),
        );

        test("skips a definition that cannot be read, not the others of its package", async () => {
            const catalogue = catalogueOf(
                new MemoryStore({
                    [CORE]: ["{ not json", '{"url":"http://a/A"}', definition(PATIENT, "Patient.name")],
                }),
            );
            await catalogue.update(undefined);
            assert.deepStrictEqual(ask(catalogue, PATIENT).elements, ["name"]);
            assert.deepStrictEqual(failures, []);
        });

        test("reports a package that cannot be read, in the version chosen, and loads the others", async () => {
            const store = new MemoryStore({ [CORE]: [definition(PATIENT, "Patient.name")], "pkg.a#1.0.4": [] });
            store.broken.add("pkg.a#1.0.4");
            const catalogue = catalogueOf(store);
            await catalogue.update("dependencies:\n  pkg.a: 1.0.x\n");
            assert.deepStrictEqual(failures, ["pkg.a#1.0.4"]);
            assert.deepStrictEqual(ask(catalogue, PATIENT).elements, ["name"]);
        });

        test("does not wait for a package to fetch, which joins the others once there", async () => {
            const store = new MemoryStore(
                { [CORE]: [definition(PATIENT, "Patient.name")] },
                { "pkg.a#1.0.0": [definition("http://a/A", "A.a")] },
            );
            let answer: () => void = () => {};
            store.registryAnswers = new Promise((resolve) => (answer = resolve));
            const catalogue = catalogueOf(store);

            await catalogue.update("dependencies:\n  pkg.a: 1.0.0\n");
            assert.deepStrictEqual(ask(catalogue, PATIENT).elements, ["name"]);
            assert.deepStrictEqual(ask(catalogue, "http://a/A").elements, []);

            answer();
            await settle();
            assert.deepStrictEqual(ask(catalogue, "http://a/A").elements, ["a"]);
            assert.deepStrictEqual(ask(catalogue, PATIENT).elements, ["name"]);
        });
    });
});

/**
 * Unit suite for `src/FhirDefinition.ts` (spec #143, ticket #146) — out-of-host,
 * `vscode` stubbed by `_setup.ts`. Target: >= 80 % line coverage.
 *
 * couverture: FhirDefinition.ts lines 80-81 (`return null` inside the
 * fhirVersion `.map`) are unreachable — the regex `/^#?(\S*)/` matches every
 * string, so `versionMatch` is never falsy.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import fs from "fs";
import os from "os";
import path from "path";
import axios from "axios";
import * as tar from "tar";
import type { OutputChannel } from "vscode";
import { FhirDefinition } from "../../FhirDefinition";
import { FileType, Uri, window, workspace } from "./vscode.mock";
import { makeLogger, priv, standardTeardown } from "./_helpers";

function encode(text: string): Uint8Array {
    return new TextEncoder().encode(text);
}

suite("FhirDefinition", () => {
    let logger: OutputChannel;
    let def: FhirDefinition;

    setup(() => {
        logger = makeLogger();
        sinon.stub(console, "error");
        def = new FhirDefinition(logger);
    });

    teardown(standardTeardown);

    test("constructor wires a sushi-config watcher", () => {
        assert.ok(def.fsWatcher);
        assert.strictEqual(typeof def.fsWatcher.dispose, "function");
    });

    suite("buildElementsFromSnapshot", () => {
        test("returns [] for no elements", () => {
            assert.deepStrictEqual(def.buildElementsFromSnapshot([]), []);
        });

        test("adds a top-level element with its types", () => {
            const tree = def.buildElementsFromSnapshot([
                { path: "Patient.name", max: "1", type: [{ code: "HumanName" }] },
            ]);
            assert.deepStrictEqual(tree, [{ path: "name", types: ["HumanName"], children: [] }]);
        });

        test("nests a child under an existing parent", () => {
            const tree = def.buildElementsFromSnapshot([
                { path: "Patient.name", max: "1", type: [{ code: "HumanName" }] },
                { path: "Patient.name.given", max: "*", type: [{ code: "string" }] },
            ]);
            assert.strictEqual(tree[0].children[0].path, "given");
        });

        test("skips elements whose max is 0 (string or number)", () => {
            const tree = def.buildElementsFromSnapshot([
                { path: "Patient.a", max: "0", type: [] },
                { path: "Patient.b", max: 0, type: [] },
            ]);
            assert.deepStrictEqual(tree, []);
        });

        test("keeps elements whose max is a positive number and strips the [x] suffix", () => {
            const tree = def.buildElementsFromSnapshot([
                { path: "Patient.value[x]", max: 3, type: [{ code: "Quantity" }] },
            ]);
            assert.strictEqual(tree[0].path, "value");
        });

        test("ignores elements with no path and defaults missing types to []", () => {
            const tree = def.buildElementsFromSnapshot([{ max: "1" }, { path: "Patient.gender", max: "1" }]);
            assert.deepStrictEqual(tree, [{ path: "gender", types: [], children: [] }]);
        });
    });

    suite("resolvePatchVersion", () => {
        test("returns the highest cached version matching the range", async () => {
            workspace.fs.readDirectory = () =>
                Promise.resolve([
                    ["hl7.fhir.r4.core#4.0.1", FileType.Directory],
                    ["hl7.fhir.r4.core#4.0.5", FileType.Directory],
                    ["other#1.0.0", FileType.Directory],
                    ["loose-file", FileType.File],
                ]);

            const resolved = await priv(def).resolvePatchVersion("hl7.fhir.r4.core", "4.0.x");
            assert.strictEqual(resolved, "4.0.5");
        });

        test("falls back to the requested version when nothing matches", async () => {
            workspace.fs.readDirectory = () => Promise.resolve([]);
            const resolved = await priv(def).resolvePatchVersion("pkg", "9.9.x");
            assert.strictEqual(resolved, "9.9.x");
        });
    });

    suite("getPackagesRegistry", () => {
        test("returns the two official registries when there is no fhir-settings.json", async () => {
            sinon.stub(fs, "existsSync").returns(false);
            const registries = (await priv(def).getPackagesRegistry()) as string[];
            assert.deepStrictEqual(registries, ["http://packages.fhir.org/", "http://packages2.fhir.org/"]);
        });

        test("appends server urls from fhir-settings.json", async () => {
            sinon.stub(fs, "existsSync").returns(true);
            workspace.fs.readFile = () => Promise.resolve(encode("servers:\n  - url: http://s1\n  - url: http://s2\n"));
            const registries = (await priv(def).getPackagesRegistry()) as string[];
            assert.deepStrictEqual(registries.slice(2), ["http://s1", "http://s2"]);
        });
    });

    suite("updateFhirEntities", () => {
        setup(() => {
            sinon.stub(priv(def), "getPackagesRegistry").resolves(["http://p"]);
            sinon.stub(priv(def), "makeItemsFromDependencies").resolves(new Map());
        });

        test("throws when there is no cache folder and it cannot be created", async () => {
            workspace.fs.stat = () => Promise.reject(new Error("nope"));
            sinon.stub(fs, "mkdirSync").throws(new Error("read-only"));
            await assert.rejects(def.updateFhirEntities(), /Couldn't load FHIR definitions/);
        });

        test("defaults to hl7.fhir.r4.core 4.0.1 when there is no sushi-config", async () => {
            workspace.fs.stat = () => Promise.resolve({ type: FileType.File, ctime: 0, mtime: 0, size: 0 });
            workspace.findFiles = () => Promise.resolve([]);

            await def.updateFhirEntities();

            const last = def.parsedDependencies.at(-1);
            assert.deepStrictEqual(last, { packageId: "hl7.fhir.r4.core", version: "4.0.1" });
            assert.strictEqual((priv(def).makeItemsFromDependencies as sinon.SinonStub).called, true);
        });

        async function runWithConfig(yaml: string): Promise<void> {
            workspace.fs.stat = () => Promise.resolve({ type: FileType.File, ctime: 0, mtime: 0, size: 0 });
            workspace.findFiles = () => Promise.resolve([Uri.file("/ws/sushi-config.yaml")]);
            workspace.fs.readFile = () => Promise.resolve(encode(yaml));
            await def.updateFhirEntities();
        }

        test("reads canonical / id / fhirVersion from sushi-config", async () => {
            await runWithConfig("canonical: http://acme/ig\nid: acme.ig\nfhirVersion: 4.0.1\n");
            assert.strictEqual(def.canonicalURL, "http://acme/ig");
            assert.strictEqual(def.igId, "acme.ig");
            assert.strictEqual(def.fhirVersion, "4.0.1");
            assert.ok(def.parsedDependencies.some((d) => d.packageId === "acme.ig" && d.version === "dev"));
        });

        test("selects the r4b core package for a 4.1.x fhirVersion", async () => {
            await runWithConfig("fhirVersion: 4.1.0\n");
            assert.strictEqual(def.parsedDependencies.at(-1)?.packageId, "hl7.fhir.r4b.core");
        });

        test("selects the r5 core package for a 5.x fhirVersion", async () => {
            await runWithConfig("fhirVersion: 5.0.0\n");
            assert.strictEqual(def.parsedDependencies.at(-1)?.packageId, "hl7.fhir.r5.core");
        });

        test("takes the first recognised version from a fhirVersion list", async () => {
            await runWithConfig("fhirVersion:\n  - foo\n  - 4.0.1\n");
            assert.strictEqual(def.fhirVersion, "4.0.1");
        });

        test("falls back to 4.0.1 when no listed version is recognised", async () => {
            await runWithConfig("fhirVersion: not-a-version\n");
            assert.strictEqual(def.parsedDependencies.at(-1)?.version, "4.0.1");
        });

        test("maps string / number / null / object dependency declarations", async () => {
            await runWithConfig(
                "fhirVersion: 4.0.1\ndependencies:\n  pkg.a: 1.2.3\n  pkg.b: 2\n  pkg.c:\n  pkg.d:\n    version: 3.4.5\n",
            );
            const byId = Object.fromEntries(def.parsedDependencies.map((d) => [d.packageId, d.version]));
            assert.strictEqual(byId["pkg.a"], "1.2.3");
            assert.strictEqual(byId["pkg.b"], "2");
            assert.strictEqual(byId["pkg.c"], undefined);
            assert.strictEqual(byId["pkg.d"], "3.4.5");
        });

        test("swallows a sushi-config that cannot be read", async () => {
            workspace.fs.stat = () => Promise.resolve({ type: FileType.File, ctime: 0, mtime: 0, size: 0 });
            workspace.findFiles = () => Promise.resolve([Uri.file("/ws/sushi-config.yaml")]);
            workspace.fs.readFile = () => Promise.reject(new Error("EIO"));

            await def.updateFhirEntities();

            assert.strictEqual(def.parsedDependencies.at(-1)?.packageId, "hl7.fhir.r4.core");
        });
    });

    suite("makeItemsFromDependencies", () => {
        const sd = JSON.stringify({
            url: "http://acme/Patient",
            type: "Patient",
            snapshot: { element: [{ path: "Patient.name", max: "1", type: [{ code: "HumanName" }] }] },
        });

        test("reads StructureDefinition files from an already-cached package", async () => {
            sinon.stub(fs, "existsSync").returns(true);
            workspace.fs.readDirectory = () =>
                Promise.resolve([
                    ["StructureDefinition-patient.json", FileType.File],
                    ["notes.txt", FileType.File],
                    ["sub", FileType.Directory],
                ]);
            workspace.fs.readFile = () => Promise.resolve(encode(sd));

            const entities = await def.makeItemsFromDependencies([{ packageId: "acme.core", version: "1.0.0" }]);

            const item = entities.get("http://acme/Patient");
            assert.ok(item);
            assert.strictEqual(item?.detail, "acme.core");
            assert.strictEqual(item?.type, "Patient");
            assert.strictEqual((item?.elements as unknown[]).length, 1);
        });

        test("resolves a .x version through resolvePatchVersion", async () => {
            const resolve = sinon.stub(priv(def), "resolvePatchVersion").resolves("1.2.9");
            sinon.stub(fs, "existsSync").returns(true);
            workspace.fs.readDirectory = () => Promise.resolve([]);

            await def.makeItemsFromDependencies([{ packageId: "acme.core", version: "1.2.x" }]);

            assert.strictEqual(resolve.calledOnceWithExactly("acme.core", "1.2.x"), true);
        });

        test("ignores an unparseable StructureDefinition without failing the batch", async () => {
            sinon.stub(fs, "existsSync").returns(true);
            workspace.fs.readDirectory = () => Promise.resolve([["StructureDefinition-bad.json", FileType.File]]);
            workspace.fs.readFile = () => Promise.resolve(encode("{ not json"));

            const entities = await def.makeItemsFromDependencies([{ packageId: "acme.core", version: "1.0.0" }]);

            assert.strictEqual(entities.size, 0);
        });

        test("reports a package whose directory cannot be read", async () => {
            const info = sinon.stub(window, "showInformationMessage");
            sinon.stub(fs, "existsSync").returns(true);
            workspace.fs.readDirectory = () => Promise.reject(new Error("ENOENT"));

            const entities = await def.makeItemsFromDependencies([{ packageId: "acme.core", version: "1.0.0" }]);

            assert.strictEqual(entities.size, 0);
            assert.strictEqual(info.called, true);
        });
    });

    // A real cache folder and real archives: only the registries are fake
    suite("a package absent from the cache", () => {
        const ADDRESS_IN_FIRST = "http://packages.fhir.org/acme.core/1.0.0";
        let home: string;
        let get: sinon.SinonStub;

        setup(() => {
            home = fs.mkdtempSync(path.join(os.tmpdir(), "fhir-home-"));
            fs.mkdirSync(path.join(home, ".fhir", "packages"), { recursive: true });
            sinon.stub(os, "homedir").returns(home);
            sinon.stub(console, "log");
            get = sinon.stub(axios, "get").rejects(new Error("404"));
            workspace.fs.readDirectory = async (uri) =>
                fs
                    .readdirSync(uri.fsPath, { withFileTypes: true })
                    .map((entry) => [entry.name, entry.isDirectory() ? FileType.Directory : FileType.File]);
            workspace.fs.readFile = async (uri) => fs.readFileSync(uri.fsPath);
            def = new FhirDefinition(logger);
            def.packagesRegistry = ["http://first/", "http://second"];
        });

        teardown(() => fs.rmSync(home, { recursive: true, force: true }));

        /** Makes a registry answer this address with a package of one StructureDefinition, http://acme/Patient. */
        async function serve(address: string): Promise<void> {
            const src = fs.mkdtempSync(path.join(home, "src-"));
            fs.mkdirSync(path.join(src, "package"));
            fs.writeFileSync(
                path.join(src, "package", "StructureDefinition-patient.json"),
                JSON.stringify({
                    url: "http://acme/Patient",
                    type: "Patient",
                    snapshot: { element: [{ path: "Patient.name", max: "1" }] },
                }),
            );
            const file = path.join(src, "package.tgz");
            await tar.create({ file, cwd: src, gzip: true }, ["package"]);
            get.withArgs(address).resolves({ status: 200, data: fs.readFileSync(file) });
        }

        function asked(): string[] {
            return get.getCalls().map((call) => call.args[0]);
        }

        test("is downloaded, extracted and offered in the same pass", async () => {
            await serve("http://first/acme.core/1.0.0");

            const entities = await def.makeItemsFromDependencies([{ packageId: "acme.core", version: "1.0.0" }]);

            assert.deepStrictEqual(entities.get("http://acme/Patient")?.elements, [
                { path: "name", types: [], children: [] },
            ]);
            assert.deepStrictEqual(asked(), ["http://first/acme.core/1.0.0"]);
            assert.deepStrictEqual(fs.readdirSync(path.join(home, ".fhir")), ["packages"]);
        });

        test("is asked of the next registry only once the previous one has failed", async () => {
            let refuse: (error: Error) => void = () => {};
            get.withArgs("http://first/acme.core/1.0.0").returns(new Promise((_, reject) => (refuse = reject)));
            await serve("http://second/acme.core/1.0.0");

            const pass = def.makeItemsFromDependencies([{ packageId: "acme.core", version: "1.0.0" }]);
            await new Promise(setImmediate);
            assert.deepStrictEqual(asked(), ["http://first/acme.core/1.0.0"]);
            refuse(new Error("timeout"));

            assert.ok((await pass).has("http://acme/Patient"));
            assert.deepStrictEqual(asked(), ["http://first/acme.core/1.0.0", "http://second/acme.core/1.0.0"]);
        });

        test("is logged when no registry has it, and the other packages still load", async () => {
            await serve("http://first/acme.core/1.0.0");

            const entities = await def.makeItemsFromDependencies([
                { packageId: "acme.ig", version: "dev" },
                { packageId: "acme.core", version: "1.0.0" },
            ]);

            assert.deepStrictEqual([...entities.keys()], ["http://acme/Patient"]);
            sinon.assert.calledWithMatch(
                logger.appendLine as sinon.SinonSpy,
                "No registry gave the package acme.ig#dev",
            );
            assert.deepStrictEqual(fs.readdirSync(def.cachePath), ["acme.core#1.0.0"]);
        });

        test("leaves nothing in the cache when its archive cannot be extracted", async () => {
            const info = sinon.stub(window, "showInformationMessage");
            get.withArgs("http://first/acme.core/1.0.0").resolves({ status: 200, data: Buffer.from("<html>") });

            await def.makeItemsFromDependencies([{ packageId: "acme.core", version: "1.0.0" }]);

            assert.strictEqual(info.calledOnce, true);
            assert.deepStrictEqual(fs.readdirSync(path.join(home, ".fhir")), ["packages"]);
            assert.deepStrictEqual(fs.readdirSync(def.cachePath), []);
        });

        test("is offered by two passes that download it at the same time", async () => {
            await serve("http://first/acme.core/1.0.0");
            const dependency = [{ packageId: "acme.core", version: "1.0.0" }];

            const passes = await Promise.all([
                def.makeItemsFromDependencies(dependency),
                def.makeItemsFromDependencies(dependency),
            ]);

            assert.ok(passes.every((entities) => entities.has("http://acme/Patient")));
            assert.strictEqual(asked().length, 2);
        });

        suite("for the project of the workspace", () => {
            setup(() => {
                workspace.fs.stat = async (uri) => {
                    fs.statSync(uri.fsPath);
                    return { type: FileType.Directory, ctime: 0, mtime: 0, size: 0 };
                };
                workspace.findFiles = () => Promise.resolve([Uri.file(path.join(home, "sushi-config.yaml"))]);
                fs.writeFileSync(
                    path.join(home, "sushi-config.yaml"),
                    "id: acme.ig\nfhirVersion: 4.0.1\ndependencies:\n  acme.core: 1.0.0\n",
                );
            });

            async function untilOffered(url: string): Promise<void> {
                while (!def.fhirEntities.has(url)) {
                    await new Promise((resolve) => setTimeout(resolve, 5));
                }
            }

            test("does not hold back the packages of the cache while a registry is silent", async () => {
                const core = path.join(def.cachePath, "hl7.fhir.r4.core#4.0.1", "package");
                fs.mkdirSync(core, { recursive: true });
                fs.writeFileSync(
                    path.join(core, "StructureDefinition-Patient.json"),
                    JSON.stringify({ url: "http://hl7/Patient", type: "Patient", snapshot: { element: [] } }),
                );
                await serve(ADDRESS_IN_FIRST);
                const answer = get(ADDRESS_IN_FIRST);
                let release: () => void = () => {};
                get.withArgs(ADDRESS_IN_FIRST).returns(new Promise((resolve) => (release = () => resolve(answer))));

                await def.updateFhirEntities();
                assert.deepStrictEqual([...def.fhirEntities.keys()], ["http://hl7/Patient"]);

                release();
                await untilOffered("http://acme/Patient");
                assert.ok(def.fhirEntities.has("http://hl7/Patient"));
            });

            test("is downloaded even when the cache folder does not exist yet", async () => {
                fs.rmSync(path.join(home, ".fhir"), { recursive: true });
                await serve(ADDRESS_IN_FIRST);

                await def.updateFhirEntities();

                await untilOffered("http://acme/Patient");
            });
        });
    });
});

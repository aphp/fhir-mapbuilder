/**
 * Unit suite for `src/PackageCache.ts` (#405) — out-of-host, `vscode` stubbed by `_setup.ts`. A real cache folder and
 * real archives: only the registries are fake.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import fs from "fs";
import os from "os";
import path from "path";
import axios from "axios";
import * as tar from "tar";
import type { OutputChannel } from "vscode";
import { PackageCache } from "../../PackageCache";
import { FileType, workspace } from "./vscode.mock";
import { makeLogger, standardTeardown } from "./_helpers";

const FIRST = "http://packages.fhir.org/acme.core/1.0.0";
const SECOND = "http://packages2.fhir.org/acme.core/1.0.0";

suite("PackageCache", () => {
    let home: string;
    let cacheFolder: string;
    let get: sinon.SinonStub;
    let logger: OutputChannel;
    let cache: PackageCache;

    setup(() => {
        home = fs.mkdtempSync(path.join(os.tmpdir(), "fhir-home-"));
        cacheFolder = path.join(home, ".fhir", "packages");
        fs.mkdirSync(cacheFolder, { recursive: true });
        sinon.stub(os, "homedir").returns(home);
        sinon.stub(console, "log");
        sinon.stub(console, "error");
        get = sinon.stub(axios, "get").rejects(new Error("404"));
        workspace.fs.readDirectory = async (uri) =>
            fs
                .readdirSync(uri.fsPath, { withFileTypes: true })
                .map((entry) => [entry.name, entry.isDirectory() ? FileType.Directory : FileType.File]);
        workspace.fs.readFile = async (uri) => fs.readFileSync(uri.fsPath);
        logger = makeLogger();
        cache = new PackageCache(logger);
    });

    teardown(() => {
        standardTeardown();
        fs.rmSync(home, { recursive: true, force: true });
    });

    /** Makes a registry answer this address with a package of one StructureDefinition file, which holds "patient". */
    async function serve(address: string): Promise<void> {
        const src = fs.mkdtempSync(path.join(home, "src-"));
        fs.mkdirSync(path.join(src, "package"));
        fs.writeFileSync(path.join(src, "package", "StructureDefinition-patient.json"), "patient");
        const file = path.join(src, "package.tgz");
        await tar.create({ file, cwd: src, gzip: true }, ["package"]);
        get.withArgs(address).resolves({ status: 200, data: fs.readFileSync(file) });
    }

    function asked(): string[] {
        return get.getCalls().map((call) => call.args[0]);
    }

    async function definitionsOf(packageId: string, version: string): Promise<string[]> {
        const contents: string[] = [];
        await cache.readDefinitions(packageId, version, (content) => contents.push(content));
        return contents;
    }

    suite("versions", () => {
        test("are those of the folders of the package", async () => {
            ["acme.core#1.0.0", "acme.core#dev", "acme.core.other#2.0.0"].forEach((name) =>
                fs.mkdirSync(path.join(cacheFolder, name)),
            );
            fs.writeFileSync(path.join(cacheFolder, "acme.core#1.0.0.lock"), "");
            assert.deepStrictEqual((await cache.versions("acme.core")).sort(), ["1.0.0", "dev"]);
        });

        test("see a package that is a link to a folder", async () => {
            workspace.fs.readDirectory = async () => [["acme.core#dev", FileType.Directory | FileType.SymbolicLink]];
            assert.deepStrictEqual(await cache.versions("acme.core"), ["dev"]);
        });

        test("are none when there is no cache folder", async () => {
            fs.rmSync(path.join(home, ".fhir"), { recursive: true });
            assert.deepStrictEqual(await cache.versions("acme.core"), []);
        });
    });

    suite("readDefinitions", () => {
        test("gives the StructureDefinition files, without one that has just been removed", async () => {
            const folder = path.join(cacheFolder, "acme.core#1.0.0", "package");
            fs.mkdirSync(path.join(folder, "StructureDefinition-folder.json"), { recursive: true });
            fs.writeFileSync(path.join(folder, "StructureDefinition-a.json"), "a");
            fs.writeFileSync(path.join(folder, "StructureDefinition-a.txt"), "text");
            fs.writeFileSync(path.join(folder, "ValueSet-b.json"), "b");
            const list = workspace.fs.readDirectory;
            workspace.fs.readDirectory = async (uri) => [
                ["StructureDefinition-removed.json", FileType.File],
                ...(await list(uri)),
            ];
            assert.deepStrictEqual(await definitionsOf("acme.core", "1.0.0"), ["a"]);
        });

        test("rejects when the package cannot be read", async () => {
            await assert.rejects(definitionsOf("acme.core", "1.0.0"), /ENOENT/);
        });
    });

    suite("fetch", () => {
        test("installs the package, whole, and leaves nothing else", async () => {
            await serve(FIRST);
            assert.strictEqual(await cache.fetch("acme.core", "1.0.0"), true);
            assert.deepStrictEqual(await definitionsOf("acme.core", "1.0.0"), ["patient"]);
            assert.deepStrictEqual(asked(), [FIRST]);
            assert.deepStrictEqual(fs.readdirSync(path.join(home, ".fhir")), ["packages"]);
        });

        test("creates the cache folder", async () => {
            fs.rmSync(path.join(home, ".fhir"), { recursive: true });
            await serve(FIRST);
            assert.strictEqual(await cache.fetch("acme.core", "1.0.0"), true);
        });

        test("asks the next registry only once the previous one has failed", async () => {
            let refuse: (error: Error) => void = () => {};
            get.withArgs(FIRST).returns(new Promise((_, reject) => (refuse = reject)));
            await serve(SECOND);

            const fetched = cache.fetch("acme.core", "1.0.0");
            await new Promise(setImmediate);
            assert.deepStrictEqual(asked(), [FIRST]);
            refuse(new Error("timeout"));

            assert.strictEqual(await fetched, true);
            assert.deepStrictEqual(asked(), [FIRST, SECOND]);
        });

        test("asks the registries of the FHIR settings last", async () => {
            fs.writeFileSync(
                path.join(home, ".fhir", "fhir-settings.json"),
                '{"servers": [{"url": "http://s1"}, {"url": "http://s2/"}]}',
            );
            await cache.fetch("acme.core", "1.0.0");
            assert.deepStrictEqual(asked().slice(2), ["http://s1/acme.core/1.0.0", "http://s2/acme.core/1.0.0"]);
        });

        ["{}", "{ not settings", '{"servers": {}}'].forEach((settings) =>
            test(`asks the official registries when the FHIR settings are ${settings}`, async () => {
                fs.writeFileSync(path.join(home, ".fhir", "fhir-settings.json"), settings);
                await serve(FIRST);
                assert.strictEqual(await cache.fetch("acme.core", "1.0.0"), true);
            }),
        );

        test("asks nobody for a package installed meanwhile", async () => {
            fs.mkdirSync(path.join(cacheFolder, "acme.core#1.0.0"));
            assert.strictEqual(await cache.fetch("acme.core", "1.0.0"), true);
            assert.deepStrictEqual(asked(), []);
        });

        test("is false, and logged, when no registry has the package", async () => {
            assert.strictEqual(await cache.fetch("acme.ig", "dev"), false);
            sinon.assert.calledWithMatch(
                logger.appendLine as sinon.SinonSpy,
                "No registry gave the package acme.ig#dev",
            );
            assert.deepStrictEqual(fs.readdirSync(cacheFolder), []);
        });

        test("rejects and leaves nothing when the archive cannot be extracted", async () => {
            get.withArgs(FIRST).resolves({ status: 200, data: Buffer.from("<html>") });
            await assert.rejects(cache.fetch("acme.core", "1.0.0"));
            assert.deepStrictEqual(fs.readdirSync(path.join(home, ".fhir")), ["packages"]);
            assert.deepStrictEqual(fs.readdirSync(cacheFolder), []);
        });

        test("succeeds twice at the same time", async () => {
            await serve(FIRST);
            const fetched = await Promise.all([cache.fetch("acme.core", "1.0.0"), cache.fetch("acme.core", "1.0.0")]);
            assert.deepStrictEqual(fetched, [true, true]);
            assert.deepStrictEqual(await definitionsOf("acme.core", "1.0.0"), ["patient"]);
        });
    });
});

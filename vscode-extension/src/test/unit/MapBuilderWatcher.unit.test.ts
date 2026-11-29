/**
 * Unit suite for `src/MapBuilderWatcher.ts` (spec #143, ticket #149) —
 * out-of-host, `vscode` stubbed by `_setup.ts`. Target: >= 90 % line coverage.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import { MapBuilderWatcher } from "../../MapBuilderWatcher";
import type { ValidationServer } from "../../ValidationServer";
import * as utils from "../../utils";
import { setWorkspaceFolders, Uri, window } from "./vscode.mock";
import { makeLogger, noopChannel, standardTeardown } from "./_helpers";

function makeServer(): ValidationServer {
    return {
        ensureRunning: sinon.stub().resolves({ ok: true, data: { started: false } }),
        parseStructureMap: sinon.stub().resolves({ ok: true, data: undefined }),
        resetAndLoadEngine: sinon.stub().resolves({ ok: true, data: "loaded" }),
    } as unknown as ValidationServer;
}

suite("MapBuilderWatcher", () => {
    let server: ValidationServer;
    let collect: sinon.SinonStub;

    setup(() => {
        setWorkspaceFolders(["/ws"]);
        // constructor kicks off parseAllFmlFiles(); keep it from touching disk.
        collect = sinon.stub(utils, "collectFilesWithExtension");
        server = makeServer();
    });

    teardown(standardTeardown);

    function makeWatcher(): MapBuilderWatcher {
        return new MapBuilderWatcher(noopChannel, server);
    }

    test("constructor wires both watchers", () => {
        const w = makeWatcher();
        assert.ok(w.fmlWatcher);
        assert.ok(w.packageWatcher);
    });

    suite("parseFmlFilesFromPath", () => {
        test("returns 0 for a non-string target", async () => {
            const w = makeWatcher();
            const count = await w.parseFmlFilesFromPath(123 as never);
            assert.strictEqual(count, 0);
        });

        test("counts parsed files and logs an add message", async () => {
            const w = makeWatcher(); // construct first: the ctor's parseAllFmlFiles must stay inert
            collect.callsFake((_p, files) => (files as string[]).push("/ws/a.fml", "/ws/b.fml"));

            const count = await w.parseFmlFilesFromPath(Uri.file("/ws") as never, undefined, "add");

            assert.strictEqual(count, 2);
        });

        test("prefers the document path and reports parse failures", async () => {
            const w = makeWatcher();
            collect.callsFake((_p, files) => (files as string[]).push("/doc.fml"));
            (server.parseStructureMap as sinon.SinonStub).resolves({ ok: false, message: "HTTP 500: bad group" });
            const err = sinon.stub(window, "showErrorMessage");

            const count = await w.parseFmlFilesFromPath("/ignored", { uri: { fsPath: "/doc.fml" } } as never, "change");

            assert.strictEqual(count, 0);
            assert.strictEqual(
                err.calledOnceWith("Error parsing StructureMap in file /doc.fml: HTTP 500: bad group"),
                true,
            );
            assert.strictEqual(collect.lastCall.args[0], "/doc.fml");
        });
    });

    suite("loadPackageAndParseFmlFiles", () => {
        test("re-parses everything when a package loads", async () => {
            const w = makeWatcher();
            const parseAll = sinon.stub(w, "parseAllFmlFiles").resolves(0);

            await w.loadPackageAndParseFmlFiles();

            assert.strictEqual(parseAll.called, true);
        });

        test("shows an error when the package fails to load", async () => {
            (server.resetAndLoadEngine as sinon.SinonStub).resolves({ ok: false, message: "HTTP 500" });
            const err = sinon.stub(window, "showErrorMessage");
            const w = makeWatcher();

            await w.loadPackageAndParseFmlFiles();

            assert.strictEqual(err.calledOnceWith("Failed to load package: HTTP 500"), true);
        });
    });

    test("parseAllFmlFiles walks every workspace folder", async () => {
        const w = makeWatcher();
        collect.callsFake((_p, files) => (files as string[]).push("/ws/a.fml"));
        const perPath = sinon.stub(w, "parseFmlFilesFromPath").resolves(3);

        const total = await w.parseAllFmlFiles();

        assert.strictEqual(total, 3);
        assert.strictEqual(perPath.calledOnce, true);
    });

    suite("parseAllFmlFiles when the validation server cannot start (#283)", () => {
        const cause = "Invalid Java version. Expected >= 21, got 17";

        setup(() => {
            (server.ensureRunning as sinon.SinonStub).resolves({ ok: false, message: cause });
            (server.parseStructureMap as sinon.SinonStub).resolves({ ok: false, message: cause });
        });

        test("logs the cause once instead of one error toast per file", async () => {
            const logger = makeLogger();
            const w = new MapBuilderWatcher(logger, server);
            collect.callsFake((_p, files) => (files as string[]).push("/ws/a.fml", "/ws/b.fml", "/ws/c.fml"));
            const err = sinon.stub(window, "showErrorMessage");

            const parsed = await w.parseAllFmlFiles();

            assert.strictEqual(parsed, 0);
            assert.strictEqual(err.called, false);
            assert.strictEqual((server.parseStructureMap as sinon.SinonStub).called, false);
            const lines = (logger.appendLine as sinon.SinonSpy).getCalls().map((c) => c.args[0] as string);
            assert.strictEqual(lines.filter((l) => l.includes(cause)).length, 1);
        });

        test("a package reload re-parses nothing and shows no per-file toast", async () => {
            (server.resetAndLoadEngine as sinon.SinonStub).resolves({ ok: true, data: "loaded" });
            const w = makeWatcher();
            collect.callsFake((_p, files) => (files as string[]).push("/ws/a.fml", "/ws/b.fml"));
            const err = sinon.stub(window, "showErrorMessage");

            await w.loadPackageAndParseFmlFiles();
            await new Promise((resolve) => setImmediate(resolve)); // the re-parse is not awaited

            assert.strictEqual(err.called, false);
            assert.strictEqual((server.parseStructureMap as sinon.SinonStub).called, false);
        });

        test("a single saved file still reports its parse failure", async () => {
            const w = makeWatcher();
            collect.callsFake((_p, files) => (files as string[]).push("/ws/a.fml"));
            const err = sinon.stub(window, "showErrorMessage");

            await w.parseFmlFilesFromPath(Uri.file("/ws/a.fml") as never, undefined, "change");

            assert.strictEqual(err.calledOnceWith(`Error parsing StructureMap in file /ws/a.fml: ${cause}`), true);
        });
    });

    test("dispose tears both watchers down", () => {
        const w = makeWatcher();
        const fml = sinon.spy(w.fmlWatcher, "dispose");
        const pkg = sinon.spy(w.packageWatcher, "dispose");

        w.dispose();

        assert.strictEqual(fml.calledOnce, true);
        assert.strictEqual(pkg.calledOnce, true);
    });
});

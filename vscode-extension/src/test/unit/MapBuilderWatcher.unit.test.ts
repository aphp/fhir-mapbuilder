/**
 * Unit suite for `src/MapBuilderWatcher.ts` (spec #143, ticket #149) —
 * out-of-host, `vscode` stubbed by `_setup.ts`. Target: >= 90 % line coverage.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import fs from "fs";
import os from "os";
import path from "path";
import { FmlDiagnostics } from "../../FmlDiagnostics";
import { MapBuilderWatcher } from "../../MapBuilderWatcher";
import type { ValidationServer } from "../../ValidationServer";
import * as utils from "../../utils";
import {
    DiagnosticCollectionLike,
    DiagnosticSeverity,
    languages,
    setWorkspaceFolders,
    Uri,
    window,
} from "./vscode.mock";
import { LOADED, makeLogger, MISSING_WARNING, noopChannel, PARTLY_LOADED, standardTeardown } from "./_helpers";

function makeServer(): ValidationServer {
    return {
        ensureRunning: sinon.stub().resolves({ ok: true, data: { started: false } }),
        parseStructureMap: sinon.stub().resolves({ ok: true, data: undefined }),
        resetAndLoadEngine: sinon.stub().resolves({ ok: true, data: { loaded: ["my.ig#0.1.0"], missing: [] } }),
    } as unknown as ValidationServer;
}

suite("MapBuilderWatcher", () => {
    let server: ValidationServer;
    let collect: sinon.SinonStub;
    let diagnostics: DiagnosticCollectionLike;

    setup(() => {
        setWorkspaceFolders(["/ws"]);
        // constructor kicks off parseAllFmlFiles(); keep it from touching disk.
        collect = sinon.stub(utils, "collectFilesWithExtension");
        server = makeServer();
        diagnostics = languages.createDiagnosticCollection("fml");
    });

    teardown(standardTeardown);

    function makeWatcher(): MapBuilderWatcher {
        return new MapBuilderWatcher(noopChannel, server, new FmlDiagnostics(diagnostics as never));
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

        test("warns, without a modal, about the dependencies that could not be loaded", async () => {
            (server.resetAndLoadEngine as sinon.SinonStub).resolves({ ok: true, data: PARTLY_LOADED });
            const warn = sinon.stub(window, "showWarningMessage");
            const logger = makeLogger();
            const w = new MapBuilderWatcher(logger, server, new FmlDiagnostics(diagnostics as never));
            sinon.stub(w, "parseAllFmlFiles").resolves(0);

            await w.loadPackageAndParseFmlFiles();

            assert.deepStrictEqual(warn.firstCall.args, [MISSING_WARNING]);
            const lines = (logger.appendLine as sinon.SinonSpy).getCalls().map((c) => c.args[0] as string);
            assert.ok(
                lines.some((l) =>
                    l.includes("aphp.edsh#dev: Not found in the package cache or on the package servers."),
                ),
                "the reason of each missing dependency goes to the output channel",
            );
        });

        test("does not warn when every dependency was loaded", async () => {
            (server.resetAndLoadEngine as sinon.SinonStub).resolves({ ok: true, data: LOADED });
            const warn = sinon.stub(window, "showWarningMessage");
            const w = makeWatcher();
            sinon.stub(w, "parseAllFmlFiles").resolves(0);

            await w.loadPackageAndParseFmlFiles();

            assert.strictEqual(warn.called, false);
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
            const w = new MapBuilderWatcher(logger, server, new FmlDiagnostics(diagnostics as never));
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
            (server.resetAndLoadEngine as sinon.SinonStub).resolves({ ok: true, data: LOADED });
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

    suite("diagnostics (#284)", () => {
        let dir: string;
        let file: string;

        setup(() => {
            dir = fs.mkdtempSync(path.join(os.tmpdir(), "fml-284-"));
            file = path.join(dir, "broken.fml");
            const lines = ['map "x" = "x"', "", "", "", "", "group g(source src, target tgt) {"];
            fs.writeFileSync(file, [...lines, '  src.id as s tgt.id = s "id";', "}"].join("\n"));
            collect.callsFake((_p, files) => (files as string[]).push(file));
        });

        teardown(() => fs.rmSync(dir, { recursive: true, force: true }));

        test("shows an FML syntax error on its token, then clears it once the map parses", async () => {
            const w = makeWatcher();
            (server.parseStructureMap as sinon.SinonStub).resolves({
                ok: false,
                message: 'line 7, column 18: Found "tgt" expecting ";"',
                problem: { type: "fml-syntax", detail: 'Found "tgt" expecting ";"', line: 7, column: 18 },
            });
            sinon.stub(window, "showErrorMessage");

            await w.parseFmlFilesFromPath(file);

            const [diagnostic] = diagnostics.get(Uri.file(file)) ?? [];
            assert.ok(diagnostic, "a diagnostic is shown");
            assert.deepStrictEqual(
                [
                    diagnostic.range.startLine,
                    diagnostic.range.startCharacter,
                    diagnostic.range.endLine,
                    diagnostic.range.endCharacter,
                ],
                [6, 14, 6, 17],
                "on `tgt`, line 7",
            );
            assert.strictEqual(diagnostic.message, 'Found "tgt" expecting ";"');
            assert.strictEqual(diagnostic.severity, DiagnosticSeverity.Error);
            assert.strictEqual(diagnostic.source, "FHIR MapBuilder");

            (server.parseStructureMap as sinon.SinonStub).resolves({ ok: true, data: undefined });
            await w.parseFmlFilesFromPath(file);

            assert.strictEqual(diagnostics.get(Uri.file(file)), undefined);
        });

        test("drops a stale diagnostic when the new syntax error has no position", async () => {
            const w = makeWatcher();
            sinon.stub(window, "showErrorMessage");
            const parse = server.parseStructureMap as sinon.SinonStub;
            parse.resolves({
                ok: false,
                message: "x",
                problem: { type: "fml-syntax", detail: "x", line: 7, column: 18 },
            });
            await w.parseFmlFilesFromPath(file);

            parse.resolves({ ok: false, message: "y", problem: { type: "fml-syntax", detail: "y" } });
            await w.parseFmlFilesFromPath(file);

            assert.strictEqual(diagnostics.get(Uri.file(file)), undefined);
        });

        test("keeps the diagnostic when the server could not tell", async () => {
            const w = makeWatcher();
            (server.parseStructureMap as sinon.SinonStub).resolves({
                ok: false,
                message: "x",
                problem: { type: "fml-syntax", detail: "x", line: 7, column: 18 },
            });
            sinon.stub(window, "showErrorMessage");
            await w.parseFmlFilesFromPath(file);

            (server.parseStructureMap as sinon.SinonStub).resolves({ ok: false, message: "connect ECONNREFUSED" });
            await w.parseFmlFilesFromPath(file);

            assert.strictEqual(diagnostics.get(Uri.file(file))?.length, 1);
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

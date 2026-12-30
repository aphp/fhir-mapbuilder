/**
 * Unit suite for `src/MapBuilderWatcher.ts` (spec #143, ticket #149) —
 * out-of-host, `vscode` stubbed by `_setup.ts`. Target: >= 90 % line coverage.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import type { OutputChannel } from "vscode";
import fs from "fs";
import os from "os";
import path from "path";
import { FmlDiagnostics } from "../../FmlDiagnostics";
import { MapBuilderWatcher, type MapBuilderWatcherServer } from "../../MapBuilderWatcher";
import * as utils from "../../utils";
import {
    DiagnosticCollectionLike,
    DiagnosticSeverity,
    languages,
    setWorkspaceFolders,
    Uri,
    window,
    workspace,
} from "./vscode.mock";
import { LOADED, makeLogger, MISSING_WARNING, noopChannel, PARTLY_LOADED, standardTeardown } from "./_helpers";

const STRUCTURE_MAP = { resourceType: "StructureMap", url: "http://example.org/StructureMap/a" };

function makeServer(): MapBuilderWatcherServer {
    return {
        ensureRunning: sinon.stub().resolves({ ok: true, data: { started: false } }),
        parseStructureMap: sinon.stub().resolves({ ok: true, data: STRUCTURE_MAP }),
        resetAndLoadEngine: sinon.stub().resolves({ ok: true, data: { loaded: ["my.ig#0.1.0"], missing: [] } }),
    };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

suite("MapBuilderWatcher", () => {
    let server: MapBuilderWatcherServer;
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

    // Wired as extension.ts does: the diagnostics subscribe to the map parse
    function makeWatcher(logger: OutputChannel = noopChannel): MapBuilderWatcher {
        const w = new MapBuilderWatcher(logger, server);
        const fmlDiagnostics = new FmlDiagnostics(diagnostics as never);
        w.mapParse.onParsed((file, result) => fmlDiagnostics.update(file, result));
        return w;
    }

    suite("FML file events (#312)", () => {
        type UriListener = (uri: Uri) => void;
        // One entry per watcher created: the first watches the FML files, the second the packages
        let watchers: { created: UriListener[]; changed: UriListener[] }[];

        setup(() => {
            watchers = [];
            sinon.stub(workspace, "createFileSystemWatcher").callsFake(() => {
                const listeners = { created: [] as UriListener[], changed: [] as UriListener[] };
                watchers.push(listeners);
                const disposable = { dispose: () => {} };
                return {
                    onDidCreate: (listener) => {
                        listeners.created.push(listener as UriListener);
                        return disposable;
                    },
                    onDidChange: (listener) => {
                        listeners.changed.push(listener as UriListener);
                        return disposable;
                    },
                    onDidDelete: () => disposable,
                    dispose: () => {},
                };
            });
        });

        const fire = (listeners: UriListener[], file: string) => listeners.forEach((l) => l(Uri.file(file)));
        test("a saved map is parsed once, logged as updated, and published to the subscribers", async () => {
            const logger = makeLogger();
            const w = makeWatcher(logger);
            const heard: string[] = [];
            w.mapParse.onParsed((file) => heard.push(file));

            fire(watchers[0].changed, "/ws/a.fml");
            await settle();

            assert.deepStrictEqual((server.parseStructureMap as sinon.SinonStub).args, [["/ws/a.fml"]]);
            assert.deepStrictEqual(heard, ["/ws/a.fml"]);
            assert.deepStrictEqual(w.mapParse.latest("/ws/a.fml"), { ok: true, data: STRUCTURE_MAP });
            const lines = (logger.appendLine as sinon.SinonSpy).getCalls().map((c) => c.args[0] as string);
            assert.ok(lines.some((l) => l.includes("File updated: /ws/a.fml.")));
        });

        test("a created map is parsed once and logged as new", async () => {
            const logger = makeLogger();
            makeWatcher(logger);

            fire(watchers[0].created, "/ws/new.fml");
            await settle();

            assert.deepStrictEqual((server.parseStructureMap as sinon.SinonStub).args, [["/ws/new.fml"]]);
            const lines = (logger.appendLine as sinon.SinonSpy).getCalls().map((c) => c.args[0] as string);
            assert.ok(lines.some((l) => l.includes("New file detected: /ws/new.fml.")));
        });

        suite("the notification of a map that does not parse (#430)", () => {
            const MESSAGE = "Error parsing StructureMap in file /ws/a.fml: bad group";
            const FAILURE = { ok: false, message: "bad group" };
            let err: sinon.SinonStub;

            setup(() => {
                (server.parseStructureMap as sinon.SinonStub).resolves(FAILURE);
                err = sinon.stub(window, "showErrorMessage");
            });

            const findMap = () => collect.callsFake((_p, files) => (files as string[]).push("/ws/a.fml"));
            // The server answers a parse once the test calls the function kept for it
            const holdAnswers = () => {
                const answers: ((result: unknown) => void)[] = [];
                (server.parseStructureMap as sinon.SinonStub).callsFake(
                    () => new Promise((resolve) => answers.push(resolve)),
                );
                return answers;
            };

            for (const event of ["changed", "created"] as const) {
                test(`a map ${event} after all the maps were parsed is notified`, async () => {
                    const w = makeWatcher();
                    findMap();
                    await w.parseAllFmlFiles();
                    assert.strictEqual(err.called, false);

                    fire(watchers[0][event], "/ws/a.fml");
                    await settle();

                    assert.deepStrictEqual(err.args, [[MESSAGE]]);
                });
            }

            test("a map changed while all the maps are parsed is notified", async () => {
                const w = makeWatcher();
                findMap();
                const answers = holdAnswers();
                const all = w.parseAllFmlFiles();
                await settle();

                fire(watchers[0].changed, "/ws/a.fml");
                answers.forEach((answer) => answer(FAILURE));
                await all;
                await settle();

                assert.deepStrictEqual(err.args, [[MESSAGE]]);
            });

            test("a changed map is notified even if the parse of all the maps overtakes its own", async () => {
                const w = makeWatcher();
                findMap();
                const answers = holdAnswers();
                fire(watchers[0].changed, "/ws/a.fml");
                const all = w.parseAllFmlFiles();
                await settle();
                assert.strictEqual(answers.length, 2);

                answers.forEach((answer) => answer(FAILURE));
                await all;

                assert.deepStrictEqual(err.args, [[MESSAGE]]);
            });
        });
    });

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
            const w = makeWatcher(logger);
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

    suite("the errors of all the maps go to the log, without a notification (#430)", () => {
        const failures = (logger: OutputChannel) =>
            (logger.appendLine as sinon.SinonSpy)
                .getCalls()
                .map((c) => c.args[0] as string)
                .filter((l) => l.includes("Error parsing StructureMap in file"));

        setup(() => {
            collect.callsFake((p, files) => {
                (files as string[]).push(...(p === "/ws" ? ["/ws/a.fml", "/ws/b.fml"] : [p as string]));
            });
            (server.parseStructureMap as sinon.SinonStub).resolves({ ok: false, message: "bad group" });
        });

        function assertLoggedOnly(logger: OutputChannel, err: sinon.SinonStub): void {
            assert.strictEqual(err.called, false);
            const logged = failures(logger);
            assert.strictEqual(logged.length, 2);
            assert.match(logged[0], /\/ws\/a\.fml: bad group$/);
            assert.match(logged[1], /\/ws\/b\.fml: bad group$/);
        }

        test("at activation", async () => {
            const err = sinon.stub(window, "showErrorMessage");
            const logger = makeLogger();

            makeWatcher(logger);
            await settle();

            assertLoggedOnly(logger, err);
        });

        test("after a package load", async () => {
            const err = sinon.stub(window, "showErrorMessage");
            const logger = makeLogger();
            const w = makeWatcher(logger);
            await settle();
            (logger.appendLine as sinon.SinonSpy).resetHistory();

            await w.loadPackageAndParseFmlFiles();

            assertLoggedOnly(logger, err);
        });
    });

    suite("parseAllFmlFiles when the validation server cannot start (#283)", () => {
        const cause = "Invalid Java version. Expected >= 17, got 16";

        setup(() => {
            (server.ensureRunning as sinon.SinonStub).resolves({ ok: false, message: cause });
            (server.parseStructureMap as sinon.SinonStub).resolves({ ok: false, message: cause });
        });

        test("logs the cause once instead of one error toast per file", async () => {
            const logger = makeLogger();
            const w = makeWatcher(logger);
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

            (server.parseStructureMap as sinon.SinonStub).resolves({ ok: true, data: STRUCTURE_MAP });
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

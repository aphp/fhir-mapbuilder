/**
 * Unit suite for `src/extension.ts` (issue #198, spec #280) — out-of-host, `vscode` stubbed by `_setup.ts`.
 * Activation is observed at its seams: `axios.get` and `child_process.spawn` are stubbed, so the real
 * `ValidationServer` adapters run, and what the user sees is read off the `window` and registration stubs.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import axios from "axios";
import { EventEmitter } from "events";
import fs from "fs";
import os from "os";
import path from "path";
import type * as ChildProcessNS from "node:child_process";
import type { ExtensionContext } from "vscode";
import { activate, deactivate } from "../../extension";
import { UiConstants } from "../../constants/UiConstants";
import {
    commands,
    DiagnosticCollectionLike,
    env,
    FileType,
    languages,
    lm,
    McpHttpServerDefinition,
    setConfig,
    setWorkspaceFolders,
    Uri,
    window,
    workspace,
} from "./vscode.mock";
import { standardTeardown } from "./_helpers";

// Raw require, as in the other suites: sinon cannot stub the `import * as` copy.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const childProcess: typeof ChildProcessNS = require("node:child_process");

const SECRET_KEY = "fhirMapBuilder.apiToken";

function contextWithSecrets(initial?: string): { context: ExtensionContext; stored: Map<string, string> } {
    const stored = new Map<string, string>();
    if (initial !== undefined) {
        stored.set(SECRET_KEY, initial);
    }
    const context = {
        subscriptions: [],
        secrets: {
            get: async (key: string) => stored.get(key),
            store: async (key: string, value: string) => {
                stored.set(key, value);
            },
        },
    } as unknown as ExtensionContext;
    return { context, stored };
}

function fakeProcess(): ChildProcessNS.ChildProcess {
    const cp = new EventEmitter() as ChildProcessNS.ChildProcess;
    (cp as unknown as { stdout: EventEmitter }).stdout = new EventEmitter();
    (cp as unknown as { stderr: EventEmitter }).stderr = new EventEmitter();
    return cp;
}

/** Let the start that activation leaves running in the background settle. */
async function settle(): Promise<void> {
    for (let i = 0; i < 50; i++) {
        await new Promise((resolve) => setImmediate(resolve));
    }
}

suite("extension activation", () => {
    let get: sinon.SinonStub;
    let put: sinon.SinonStub;
    let withdraw: sinon.SinonStub;
    let spawn: sinon.SinonStub;
    let spawnSync: sinon.SinonStub;
    let showInfo: sinon.SinonStub;
    let showError: sinon.SinonStub;
    let running: boolean;
    let rejectsToken: boolean;

    setup(() => {
        running = false;
        rejectsToken = false;
        // The fake server: /health answers while running, protected endpoints answer 401 when it rejects the token
        get = sinon.stub(axios, "get").callsFake(async (url: string) => {
            const { pathname } = new URL(url);
            if (pathname === "/health") {
                if (!running) {
                    throw new Error("connect ECONNREFUSED");
                }
                return { status: 200, data: "UP" };
            }
            return { status: rejectsToken ? 401 : 200, data: "" };
        });
        put = sinon.stub(axios, "put").resolves({ status: 204, data: "" });
        withdraw = sinon.stub(axios, "delete").resolves({ status: 204, data: "" });
        spawn = sinon.stub(childProcess, "spawn").callsFake((() => {
            running = true;
            return fakeProcess();
        }) as never);
        spawnSync = sinon.stub(childProcess, "spawnSync").returns({ stderr: 'openjdk version "21.0.2"' } as never);
        showInfo = sinon.stub(window, "showInformationMessage").resolves(undefined);
        showError = sinon.stub(window, "showErrorMessage").resolves(undefined);
    });

    teardown(async () => {
        running = false;
        await deactivate();
        standardTeardown();
    });

    function spawnEnv(): NodeJS.ProcessEnv | undefined {
        return (spawn.firstCall.args[2] as ChildProcessNS.SpawnOptions).env;
    }

    function callsTo(pathname: string) {
        return get.getCalls().filter((c) => new URL(c.args[0] as string).pathname === pathname);
    }

    suite("API token", () => {
        test("first activation creates a token, stores it, and starts the server with it in the environment", async () => {
            const { context, stored } = contextWithSecrets();

            await activate(context);
            await settle();

            const token = stored.get(SECRET_KEY);
            assert.match(token ?? "", /^[0-9a-f]{64}$/);
            assert.strictEqual(spawn.calledOnce, true);
            assert.strictEqual(spawnEnv()?.MAPBUILDER_API_TOKEN, token);
            assert.strictEqual(spawnEnv()?.PATH ?? spawnEnv()?.Path, process.env.PATH ?? process.env.Path);
            assert.ok(!(spawn.firstCall.args[1] as string[]).some((arg) => arg.includes(token ?? "?")));
        });

        test("a later window reuses the stored token instead of creating another", async () => {
            const { context, stored } = contextWithSecrets("shared-token");

            await activate(context);
            await settle();

            assert.strictEqual(stored.get(SECRET_KEY), "shared-token");
            assert.strictEqual(spawnEnv()?.MAPBUILDER_API_TOKEN, "shared-token");
        });
    });

    test("every file watcher is disposed with the extension", async () => {
        const disposals: sinon.SinonSpy[] = [];
        sinon.stub(workspace, "createFileSystemWatcher").callsFake(() => {
            const nothing = () => ({ dispose: () => {} });
            const dispose = sinon.spy();
            disposals.push(dispose);
            return { onDidChange: nothing, onDidCreate: nothing, onDidDelete: nothing, dispose };
        });
        const { context } = contextWithSecrets("t");
        await activate(context);
        await settle();

        // What VS Code does when it stops the extension
        await deactivate();
        context.subscriptions.forEach((subscription) => subscription.dispose());

        assert.strictEqual(disposals.length, 3); // FML files, built packages, SUSHI configuration
        disposals.forEach((dispose) => sinon.assert.called(dispose));
    });

    test("a package that completion cannot load goes to the log only, at activation and after a change (#435)", async () => {
        const home = fs.mkdtempSync(path.join(os.tmpdir(), "fml-435-"));
        try {
            // Only its presence counts: reading its folder fails
            fs.mkdirSync(path.join(home, ".fhir", "packages"), { recursive: true });
            sinon.stub(os, "homedir").returns(home);
            workspace.fs.readDirectory = async (uri) => {
                if (path.basename(uri.fsPath) === "packages") {
                    return [["hl7.fhir.r4.core#4.0.1", FileType.Directory]];
                }
                throw new Error("EACCES");
            };
            setWorkspaceFolders([home]);
            const changes: (() => unknown)[] = [];
            const create = workspace.createFileSystemWatcher;
            sinon.stub(workspace, "createFileSystemWatcher").callsFake((glob) => {
                const watcher = create(glob);
                if (glob.includes("sushi-config")) {
                    watcher.onDidChange = (listener: (...args: unknown[]) => unknown, thisArg?: unknown) => {
                        changes.push(() => listener.call(thisArg));
                        return { dispose: () => {} };
                    };
                }
                return watcher;
            });
            const showWarning = sinon.stub(window, "showWarningMessage").resolves(undefined);
            const log = sinon.spy(UiConstants.principalChannel, "appendLine");
            const failures = () =>
                log
                    .getCalls()
                    .filter((c) => /package hl7\.fhir\.r4\.core#4\.0\.1 : Error: EACCES$/.test(c.args[0] as string))
                    .length;

            await activate(contextWithSecrets("t").context);
            await settle();
            assert.strictEqual(failures(), 1);

            assert.strictEqual(changes.length, 1);
            await changes[0]();
            await settle();
            assert.strictEqual(failures(), 2);

            for (const show of [showInfo, showWarning, showError]) {
                assert.deepStrictEqual(show.args, []);
            }
        } finally {
            fs.rmSync(home, { recursive: true, force: true });
        }
    });

    suite("startup", () => {
        test("says in the log only that the server started when this window launched it", async () => {
            const log = sinon.spy(UiConstants.detailsChannel, "appendLine");

            await activate(contextWithSecrets("t").context);
            await settle();

            assert.strictEqual(spawn.calledOnce, true);
            assert.strictEqual(showInfo.called, false);
            assert.strictEqual(log.getCalls().filter((c) => c.args[0].endsWith("Validation server started")).length, 1);
        });

        test("stays silent and launches nothing when a server already answers", async () => {
            running = true;

            await activate(contextWithSecrets("t").context);
            await settle();

            assert.strictEqual(spawn.called, false);
            assert.strictEqual(showInfo.calledWith("Validation server started"), false);
            assert.strictEqual(showError.called, false);
        });

        test("shows the FML syntax error the server reports on a workspace map as a diagnostic (#284)", async () => {
            const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "fml-284-"));
            try {
                const map = path.join(workspace, "broken.fml");
                fs.writeFileSync(map, ['map "x" = "x"', '  src.id as s tgt.id = s "id";'].join("\n"));
                setWorkspaceFolders([workspace]);
                running = true;
                get.withArgs(sinon.match(/\/api\/matchbox\/parse\?source=/)).resolves({
                    status: 422,
                    data: {
                        type: "urn:fhir-mapbuilder:problem:fml-syntax",
                        status: 422,
                        detail: 'Found "tgt" expecting ";"',
                        line: 2,
                        column: 18,
                    },
                });
                const created: DiagnosticCollectionLike[] = [];
                const create = languages.createDiagnosticCollection;
                sinon.stub(languages, "createDiagnosticCollection").callsFake((name: string) => {
                    const collection = create(name);
                    created.push(collection);
                    return collection;
                });
                const { context } = contextWithSecrets("t");

                await activate(context);
                await settle();

                assert.strictEqual(showError.called, false, "no notification: the user did not ask for this parse");
                assert.strictEqual(created.length, 1, "one collection for the whole window");
                assert.ok(context.subscriptions.includes(created[0] as never), "disposed with the extension");
                const [diagnostic] = created[0].get(Uri.file(map)) ?? [];
                assert.strictEqual(diagnostic?.message, 'Found "tgt" expecting ";"');
                assert.deepStrictEqual([diagnostic.range.startLine, diagnostic.range.startCharacter], [1, 14]);
            } finally {
                fs.rmSync(workspace, { recursive: true, force: true });
            }
        });

        test("an invalid Java in a workspace of several maps shows one toast and checks Java once (#283)", async () => {
            const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "fml-283-"));
            try {
                for (const name of ["a.fml", "b.fml", "c.fml"]) {
                    fs.writeFileSync(path.join(workspace, name), 'map "x" = "x"');
                }
                setWorkspaceFolders([workspace]);
                spawnSync.returns({ stderr: 'openjdk version "16.0.2"' });

                await activate(contextWithSecrets("t").context);
                await settle();

                assert.strictEqual(
                    showError.callCount,
                    1,
                    showError
                        .getCalls()
                        .map((c) => c.args[0])
                        .join(" | "),
                );
                assert.match(showError.firstCall.args[0] as string, /could not start: Invalid Java version/);
                assert.strictEqual(spawnSync.callCount, 1);
            } finally {
                fs.rmSync(workspace, { recursive: true, force: true });
            }
        });

        test("registers the commands and shows the cause with a Show log button when Java is invalid", async () => {
            spawnSync.returns({ stderr: 'openjdk version "16.0.2"' });
            const registered: string[] = [];
            sinon.stub(commands, "registerCommand").callsFake((id: unknown) => {
                registered.push(id as string);
                return { dispose: () => {} };
            });
            const show = sinon.stub(UiConstants.detailsChannel, "show");
            showError.resolves("Show log");

            await activate(contextWithSecrets("t").context);
            await settle();

            assert.deepStrictEqual(registered.sort(), [
                "fhirMapBuilder.CopyMcpServerConfiguration",
                "fhirMapBuilder.EvaluateFhirPath",
                "fhirMapBuilder.InsertTemplate",
                "fhirMapBuilder.RestartValidationServer",
                "fhirMapBuilder.ShowMapDiagram",
                "fhirMapBuilder.Validation",
                "fhirMapBuilder.ValidationAfterLoadingPackage",
                "fhirMapBuilder.ValidationWithDefaultFiles",
            ]);
            assert.strictEqual(spawn.called, false);
            assert.strictEqual(showError.callCount, 1);
            assert.match(showError.firstCall.args[0] as string, /Invalid Java version. Expected >= 17, got 16/);
            assert.strictEqual(showError.firstCall.args[1], "Show log");
            assert.strictEqual(show.calledOnce, true);
        });

        test("registers autocompletion before anything else, and an unexpected failure reaches VS Code", async () => {
            const order: string[] = [];
            sinon.stub(languages, "registerCompletionItemProvider").callsFake(() => {
                order.push("completion");
                return { dispose: () => {} };
            });
            sinon.stub(commands, "registerCommand").callsFake(() => {
                order.push("command");
                return { dispose: () => {} };
            });
            const context = contextWithSecrets().context;
            context.secrets.get = () => Promise.reject(new Error("keychain locked"));

            await assert.rejects(activate(context), /keychain locked/);
            assert.strictEqual(order[0], "completion");
        });

        test("uses the port setting both to launch the server and to call it", async () => {
            setConfig("port", 9555);

            await activate(contextWithSecrets("t").context);
            await settle();

            assert.ok((spawn.firstCall.args[1] as string[]).includes("-Dserver.port=9555"));
            assert.ok(get.getCalls().every((c) => (c.args[0] as string).startsWith("http://127.0.0.1:9555/")));
        });
    });

    suite("the restart of the server (ADR 0013)", () => {
        const RESTART = "fhirMapBuilder.RestartValidationServer";
        let handlers: Map<string, () => Promise<void>>;
        let warn: sinon.SinonStub;

        setup(() => {
            handlers = new Map();
            sinon.stub(commands, "registerCommand").callsFake((id: unknown, handler: unknown) => {
                handlers.set(id as string, handler as () => Promise<void>);
                return { dispose: () => {} };
            });
            warn = sinon.stub(window, "showWarningMessage").resolves(undefined);
            running = true;
            get.withArgs(sinon.match(/\/shutdown$/)).callsFake(async () => {
                running = false;
                return { status: 200, data: "" };
            });
        });

        function serverSays(consumers: string[], launchId: string | null): void {
            get.withArgs(sinon.match(/\/server$/)).resolves({ status: 200, data: { consumers, launchId } });
        }

        test("the command restarts at once without other windows, with the settings of the moment", async () => {
            serverSays([], null);
            await activate(contextWithSecrets("t").context);
            await settle();
            setConfig("javaVmArgs", "-Xmx8g");

            await handlers.get(RESTART)!();

            assert.strictEqual(warn.called, false);
            assert.ok((spawn.firstCall.args[1] as string[]).includes("-Xmx8g"));
            assert.strictEqual(showInfo.calledWith("Validation server restarted"), true);
        });

        test("the maps are parsed again by the new server", async () => {
            const folder = fs.mkdtempSync(path.join(os.tmpdir(), "fml-429-"));
            try {
                fs.writeFileSync(path.join(folder, "a.fml"), 'map "x" = "x"');
                setWorkspaceFolders([folder]);
                serverSays([], null);
                await activate(contextWithSecrets("t").context);
                await settle();
                const parsed = () => callsTo("/api/matchbox/parse").filter((c) => /source=/.test(c.args[0])).length;
                const before = parsed();

                await handlers.get(RESTART)!();

                assert.strictEqual(parsed(), before + 1);
            } finally {
                fs.rmSync(folder, { recursive: true, force: true });
            }
        });

        test("the command says how many other windows use the server, and stops nothing unless confirmed", async () => {
            serverSays(["one", "two"], null);
            await activate(contextWithSecrets("t").context);
            await settle();

            await handlers.get(RESTART)!();
            assert.match(warn.firstCall.args[0] as string, /^2 other VS Code windows use the validation server/);
            assert.deepStrictEqual(warn.firstCall.args[1], { modal: true });
            assert.strictEqual(callsTo("/shutdown").length, 0);

            warn.resolves("Restart");
            await handlers.get(RESTART)!();
            assert.strictEqual(callsTo("/shutdown").length, 1);
            assert.strictEqual(spawn.calledOnce, true);
        });

        test("a restart that fails says why, with a Show log button", async () => {
            serverSays([], null);
            await activate(contextWithSecrets("t").context);
            await settle();
            spawnSync.returns({ stderr: 'openjdk version "16.0.2"' });
            showError.resolves("Show log");
            const show = sinon.stub(UiConstants.detailsChannel, "show");

            await handlers.get(RESTART)!();

            assert.match(showError.firstCall.args[0] as string, /could not be restarted: Invalid Java version/);
            assert.strictEqual(show.calledOnce, true);
        });

        test("a server of another version is offered a restart, once, and is left alone otherwise", async () => {
            serverSays([], "0.0.1+000000000000");
            await activate(contextWithSecrets("t").context);
            await settle();

            assert.strictEqual(warn.callCount, 1);
            assert.match(warn.firstCall.args[0] as string, /comes from another version of the extension/);
            assert.strictEqual(callsTo("/shutdown").length, 0);
        });

        test("the button of the offer restarts the server", async () => {
            serverSays([], "0.0.1+000000000000");
            warn.resolves("Restart");
            await activate(contextWithSecrets("t").context);
            await settle();

            assert.strictEqual(callsTo("/shutdown").length, 1);
            assert.strictEqual(spawn.calledOnce, true);
        });

        test("a server that cannot say who uses it is not restarted without the user's word", async () => {
            get.withArgs(sinon.match(/\/server$/)).resolves({ status: 404, data: "" });
            await activate(contextWithSecrets("t").context);
            await settle();
            warn.resetHistory();

            await handlers.get(RESTART)!();

            assert.match(warn.firstCall.args[0] as string, /^Other VS Code windows may use the validation server/);
            assert.strictEqual(callsTo("/shutdown").length, 0);
        });

        test("nothing is offered once the user has run the command, which may be what activated the extension", async () => {
            serverSays([], "0.0.1+000000000000");
            await activate(contextWithSecrets("t").context);
            const restarted = handlers.get(RESTART)!();
            await settle();
            await restarted;

            assert.strictEqual(warn.called, false);
            assert.strictEqual(spawn.calledOnce, true);
        });

        test("an offer left open does nothing once the server has been restarted", async () => {
            serverSays([], "0.0.1+000000000000");
            let click!: (choice: string) => void;
            warn.returns(new Promise((resolve) => (click = resolve)));
            await activate(contextWithSecrets("t").context);
            await settle();
            await handlers.get(RESTART)!();
            serverSays([], null);

            click("Restart");
            await settle();

            assert.strictEqual(callsTo("/shutdown").length, 1);
        });

        test("a jar started by hand is not offered a restart", async () => {
            serverSays([], null);
            await activate(contextWithSecrets("t").context);
            await settle();
            assert.strictEqual(warn.called, false);
        });
    });

    suite("deactivate", () => {
        test("withdraws the window from the server, and waits for the answer", async () => {
            running = true;
            await activate(contextWithSecrets("shared-token").context);
            await settle();
            const [declared, , { headers }] = put.firstCall.args;
            let answered = false;
            withdraw.callsFake(async () => {
                await new Promise((resolve) => setImmediate(resolve));
                answered = true;
                return { status: 204, data: "" };
            });

            await deactivate();

            assert.strictEqual(answered, true);
            assert.deepStrictEqual(headers, { "X-MapBuilder-Token": "shared-token" });
            assert.strictEqual(withdraw.firstCall.args[0], declared);
            assert.deepStrictEqual(withdraw.firstCall.args[1].headers, headers);
            assert.strictEqual(callsTo("/shutdown").length, 0);
        });

        test("launches nothing when no server is running", async () => {
            spawnSync.returns({ error: new Error("spawn java ENOENT") }); // the startup fails: nothing runs
            await activate(contextWithSecrets("t").context);
            await settle();
            spawn.resetHistory();

            await deactivate();

            assert.strictEqual(spawn.called, false);
            assert.strictEqual(callsTo("/shutdown").length, 0);
        });
    });

    suite("a mismatched server (#203)", () => {
        setup(() => {
            running = true;
            rejectsToken = true;
        });

        test("tells the user once, from activation on, and does not start a second server", async () => {
            const { context } = contextWithSecrets("shared-token");

            await activate(context);
            await settle();
            await commandHandler("fhirMapBuilder.ValidationWithDefaultFiles")();

            const mismatch = showError.getCalls().filter((c) => /different API token/.test(c.args[0] as string));
            assert.strictEqual(mismatch.length, 1);
            assert.strictEqual(
                showError.getCalls().filter((c) => c.args[1] === "Show log").length,
                1,
                "no startup toast on top of the mismatch one",
            );
            assert.match(showError.lastCall.args[0] as string, /^Validation error occurred: skipped: /);
            assert.strictEqual(spawn.called, false);
        });

        test("stays silent when the running server accepts the token", async () => {
            rejectsToken = false;

            await activate(contextWithSecrets("shared-token").context);
            await settle();

            assert.strictEqual(showError.called, false);
        });

        test("does not probe a server the extension starts itself", async () => {
            running = false;

            await activate(contextWithSecrets("shared-token").context);
            await settle();

            assert.strictEqual(showError.called, false);
            assert.strictEqual(callsTo("/api/matchbox/parse").length, 0);
        });

        let handlers: Map<string, () => Promise<void>>;
        setup(() => {
            handlers = new Map();
            sinon.stub(commands, "registerCommand").callsFake((id: unknown, handler: unknown) => {
                handlers.set(id as string, handler as () => Promise<void>);
                return { dispose: () => {} };
            });
        });

        function commandHandler(id: string): () => Promise<void> {
            const handler = handlers.get(id);
            assert.ok(handler, `${id} is registered`);
            return handler;
        }
    });

    suite("the map diagram command (#314)", () => {
        let handlers: Map<string, (uri?: Uri) => void>;
        let createPanel: sinon.SinonStub;
        setup(() => {
            handlers = new Map();
            sinon.stub(commands, "registerCommand").callsFake((id: unknown, handler: unknown) => {
                handlers.set(id as string, handler as (uri?: Uri) => void);
                return { dispose: () => {} };
            });
            createPanel = sinon.stub(window, "createWebviewPanel").throws(new Error("panel opened"));
        });

        test("warns and opens nothing without an FML file", async () => {
            const warn = sinon.stub(window, "showWarningMessage").resolves(undefined);
            await activate(contextWithSecrets("t").context);
            window.activeTextEditor = { document: { uri: Uri.file("/ws/a.json"), languageId: "json" } as never };

            handlers.get("fhirMapBuilder.ShowMapDiagram")!();

            assert.match(warn.firstCall.args[0] as string, /Open an FML file/);
            assert.strictEqual(createPanel.called, false);
        });

        test("opens the panel on the file of the editor title menu, or of the active FML editor", async () => {
            const { context } = contextWithSecrets("t");
            Object.assign(context, { extensionUri: Uri.file("/ext") });
            await activate(context);
            const show = handlers.get("fhirMapBuilder.ShowMapDiagram")!;

            assert.throws(() => show(Uri.file("/ws/a.fml")), /panel opened/);
            window.activeTextEditor = { document: { uri: Uri.file("/ws/b.fml"), languageId: "fml" } as never };
            assert.throws(() => show(), /panel opened/);
            assert.strictEqual(createPanel.callCount, 2);
        });
    });

    suite("the agent tools (#339)", () => {
        type Provider = {
            provideMcpServerDefinitions(token: unknown): McpHttpServerDefinition[];
            resolveMcpServerDefinition(
                server: McpHttpServerDefinition,
                token: unknown,
            ): Promise<McpHttpServerDefinition>;
        };
        let providers: Map<string, Provider>;
        let handlers: Map<string, () => Promise<void>>;
        setup(() => {
            providers = new Map();
            handlers = new Map();
            sinon.stub(lm, "registerMcpServerDefinitionProvider").callsFake((id: unknown, provider: unknown) => {
                providers.set(id as string, provider as Provider);
                return { dispose: () => {} };
            });
            sinon.stub(commands, "registerCommand").callsFake((id: unknown, handler: unknown) => {
                handlers.set(id as string, handler as () => Promise<void>);
                return { dispose: () => {} };
            });
        });

        function provider(): Provider {
            const registered = providers.get("fhirMapBuilder.agentTools");
            assert.ok(registered, "the MCP server definition provider is registered");
            return registered;
        }

        test("activation with no workspace folder starts the server and offers the agent tools, without a failure", async () => {
            const failures: unknown[] = [];
            const onFailure = (reason: unknown) => failures.push(reason);
            process.on("unhandledRejection", onFailure);
            try {
                setWorkspaceFolders(undefined);

                await activate(contextWithSecrets("t").context);
                await settle();

                assert.deepStrictEqual(failures, []);
                assert.strictEqual(spawn.calledOnce, true);
                assert.strictEqual(provider().provideMcpServerDefinitions(undefined).length, 1);
            } finally {
                process.off("unhandledRejection", onFailure);
            }
        });

        test("the definition points at /mcp of the configured port, with the token header", async () => {
            setConfig("port", 9555);
            await activate(contextWithSecrets("shared-token").context);

            const [definition] = provider().provideMcpServerDefinitions(undefined);

            assert.ok(definition instanceof McpHttpServerDefinition);
            assert.strictEqual(definition.uri.toString(), "http://127.0.0.1:9555/mcp");
            assert.deepStrictEqual(definition.headers, { "X-MapBuilder-Token": "shared-token" });
        });

        test("resolving the definition starts the validation server when none runs", async () => {
            await activate(contextWithSecrets("t").context);
            await settle();
            running = false; // the server stopped since activation
            spawn.resetHistory();
            const [definition] = provider().provideMcpServerDefinitions(undefined);

            const resolved = await provider().resolveMcpServerDefinition(definition, undefined);

            assert.strictEqual(resolved, definition);
            assert.strictEqual(spawn.calledOnce, true);
        });

        test("resolving the definition fails with the cause when the validation server cannot start", async () => {
            // VS Code hands the resolver's error to the language model: the agent learns why, not only "connection refused"
            spawnSync.returns({ stderr: 'openjdk version "16.0.2"' });
            await activate(contextWithSecrets("t").context);
            await settle();
            const [definition] = provider().provideMcpServerDefinitions(undefined);

            await assert.rejects(
                provider().resolveMcpServerDefinition(definition, undefined),
                /validation server could not start: Invalid Java version/,
            );
        });

        test("the copy command puts the MCP configuration on the clipboard and says so", async () => {
            const writeText = sinon.stub(env.clipboard, "writeText").resolves();
            setConfig("port", 9555);
            await activate(contextWithSecrets("shared-token").context);

            const copy = handlers.get("fhirMapBuilder.CopyMcpServerConfiguration");
            assert.ok(copy, "the command is registered");
            await copy();

            const configuration = JSON.parse(writeText.firstCall.args[0] as string);
            assert.deepStrictEqual(configuration.mcpServers["fhir-mapbuilder"], {
                type: "http",
                url: "http://127.0.0.1:9555/mcp",
                headers: { "X-MapBuilder-Token": "shared-token" },
            });
            assert.ok(showInfo.getCalls().some((c) => /copied/i.test(c.args[0] as string)));
        });
    });
});

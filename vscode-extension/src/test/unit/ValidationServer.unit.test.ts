/**
 * Unit suite for `src/ValidationServer.ts` (spec #280) — the module is driven only through its public interface,
 * with fake `HttpClient`, `ProcessLauncher` and `Logger`: no `vscode`, `axios` or `child_process` behind it.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import fs from "fs";
import type * as ChildProcessNS from "node:child_process";
import {
    HttpClient,
    HttpResponse,
    LaunchedProcess,
    Logger,
    ProcessLauncher,
    ValidationServer,
    ValidationServerConfig,
} from "../../ValidationServer";
import { standardTeardown } from "./_helpers";

// Raw require, as in the other suites: sinon cannot stub the `import * as` copy.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const childProcess: typeof ChildProcessNS = require("node:child_process");

const TOKEN = "the-token";

function config(overrides: Partial<ValidationServerConfig> = {}): ValidationServerConfig {
    return {
        version: "1.15.0",
        port: 9031,
        jarPath: "/ext/target/fhir-mapbuilder-validation.jar",
        javaPath: undefined,
        javaVmArgs: [],
        includeWorkingPackage: true,
        packagePath: "/ws/output/package.tgz",
        outputFolderParent: "/ws/fml-generated",
        apiToken: TOKEN,
        ...overrides,
    };
}

type Route = (url: string, headers?: Record<string, string>) => HttpResponse | Promise<HttpResponse>;

/** An HTTP fake: a running flag drives /health, `routes` answer the other endpoints by path. */
class FakeHttp implements HttpClient {
    running = false;
    /** A server that loads its packages: it answers, but is not ready. */
    starting = false;
    calls: { url: string; headers?: Record<string, string>; body?: unknown }[] = [];
    routes: Record<string, Route> = {};

    async get(url: string, headers?: Record<string, string>, _timeoutMs?: number): Promise<HttpResponse> {
        this.calls.push({ url, headers });
        const { pathname } = new URL(url);
        if (pathname === "/health") {
            if (this.starting) {
                return { status: 503, data: "Application is starting up." };
            }
            if (!this.running) {
                throw new Error("connect ECONNREFUSED");
            }
            return { status: 200, data: "UP" };
        }
        const route = this.routes[pathname];
        return route ? route(url, headers) : { status: 200, data: "" };
    }

    async post(url: string, body: unknown, headers?: Record<string, string>): Promise<HttpResponse> {
        this.calls.push({ url, headers, body });
        return this.routes[new URL(url).pathname](url, headers);
    }

    /** The declarations and withdrawals that reached the server. */
    consumerCalls: { method: string; url: string; headers: Record<string, string> }[] = [];
    /** False for a server older than the consumers (ADR 0013). */
    knowsConsumers = true;

    async put(url: string, headers: Record<string, string>, _timeoutMs: number): Promise<HttpResponse> {
        return this.consumer("PUT", url, headers);
    }

    async delete(url: string, headers: Record<string, string>, _timeoutMs: number): Promise<HttpResponse> {
        return this.consumer("DELETE", url, headers);
    }

    private consumer(method: string, url: string, headers: Record<string, string>): HttpResponse {
        if (!this.running) {
            throw new Error("connect ECONNREFUSED");
        }
        this.consumerCalls.push({ method, url, headers });
        return { status: this.knowsConsumers ? 204 : 404, data: "" };
    }

    callsTo(pathname: string) {
        return this.calls.filter((c) => new URL(c.url).pathname === pathname);
    }
}

/** The argument that gives the server its launch identifier. */
function launchIdOf(args: string[]): string {
    return args.find((arg) => /^-Dmapbuilder\.launch-id=1\.15\.0\+[0-9a-f]{12}$/.test(arg)) ?? "no launch identifier";
}

class FakeProcess implements LaunchedProcess {
    exit?: (code: number | null) => void;
    error?: (err: Error) => void;
    stdout?: (chunk: string) => void;
    stderr?: (chunk: string) => void;
    onStdout(cb: (chunk: string) => void) {
        this.stdout = cb;
    }
    onStderr(cb: (chunk: string) => void) {
        this.stderr = cb;
    }
    onExit(cb: (code: number | null) => void) {
        this.exit = cb;
    }
    onError(cb: (err: Error) => void) {
        this.error = cb;
    }
}

/** A launcher fake that records each spawn; by default the spawned server comes up at once. */
class FakeLauncher implements ProcessLauncher {
    spawns: { command: string; args: string[]; env: Record<string, string> }[] = [];
    processes: FakeProcess[] = [];
    constructor(
        private readonly http: FakeHttp,
        public comesUp = true,
    ) {}

    spawn(command: string, args: string[], env: Record<string, string>): LaunchedProcess {
        this.spawns.push({ command, args, env });
        const proc = new FakeProcess();
        this.processes.push(proc);
        if (this.comesUp) {
            this.http.running = true;
        }
        return proc;
    }
}

class FakeLogger implements Logger {
    lines: string[] = [];
    log(line: string) {
        this.lines.push(line);
    }
}

suite("ValidationServer", () => {
    let http: FakeHttp;
    let launcher: FakeLauncher;
    let logger: FakeLogger;
    let onTokenMismatch: sinon.SinonSpy;
    let spawnSync: sinon.SinonStub;

    setup(() => {
        // The Java path check stays on child_process.spawnSync (spec #280): make `java -version` answer 17 (the minimum) by default
        spawnSync = sinon.stub(childProcess, "spawnSync").returns({ stderr: 'openjdk version "17.0.9"' } as never);
        http = new FakeHttp();
        launcher = new FakeLauncher(http);
        logger = new FakeLogger();
        onTokenMismatch = sinon.spy();
    });

    teardown(standardTeardown);

    function server(overrides: Partial<ValidationServerConfig> = {}): ValidationServer {
        return new ValidationServer(config(overrides), http, launcher, logger, onTokenMismatch);
    }

    test("tells where the working package it loads is, spaces kept, without a server", () => {
        const packagePath = "C:\\Users\\Jane Doe\\ig\\output\\package.tgz";
        assert.strictEqual(server({ packagePath }).packagePath, packagePath);
        assert.strictEqual(server({ packagePath: undefined }).packagePath, undefined);
        assert.strictEqual(http.calls.length, 0);
    });

    suite("ensureRunning", () => {
        test("reuses a server that already answers /health", async () => {
            http.running = true;

            const result = await server().ensureRunning();

            assert.deepStrictEqual(result, { ok: true, data: { started: false } });
            assert.strictEqual(launcher.spawns.length, 0);
        });

        test("launches the jar on the configured port when nothing answers, then reports it started", async () => {
            const result = await server({ port: 9555, javaVmArgs: ["-Xmx4g"] }).ensureRunning();

            assert.deepStrictEqual(result, { ok: true, data: { started: true } });
            assert.deepStrictEqual(launcher.spawns, [
                {
                    command: "java",
                    args: [
                        "-Dserver.port=9555",
                        "-Dmapbuilder.stop-without-consumers=true",
                        launchIdOf(launcher.spawns[0].args),
                        "-Dfile.encoding=UTF-8",
                        "-Xmx4g",
                        "-jar",
                        "/ext/target/fhir-mapbuilder-validation.jar",
                        "-ig",
                        "/ws/output/package.tgz",
                    ],
                    env: { MAPBUILDER_API_TOKEN: TOKEN },
                },
            ]);
            assert.ok(http.calls.every((c) => c.url.startsWith("http://127.0.0.1:9555/")));
        });

        test("leaves the working package out when it is excluded or there is none", async () => {
            await server({ includeWorkingPackage: false }).ensureRunning();
            http.running = false;
            await server({ packagePath: undefined }).ensureRunning();

            assert.ok(launcher.spawns.every((s) => !s.args.includes("-ig")));
        });

        test("two calls during one start share a single launch", async () => {
            const s = server();

            const [first, second] = await Promise.all([s.ensureRunning(), s.ensureRunning()]);

            assert.strictEqual(launcher.spawns.length, 1);
            assert.deepStrictEqual(first, { ok: true, data: { started: true } });
            assert.deepStrictEqual(second, first);
        });

        test("launches again once a crashed server stops answering", async () => {
            const s = server();
            await s.ensureRunning();
            http.running = false; // the server crashed

            const result = await s.ensureRunning();

            assert.deepStrictEqual(result, { ok: true, data: { started: true } });
            assert.strictEqual(launcher.spawns.length, 2);
        });

        suite("an invalid Java is reported, not launched", () => {
            async function failureOf(javaPath: string | undefined): Promise<string> {
                const result = await server({ javaPath }).ensureRunning();
                assert.strictEqual(launcher.spawns.length, 0, "nothing is spawned");
                return result.ok ? "<ok>" : result.message;
            }

            test("the java on the PATH cannot be run", async () => {
                spawnSync.returns({ error: new Error("spawn java ENOENT") });
                assert.strictEqual(await failureOf(undefined), "Java could not be run (java): spawn java ENOENT");
            });

            test("the java is older than 17", async () => {
                spawnSync.returns({ stderr: 'openjdk version "16.0.2"' });
                assert.strictEqual(await failureOf(undefined), "Invalid Java version. Expected >= 17, got 16");
            });

            test("the java prints no version", async () => {
                spawnSync.returns({ stderr: "no version here" });
                assert.strictEqual(await failureOf(undefined), "Invalid Java version. Expected >= 17, got unknown");
            });

            test("the configured path does not exist", async () => {
                sinon.stub(fs, "existsSync").returns(false);
                assert.strictEqual(await failureOf("/no/java"), "Java executable not found: /no/java");
            });

            test("the configured path is not executable", async () => {
                sinon.stub(fs, "existsSync").returns(true);
                sinon.stub(fs, "accessSync").throws(new Error("EACCES"));
                assert.strictEqual(
                    await failureOf("/opt/jdk/bin/java"),
                    "Java executable is not executable: /opt/jdk/bin/java",
                );
            });

            test("the configured path is not a java program", async () => {
                sinon.stub(fs, "existsSync").returns(true);
                sinon.stub(fs, "accessSync").returns(undefined);
                assert.strictEqual(await failureOf("/usr/bin/node"), "Not a java program: /usr/bin/node");
            });

            test("a valid configured path is launched quoted, for the shell", async () => {
                sinon.stub(fs, "existsSync").returns(true);
                sinon.stub(fs, "accessSync").returns(undefined);

                await server({ javaPath: "/opt/my jdk/bin/java" }).ensureRunning();

                assert.strictEqual(launcher.spawns[0].command, '"/opt/my jdk/bin/java"');
            });
        });

        suite("waiting for /health", () => {
            let clock: sinon.SinonFakeTimers;

            setup(() => {
                clock = sinon.useFakeTimers();
                launcher.comesUp = false;
            });

            test("notices within a second that /health answers", async () => {
                let result: unknown;
                void server()
                    .ensureRunning()
                    .then((settled) => (result = settled));
                await clock.tickAsync(21_300);
                assert.strictEqual(result, undefined);
                http.running = true;
                await clock.tickAsync(1000);

                assert.deepStrictEqual(result, { ok: true, data: { started: true } });
            });

            test("gives up after 400 s", async () => {
                let settled = false;
                const pending = server().ensureRunning();
                void pending.then(() => (settled = true));
                await clock.tickAsync(399_000);
                assert.strictEqual(settled, false, "still waiting");
                await clock.tickAsync(1000);

                const result = await pending;
                assert.match(!result.ok ? result.message : "", /did not start within the expected time/);
            });

            test("does not wait longer when /health is slow to fail", async () => {
                const get = http.get.bind(http);
                sinon.stub(http, "get").callsFake(async (...args) => {
                    await new Promise((resolve) => setTimeout(resolve, 2000));
                    return get(...args);
                });
                let settled = false;
                void server()
                    .ensureRunning()
                    .then(() => (settled = true));
                await clock.tickAsync(405_000);

                assert.strictEqual(settled, true);
            });

            test("does not wait longer when /health never answers", async () => {
                sinon.stub(http, "get").callsFake(
                    (_url, _headers, timeoutMs?: number) =>
                        new Promise((_, reject) => {
                            // As axios does: without a timeout, it waits for ever
                            if (launcher.spawns.length === 0) {
                                reject(new Error("connect ECONNREFUSED"));
                            } else if (timeoutMs !== undefined) {
                                setTimeout(() => reject(new Error("timeout")), timeoutMs);
                            }
                        }),
                );
                let settled = false;
                void server()
                    .ensureRunning()
                    .then(() => (settled = true));
                await clock.tickAsync(410_000);

                assert.strictEqual(settled, true);
            });

            test("does not log each attempt", async () => {
                const pending = server().ensureRunning();
                await clock.tickAsync(1000);
                const logged = logger.lines.length;
                await clock.tickAsync(60_000);
                assert.strictEqual(logger.lines.length, logged);
                http.running = true;
                await clock.tickAsync(1000);
                await pending;
            });

            test("stops waiting as soon as the process exits, with its exit code", async () => {
                const pending = server().ensureRunning();
                await clock.tickAsync(0);
                launcher.processes[0].exit?.(1);
                await clock.tickAsync(0); // not the next attempt: right away

                const result = await pending;
                assert.deepStrictEqual(result, {
                    ok: false,
                    message: "the validation server exited with code 1 before it was ready. See the log for details.",
                });
            });

            test("stops waiting when the process cannot be spawned", async () => {
                const pending = server().ensureRunning();
                await clock.tickAsync(0);
                launcher.processes[0].error?.(new Error("spawn EACCES"));
                await clock.tickAsync(0); // not the next attempt: right away

                assert.deepStrictEqual(await pending, {
                    ok: false,
                    message: "the validation server could not be started: spawn EACCES",
                });
            });
        });
    });

    suite("API token", () => {
        const rejectToken: Route = () => ({ status: 401, data: "" });

        test("is sent on every call but /health", async () => {
            const s = server();
            await s.validateStructureMap("/ws/a.fml");
            await s.parseStructureMap("/ws/a.fml");

            for (const call of http.calls) {
                const expected = new URL(call.url).pathname === "/health" ? undefined : { "X-MapBuilder-Token": TOKEN };
                assert.deepStrictEqual(call.headers, expected, call.url);
            }
        });

        test("is probed on a server that was already running, with a parameterless protected call", async () => {
            http.running = true;

            const result = await server().ensureRunning();

            assert.deepStrictEqual(result, { ok: true, data: { started: false } });
            const probes = http.callsTo("/api/matchbox/parse");
            assert.strictEqual(probes.length, 1);
            assert.strictEqual(new URL(probes[0].url).search, "");
            assert.deepStrictEqual(probes[0].headers, { "X-MapBuilder-Token": TOKEN });
        });

        test("is not probed on a server this window started", async () => {
            await server().ensureRunning();

            assert.strictEqual(http.callsTo("/api/matchbox/parse").length, 0);
        });

        test("is probed once, not before every call", async () => {
            http.running = true;
            const s = server();
            await s.ensureRunning();
            await s.validateStructureMap("/ws/a.fml");

            assert.strictEqual(http.callsTo("/api/matchbox/parse").length, 1);
        });

        test("a probe that cannot reach the server is inconclusive", async () => {
            http.running = true;
            http.routes["/api/matchbox/parse"] = () => {
                throw new Error("timeout of 5000ms exceeded");
            };

            assert.deepStrictEqual(await server().ensureRunning(), { ok: true, data: { started: false } });
            assert.strictEqual(onTokenMismatch.called, false);
        });

        test("a 401 to the probe reports a mismatched server", async () => {
            http.running = true;
            http.routes["/api/matchbox/parse"] = rejectToken;

            const result = await server({ port: 9555 }).ensureRunning();

            assert.deepStrictEqual(result, {
                ok: false,
                message: "the validation server on port 9555 rejected the API token.",
            });
            assert.strictEqual(onTokenMismatch.callCount, 1);
        });

        test("a 401 to a regular call reports a mismatched server", async () => {
            const s = server();
            await s.ensureRunning(); // started here: no probe
            http.routes["/api/matchbox/validate"] = rejectToken;

            const result = await s.validateStructureMap("/ws/a.fml");

            assert.strictEqual(result.ok, false);
            assert.strictEqual(onTokenMismatch.callCount, 1);
        });

        test("once mismatched, reports it a single time and sends no further request", async () => {
            http.running = true;
            http.routes["/api/matchbox/parse"] = rejectToken;
            const s = server();
            await s.ensureRunning();
            const sent = http.calls.length;

            const results = [
                await s.ensureRunning(),
                await s.validateStructureMap("/ws/a.fml"),
                await s.parseStructureMap("/ws/a.fml"),
                await s.resetAndLoadEngine(),
            ];
            await s.withdraw();

            assert.strictEqual(onTokenMismatch.callCount, 1);
            assert.strictEqual(http.calls.length, sent);
            for (const result of results) {
                assert.deepStrictEqual(result, {
                    ok: false,
                    message: "skipped: the validation server on port 9031 rejected the API token.",
                });
            }
        });
    });

    suite("evaluateFhirPath", () => {
        const PATH = "/api/matchbox/evaluateFhirPath";
        const REQUEST = {
            expression: "%v + 'secretexpression'",
            data: "/ws/in.json",
            variables: { v: { type: "string", value: "secretvalue" } },
        };
        const answer = (status: number, data: unknown) => (http.routes[PATH] = () => ({ status, data }));

        test("starts the server first, then posts the request with the token and gives the items", async () => {
            const items = [{ type: "string", value: "secretanswer" }];
            answer(200, { items });

            assert.deepStrictEqual(await server().evaluateFhirPath(REQUEST), {
                ok: true,
                data: { items, variables: REQUEST.variables },
            });
            assert.strictEqual(launcher.spawns.length, 1);
            const [call] = http.callsTo(PATH);
            assert.deepStrictEqual(call.body, REQUEST);
            assert.deepStrictEqual(call.headers, { "X-MapBuilder-Token": TOKEN });
            assert.doesNotMatch(logger.lines.join("\n"), /secret/);
        });

        test("reads the variables without a value, and logs nothing of the failure", async () => {
            http.running = true;
            answer(422, {
                type: "urn:fhir-mapbuilder:problem:fhirpath",
                detail: "No value for %secretname.",
                unboundVariables: ["secretname"],
            });

            assert.deepStrictEqual(await server().evaluateFhirPath(REQUEST), {
                ok: false,
                message: "No value for %secretname.",
                problem: {
                    type: "fhirpath",
                    detail: "No value for %secretname.",
                    unboundVariables: ["secretname"],
                },
            });
            assert.doesNotMatch(logger.lines.join("\n"), /secret/);
        });

        test("gives the variables the server used, and why it could not use the map", async () => {
            http.running = true;
            const data = { items: [], variables: { nom: { type: "HumanName", path: "Patient.name[0]" } } };
            answer(200, data);
            assert.deepStrictEqual(await server().evaluateFhirPath(REQUEST), { ok: true, data });
            answer(200, { ...data, mapNotUsed: "The map does not parse." });
            assert.deepStrictEqual(await server().evaluateFhirPath(REQUEST), {
                ok: true,
                data: { ...data, mapNotUsed: "The map does not parse." },
            });
        });

        test("reads the candidates of the variables, the suggestion and why the map was not used", async () => {
            http.running = true;
            const help = {
                unboundVariables: ["nom", "id"],
                candidates: {
                    nom: { elements: [{ label: "Dupont", type: "HumanName", path: "Patient.name[0]" }] },
                    id: { elements: [], reason: "produced-by-map" },
                },
                suggestion: "Write its type.",
                mapNotUsed: "Too long.",
            };
            answer(422, { type: "urn:fhir-mapbuilder:problem:fhirpath", detail: "No value.", ...help });
            const result = await server().evaluateFhirPath(REQUEST);
            assert.deepStrictEqual(result.ok ? undefined : result.problem, {
                type: "fhirpath",
                detail: "No value.",
                ...help,
            });
        });

        test("reads the position of a syntax error, and invalid data", async () => {
            http.running = true;
            answer(422, { type: "urn:fhir-mapbuilder:problem:fhirpath", detail: "Unknown", line: 1, column: 13 });
            assert.deepStrictEqual(await server().evaluateFhirPath(REQUEST), {
                ok: false,
                message: "line 1, column 13: Unknown",
                problem: { type: "fhirpath", detail: "Unknown", line: 1, column: 13 },
            });
            answer(422, { type: "urn:fhir-mapbuilder:problem:data-invalid", detail: "Not JSON" });
            assert.deepStrictEqual(await server().evaluateFhirPath(REQUEST), {
                ok: false,
                message: "Not JSON",
                problem: { type: "data-invalid", detail: "Not JSON" },
            });
        });

        test("fails on an answer without items, an older server, a rejected token and no answer", async () => {
            http.running = true;
            const message = async () => {
                const result = await server().evaluateFhirPath(REQUEST);
                return result.ok ? "ok" : result.message;
            };
            answer(200, "");
            assert.match(await message(), /no list of items/);
            answer(404, { status: 404 });
            assert.match(await message(), /older than the extension/);
            answer(401, {});
            assert.match(await message(), /rejected the API token/);
            http.routes[PATH] = () => Promise.reject(new Error("socket hang up"));
            assert.strictEqual(await message(), "socket hang up");
        });
    });

    suite("parseStructureMap", () => {
        const STRUCTURE_MAP = {
            resourceType: "StructureMap",
            url: "http://example.org/StructureMap/a",
            group: [{ name: "Patient", rule: [{ name: "copyName" }] }],
        };

        test("starts the server first, then calls /parse with the file", async () => {
            http.routes["/api/matchbox/parse"] = () => ({ status: 200, data: STRUCTURE_MAP });

            const result = await server().parseStructureMap("/ws/a b.fml");

            assert.deepStrictEqual(result, { ok: true, data: STRUCTURE_MAP });
            assert.strictEqual(launcher.spawns.length, 1);
            const [call] = http.callsTo("/api/matchbox/parse");
            assert.match(call.url, /\?source=%2Fws%2Fa%20b\.fml$/);
            assert.deepStrictEqual(call.headers, { "X-MapBuilder-Token": TOKEN });
        });

        test("fails when the server answers something else than a StructureMap", async () => {
            http.running = true;
            http.routes["/api/matchbox/parse"] = () => ({ status: 200, data: "structureMap is parsed!" });

            assert.deepStrictEqual(await server().parseStructureMap("/ws/a.fml"), {
                ok: false,
                message: "the validation server answered no StructureMap for /ws/a.fml",
            });
        });

        test("reads an FML syntax problem: its position and text, for the diagnostic and the toast", async () => {
            http.running = true;
            http.routes["/api/matchbox/parse"] = () => ({
                status: 422,
                data: {
                    type: "urn:fhir-mapbuilder:problem:fml-syntax",
                    title: "FML syntax error",
                    status: 422,
                    detail: 'Found "tgt" expecting ";"',
                    line: 7,
                    column: 18,
                },
            });

            assert.deepStrictEqual(await server().parseStructureMap("/ws/a.fml"), {
                ok: false,
                message: 'line 7, column 18: Found "tgt" expecting ";"',
                problem: { type: "fml-syntax", detail: 'Found "tgt" expecting ";"', line: 7, column: 18 },
            });
        });

        test("does not take a problem type it does not know for one it does", async () => {
            http.running = true;
            http.routes["/api/matchbox/parse"] = () => ({
                status: 500,
                data: { type: "urn:fhir-mapbuilder:problem:from-the-future", status: 500, detail: "new" },
            });

            const result = await server().parseStructureMap("/ws/a.fml");

            assert.strictEqual(result.ok, false);
            assert.strictEqual(!result.ok && result.problem, undefined);
        });

        test("reads a problem without a position", async () => {
            http.running = true;
            http.routes["/api/matchbox/parse"] = () => ({
                status: 500,
                data: {
                    type: "urn:fhir-mapbuilder:problem:file-unreadable",
                    status: 500,
                    detail: "The FML file could not be read. See the validation server logs.",
                },
            });

            assert.deepStrictEqual(await server().parseStructureMap("/ws/a.fml"), {
                ok: false,
                message: "The FML file could not be read. See the validation server logs.",
                problem: {
                    type: "file-unreadable",
                    detail: "The FML file could not be read. See the validation server logs.",
                },
            });
        });

        test("reports the parse error the server returns", async () => {
            http.running = true;
            http.routes["/api/matchbox/parse"] = () => ({ status: 500, data: "Unexpected error: bad group" });

            assert.deepStrictEqual(await server().parseStructureMap("/ws/a.fml"), {
                ok: false,
                message: "HTTP 500: Unexpected error: bad group",
            });
        });
    });

    suite("resetAndLoadEngine", () => {
        const LOAD = {
            loaded: ["aphp.fhir.fr.dm#0.1.0", "hl7.fhir.fr.core#2.1.0"],
            missing: [{ package: "aphp.fhir.fr.edsh#dev", reason: "Not found in the package cache." }],
        };

        test("loads the working package and returns what the server loaded and could not find", async () => {
            http.running = true;
            http.routes["/api/matchbox/resetAndLoadEngine"] = () => ({ status: 200, data: LOAD });

            const result = await server().resetAndLoadEngine();

            assert.deepStrictEqual(result, { ok: true, data: LOAD });
            const [call] = http.callsTo("/api/matchbox/resetAndLoadEngine");
            assert.strictEqual(new URL(call.url).searchParams.get("path"), "/ws/output/package.tgz");
            assert.deepStrictEqual(call.headers, { "X-MapBuilder-Token": TOKEN });
        });

        test("fails with the server's problem when the package itself cannot be loaded", async () => {
            http.running = true;
            http.routes["/api/matchbox/resetAndLoadEngine"] = () => ({
                status: 500,
                data: {
                    type: "urn:fhir-mapbuilder:problem:package-unloadable",
                    title: "IG package unloadable",
                    status: 500,
                    detail: "The IG package could not be loaded. See the validation server logs.",
                },
            });

            const result = await server().resetAndLoadEngine();

            assert.deepStrictEqual(result, {
                ok: false,
                message: "The IG package could not be loaded. See the validation server logs.",
                problem: {
                    type: "package-unloadable",
                    detail: "The IG package could not be loaded. See the validation server logs.",
                },
            });
        });

        test("fails when the answer does not say what was loaded", async () => {
            http.running = true;
            http.routes["/api/matchbox/resetAndLoadEngine"] = () => ({ status: 200, data: true });

            const result = await server().resetAndLoadEngine();

            assert.deepStrictEqual(result, {
                ok: false,
                message: "the validation server gave no account of what it loaded from /ws/output/package.tgz",
            });
        });

        test("starts the server first", async () => {
            http.routes["/api/matchbox/resetAndLoadEngine"] = () => ({ status: 200, data: LOAD });

            assert.strictEqual((await server().resetAndLoadEngine()).ok, true);
            assert.strictEqual(launcher.spawns.length, 1);
        });

        test("fails without calling the server when there is no package to load", async () => {
            http.running = true;

            const result = await server({ packagePath: undefined }).resetAndLoadEngine();

            assert.deepStrictEqual(result, { ok: false, message: "no workspace folder, so no package to load" });
            assert.strictEqual(http.callsTo("/api/matchbox/resetAndLoadEngine").length, 0);
        });
    });

    suite("server consumers (ADR 0013)", () => {
        let clock: sinon.SinonFakeTimers;

        setup(() => {
            clock = sinon.useFakeTimers();
        });

        test("the window declares itself with the token, whether it launched the server or not", async () => {
            for (const running of [false, true]) {
                http.consumerCalls = [];
                http.running = running;
                await server().ensureRunning();

                assert.strictEqual(http.consumerCalls.length, 1);
                const [{ method, url, headers }] = http.consumerCalls;
                assert.strictEqual(method, "PUT");
                assert.match(url, /^http:\/\/127\.0\.0\.1:9031\/consumers\/[0-9a-f-]{36}$/);
                assert.deepStrictEqual(headers, { "X-MapBuilder-Token": TOKEN });
            }
        });

        test("two windows have two identifiers", async () => {
            await server().ensureRunning();
            await server().ensureRunning();
            assert.notStrictEqual(http.consumerCalls[0].url, http.consumerCalls[1].url);
        });

        test("it renews every 20 s with the same call, however many requests it makes, and logs nothing", async () => {
            const s = server();
            await s.ensureRunning();
            await s.parseStructureMap("/ws/a.fml");
            const logged = logger.lines.length;
            await clock.tickAsync(60_000);

            assert.strictEqual(http.consumerCalls.length, 1 + 3);
            assert.strictEqual(new Set(http.consumerCalls.map(({ method, url }) => method + url)).size, 1);
            assert.strictEqual(logger.lines.length, logged);
        });

        test("a renewal never launches a server, and reaches the one another window launched", async () => {
            await server().ensureRunning();
            http.running = false;
            await clock.tickAsync(40_000);
            assert.strictEqual(launcher.spawns.length, 1);

            http.running = true;
            http.consumerCalls = [];
            await clock.tickAsync(20_000);
            assert.deepStrictEqual(
                http.consumerCalls.map(({ method }) => method),
                ["PUT"],
            );
        });

        test("the window declares itself at once to a server it launches again", async () => {
            const s = server();
            await s.ensureRunning();
            http.running = false;
            http.consumerCalls = [];
            await s.ensureRunning();

            assert.strictEqual(launcher.spawns.length, 2);
            assert.strictEqual(http.consumerCalls.length, 1);
            await clock.tickAsync(20_000);
            assert.strictEqual(http.consumerCalls.length, 2, "a single renewal goes on");
        });

        test("a window that closes withdraws, does not stop the server, and renews no more", async () => {
            const s = server();
            await s.ensureRunning();
            await s.withdraw();
            await clock.tickAsync(60_000);

            const [declared, withdrawn, ...others] = http.consumerCalls;
            assert.strictEqual(withdrawn.method, "DELETE");
            assert.strictEqual(withdrawn.url, declared.url);
            assert.deepStrictEqual(withdrawn.headers, { "X-MapBuilder-Token": TOKEN });
            assert.deepStrictEqual(others, []);
            assert.strictEqual(http.callsTo("/shutdown").length, 0);
        });

        test("it withdraws only after a declaration under way", async () => {
            const s = server();
            await s.ensureRunning();
            const order: string[] = [];
            sinon.stub(http, "put").callsFake(async () => {
                await new Promise((resolve) => setTimeout(resolve, 500));
                order.push("declared");
                return { status: 204, data: "" };
            });
            sinon.stub(http, "delete").callsFake(async () => {
                order.push("withdrawn");
                return { status: 204, data: "" };
            });
            await clock.tickAsync(20_000);
            const closed = s.withdraw();
            await clock.tickAsync(500);
            await closed;

            assert.deepStrictEqual(order, ["declared", "withdrawn"]);
        });

        test("it stops a server too old to know consumers", async () => {
            http.knowsConsumers = false;
            const s = server();
            await s.ensureRunning();
            await s.withdraw();

            assert.deepStrictEqual(http.callsTo("/shutdown")[0].headers, { "X-MapBuilder-Token": TOKEN });
        });

        test("a window that closes during the start does not declare itself afterwards", async () => {
            launcher.comesUp = false;
            const s = server();
            const start = s.ensureRunning();
            await clock.tickAsync(1000);
            await s.withdraw();
            http.running = true;
            await clock.tickAsync(60_000);
            await start;

            assert.deepStrictEqual(http.consumerCalls, []);
        });

        test("a window that closes launches nothing, with or without a server before", async () => {
            await server().withdraw();
            assert.strictEqual(http.calls.length, 0);

            const s = server();
            await s.ensureRunning();
            http.running = false;
            await s.withdraw();
            assert.strictEqual(launcher.spawns.length, 1);
            assert.strictEqual(http.callsTo("/shutdown").length, 0);
        });

        test("a window that opens with another one waits for the server of the other, and declares itself", async () => {
            launcher.comesUp = false;
            const start = server().ensureRunning();
            await clock.tickAsync(500);
            // The other window's server got the port first, so this one's ends
            http.starting = true;
            launcher.processes[0].exit?.(1);
            await clock.tickAsync(5000);
            assert.deepStrictEqual(http.consumerCalls, []);

            http.starting = false;
            http.running = true;
            await clock.tickAsync(1000);
            assert.deepStrictEqual(await start, { ok: true, data: { started: false } });
            assert.strictEqual(launcher.spawns.length, 1);
            assert.strictEqual(http.consumerCalls.length, 1);
            assert.strictEqual(http.callsTo("/api/matchbox/parse").length, 1, "the token of the other is probed");
        });

        test("a window whose token is rejected neither declares itself nor withdraws", async () => {
            http.running = true;
            http.routes["/api/matchbox/parse"] = () => ({ status: 401, data: "" });
            const s = server();
            await s.ensureRunning();
            await s.withdraw();

            assert.deepStrictEqual(http.consumerCalls, []);
            assert.strictEqual(http.callsTo("/shutdown").length, 0);
        });
    });

    suite("restart (ADR 0013)", () => {
        const { jarPath, javaPath, javaVmArgs, includeWorkingPackage } = config();
        const SETTINGS = { jarPath, javaPath, javaVmArgs, includeWorkingPackage };
        let clock: sinon.SinonFakeTimers;

        setup(() => {
            clock = sinon.useFakeTimers();
            http.routes["/shutdown"] = () => {
                // As the server does: it still answers for a while
                setTimeout(() => (http.running = false), 3000);
                return { status: 200, data: "Application is shutting down..." };
            };
        });

        async function settled<T>(promise: Promise<T>, ms: number): Promise<T> {
            await clock.tickAsync(ms);
            return promise;
        }

        test("stops the server, waits until it no longer answers, and launches it with the new settings", async () => {
            const s = server();
            await s.ensureRunning();
            const restarted = s.restart({ ...SETTINGS, javaVmArgs: ["-Xmx8g"] });
            await clock.tickAsync(2000);
            assert.strictEqual(launcher.spawns.length, 1, "the port is not free yet");

            assert.deepStrictEqual(await settled(restarted, 5000), { ok: true, data: { started: true } });
            assert.deepStrictEqual(http.callsTo("/shutdown")[0].headers, { "X-MapBuilder-Token": TOKEN });
            assert.strictEqual(launcher.spawns.length, 2);
            assert.ok(launcher.spawns[1].args.includes("-Xmx8g"));
            assert.notStrictEqual(launchIdOf(launcher.spawns[1].args), launchIdOf(launcher.spawns[0].args));
        });

        test("the calls made meanwhile wait for the new server, and launch no other", async () => {
            const s = server();
            await s.ensureRunning();
            const restarted = s.restart(SETTINGS);
            await clock.tickAsync(3500);
            const validated = s.validateStructureMap("/ws/a.fml");
            await clock.tickAsync(5000);

            assert.strictEqual((await restarted).ok, true);
            assert.strictEqual((await validated).ok, true);
            assert.strictEqual(launcher.spawns.length, 2);
        });

        test("the window declares itself at once to the new server", async () => {
            const s = server();
            await s.ensureRunning();
            http.consumerCalls = [];
            await settled(s.restart(SETTINGS), 5000);
            assert.deepStrictEqual(
                http.consumerCalls.map(({ method }) => method),
                ["PUT"],
            );
        });

        test("launches the server when none runs, without asking anything to stop", async () => {
            assert.deepStrictEqual(await server().restart(SETTINGS), { ok: true, data: { started: true } });
            assert.strictEqual(http.callsTo("/shutdown").length, 0);
        });

        test("does nothing more when the command itself has just launched the server", async () => {
            const s = server();
            void s.ensureRunning();
            assert.deepStrictEqual(await s.restart(SETTINGS), { ok: true, data: { started: true } });
            assert.strictEqual(launcher.spawns.length, 1);
        });

        test("restarts after a start under way whose settings have changed", async () => {
            const s = server();
            void s.ensureRunning();
            await settled(s.restart({ ...SETTINGS, includeWorkingPackage: false }), 5000);
            assert.strictEqual(launcher.spawns.length, 2);
            assert.ok(!launcher.spawns[1].args.includes("-ig"));
        });

        test("says when another window has launched its server first", async () => {
            const s = server();
            await s.ensureRunning();
            http.routes["/shutdown"] = () => {
                const get = http.get.bind(http);
                // One refused connection, then the server of the other window
                const stub = sinon.stub(http, "get");
                stub.onFirstCall().rejects(new Error("connect ECONNREFUSED"));
                stub.callsFake(get);
                return { status: 200, data: "" };
            };
            assert.deepStrictEqual(await s.restart(SETTINGS), { ok: true, data: { started: false } });
            assert.strictEqual(launcher.spawns.length, 1);
        });

        test("fails, launching nothing, when the server refuses or does not stop", async () => {
            const s = server();
            await s.ensureRunning();
            http.routes["/shutdown"] = () => ({ status: 500, data: "boom" });
            assert.deepStrictEqual(await s.restart(SETTINGS), { ok: false, message: "HTTP 500: boom" });

            http.routes["/shutdown"] = () => ({ status: 200, data: "" });
            const result = await settled(s.restart(SETTINGS), 62_000);
            assert.match(!result.ok ? result.message : "", /did not stop within the expected time/);
            assert.strictEqual(launcher.spawns.length, 1);
        });

        test("does not stop a server that works when the Java of the new settings is not valid", async () => {
            const s = server();
            await s.ensureRunning();
            const result = await s.restart({ ...SETTINGS, javaPath: "/nowhere/java" });
            assert.match(!result.ok ? result.message : "", /Java executable not found/);
            assert.strictEqual(http.callsTo("/shutdown").length, 0);
        });

        test("does not stop a server that rejects the token", async () => {
            http.running = true;
            http.routes["/api/matchbox/parse"] = () => ({ status: 401, data: "" });
            const s = server();
            await s.ensureRunning();
            assert.strictEqual((await s.restart(SETTINGS)).ok, false);
            assert.strictEqual(http.callsTo("/shutdown").length, 0);
            assert.strictEqual(onTokenMismatch.callCount, 1);
        });
    });

    suite("the running server and this window", () => {
        /** The identifier that a window with this configuration gives the server it launches. */
        async function launchId(overrides: Partial<ValidationServerConfig> = {}): Promise<string> {
            const other = new FakeHttp();
            const otherLauncher = new FakeLauncher(other);
            const window = new ValidationServer(config(overrides), other, otherLauncher, logger, onTokenMismatch);
            await window.ensureRunning();
            return launchArgument(otherLauncher.spawns[0].args);
        }

        function launchArgument(args: string[]): string {
            const prefix = "-Dmapbuilder.launch-id=";
            return args.find((arg) => arg.startsWith(prefix))!.slice(prefix.length);
        }

        async function difference(answer: HttpResponse): Promise<string | undefined> {
            http.running = true;
            http.routes["/server"] = () => answer;
            return server().launchDifference();
        }

        const state = (id: string | null, consumers: string[] = []) => ({
            status: 200,
            data: { consumers, launchId: id },
        });

        test("do not differ with the same version and settings, whatever the package", async () => {
            const same = await launchId({ packagePath: "/other/output/package.tgz", includeWorkingPackage: false });
            assert.strictEqual(await difference(state(same)), undefined);
        });

        test("differ by the version of the extension, first", async () => {
            assert.strictEqual(await difference(state(await launchId({ version: "1.14.0" }))), "version");
            assert.strictEqual(
                await difference(state(await launchId({ version: "1.15.0-beta", javaVmArgs: ["-Xmx8g"] }))),
                "version",
            );
        });

        test("differ by the Java settings", async () => {
            assert.strictEqual(await difference(state(await launchId({ javaVmArgs: ["-Xmx8g"] }))), "settings");
            const java = sinon.stub(fs, "existsSync").returns(true);
            sinon.stub(fs, "accessSync").returns(undefined);
            const other = await launchId({ javaPath: "/jdk/bin/java" });
            java.restore();
            assert.strictEqual(await difference(state(other)), "settings");
        });

        test("differ when the server is too old to say its state", async () => {
            assert.strictEqual(await difference({ status: 404, data: "" }), "version");
        });

        test("do not differ for a jar started by hand, nor when the server does not say", async () => {
            assert.strictEqual(await difference(state(null)), undefined);
            assert.strictEqual(await difference({ status: 500, data: "" }), undefined);
            assert.strictEqual(await difference({ status: 200, data: "" }), undefined);
        });

        test("the other consumers are counted without this window", async () => {
            const s = server();
            await s.ensureRunning();
            const own = http.consumerCalls[0].url.split("/").at(-1)!;
            http.routes["/server"] = () => state(null, ["one", own, "two"]);
            assert.strictEqual(await s.otherConsumers(), 2);
            http.routes["/server"] = () => ({ status: 404, data: "" });
            assert.strictEqual(await s.otherConsumers(), undefined, "too old to say");
            http.running = false;
            http.routes["/server"] = () => Promise.reject(new Error("connect ECONNREFUSED"));
            assert.strictEqual(await s.otherConsumers(), 0, "no server");
        });
    });

    suite("validateStructureMap", () => {
        test("starts the server first, then calls /validate with the source, data and output folder", async () => {
            const result = await server({ port: 9555 }).validateStructureMap("/ws/my map.fml", "/ws/in.json");

            assert.deepStrictEqual(result, { ok: true, data: undefined });
            assert.strictEqual(launcher.spawns.length, 1);
            const [call] = http.callsTo("/api/matchbox/validate");
            const url = new URL(call.url);
            assert.strictEqual(url.origin, "http://127.0.0.1:9555");
            assert.strictEqual(url.searchParams.get("source"), "/ws/my map.fml");
            assert.strictEqual(url.searchParams.get("data"), "/ws/in.json");
            assert.strictEqual(url.searchParams.get("output"), "/ws/fml-generated");
            assert.deepStrictEqual(call.headers, { "X-MapBuilder-Token": TOKEN });
        });

        test("gives the result report and its file", async () => {
            http.running = true;
            const findings = [{ level: "ERROR", message: "boom" }];
            http.routes["/api/matchbox/validate"] = () => ({
                status: 200,
                data: {
                    transformationResult: { resourceType: "Patient" },
                    qualityReport: [],
                    resultReport: { status: "partially-checked", reason: "Profile not found", findings },
                    resultReportFile: "/ws/fml-generated/t_result-report.json",
                },
            });

            const result = await server().validateStructureMap("/ws/map.fml", "/ws/in.json");

            assert.deepStrictEqual(result, {
                ok: true,
                data: {
                    status: "partially-checked",
                    reason: "Profile not found",
                    findings,
                    file: "/ws/fml-generated/t_result-report.json",
                },
            });
        });

        test("reads the missing definitions, without the entries it does not understand", async () => {
            http.running = true;
            const missing = { url: "http://example.org/StructureDefinition/A", mode: "source" };
            const body = { type: "urn:fhir-mapbuilder:problem:definition-missing", detail: "A is missing." };
            const problem = async (missingDefinitions: unknown) => {
                http.routes["/api/matchbox/validate"] = () => ({
                    status: 422,
                    data: { ...body, missingDefinitions },
                });
                const result = await server().validateStructureMap("/ws/map.fml", "/ws/in.json");
                return result.ok ? undefined : result.problem;
            };
            const expected = { type: "definition-missing", detail: "A is missing." };

            assert.deepStrictEqual(await problem([missing, null, { url: 1, mode: "source" }, { url: "B" }]), {
                ...expected,
                missingDefinitions: [missing],
            });
            assert.deepStrictEqual(await problem([]), expected);
            assert.deepStrictEqual(await problem("A"), expected);
        });

        test("succeeds without a result report on the text of an older server", async () => {
            http.running = true;
            http.routes["/api/matchbox/validate"] = () => ({
                status: 200,
                data: "Validation and transformation are OK",
            });

            const result = await server().validateStructureMap("/ws/map.fml", "/ws/in.json");

            assert.deepStrictEqual(result, { ok: true, data: undefined });
        });

        for (const [answer, data] of [
            ["no report", { transformationResult: {} }],
            ["an unknown status", { resultReport: { status: "new", findings: [] }, resultReportFile: "/r.json" }],
            ["no findings", { resultReport: { status: "checked" }, resultReportFile: "/r.json" }],
        ] as const) {
            test(`does not take for a success an answer with ${answer}`, async () => {
                http.running = true;
                http.routes["/api/matchbox/validate"] = () => ({ status: 200, data });

                const result = await server().validateStructureMap("/ws/map.fml", "/ws/in.json");

                assert.deepStrictEqual(result, {
                    ok: false,
                    message: "the validation server gave a result report the extension cannot read, for /ws/map.fml",
                });
            });
        }

        test("leaves the data parameter out when there is no data file", async () => {
            http.running = true;

            await server().validateStructureMap("/ws/map.fml", "");

            const url = new URL(http.callsTo("/api/matchbox/validate")[0].url);
            assert.strictEqual(url.searchParams.has("data"), false);
        });

        test("turns an HTTP error into a failure carrying the server's message", async () => {
            http.running = true;
            http.routes["/api/matchbox/validate"] = () => ({ status: 500, data: "Error during validation: boom" });

            const result = await server().validateStructureMap("/ws/map.fml");

            assert.deepStrictEqual(result, { ok: false, message: "HTTP 500: Error during validation: boom" });
        });

        test("keeps the cause of a JSON error body", async () => {
            http.running = true;
            http.routes["/api/matchbox/validate"] = () => ({ status: 400, data: { error: "Bad Request" } });

            const result = await server().validateStructureMap("/ws/map.fml");

            assert.deepStrictEqual(result, { ok: false, message: 'HTTP 400: {"error":"Bad Request"}' });
        });

        test("turns a network exception into a failure", async () => {
            http.running = true;
            http.routes["/api/matchbox/validate"] = () => {
                throw new Error("socket hang up");
            };

            const result = await server().validateStructureMap("/ws/map.fml");

            assert.deepStrictEqual(result, { ok: false, message: "socket hang up" });
        });

        test("does not call /validate when the server cannot be started", async () => {
            spawnSync.returns({ stderr: 'openjdk version "16"' });

            const result = await server().validateStructureMap("/ws/map.fml");

            assert.strictEqual(result.ok, false);
            assert.strictEqual(http.callsTo("/api/matchbox/validate").length, 0);
        });
    });
});

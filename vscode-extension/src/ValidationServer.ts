import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { accessSync, constants, existsSync } from "fs";
import { API_TOKEN_ENV_VAR } from "./ApiToken";
import { ServerAddress, serverAddress } from "./ServerAddress";
import {
    PROBLEM_TYPES,
    RESULT_STATUSES,
    type FhirPathAnswer,
    type FhirPathRequest,
    type MissingDefinition,
    type PackageLoad,
    type Result,
    type ResultReport,
    type ServerProblem,
    type StructureMapJson,
    type VariableCandidates,
} from "./core/ServerResults";

// The dependencies are narrow interfaces, not library types: fakes stay trivial and the adapters stay thin (ADR 0007)

export interface HttpResponse {
    status: number;
    data: unknown;
}

/** Answers every HTTP status; rejects only when no answer came (network error, timeout). */
export interface HttpClient {
    get(url: string, headers?: Record<string, string>, timeoutMs?: number): Promise<HttpResponse>;
    /** Sends the body as JSON. */
    post(url: string, body: unknown, headers?: Record<string, string>): Promise<HttpResponse>;
    put(url: string, headers: Record<string, string>, timeoutMs: number): Promise<HttpResponse>;
    delete(url: string, headers: Record<string, string>, timeoutMs: number): Promise<HttpResponse>;
}

export interface LaunchedProcess {
    onStdout(cb: (chunk: string) => void): void;
    onStderr(cb: (chunk: string) => void): void;
    onExit(cb: (code: number | null) => void): void;
    onError(cb: (err: Error) => void): void;
}

/** `env` holds only the extra variables: the adapter merges them into the parent environment. */
export interface ProcessLauncher {
    spawn(command: string, args: string[], env: Record<string, string>): LaunchedProcess;
}

export interface Logger {
    log(line: string): void;
}

/** The settings a restart reads again. */
export interface LaunchSettings {
    jarPath: string;
    /** `undefined` means the `java` on the PATH. */
    javaPath: string | undefined;
    javaVmArgs: string[];
    includeWorkingPackage: boolean;
}

/** Values the caller has already resolved from the settings and the workspace. */
export interface ValidationServerConfig extends LaunchSettings {
    /** The version of the extension. */
    version: string;
    port: number;
    /** `.../output/package.tgz` of the first workspace folder, or `undefined` without a workspace. */
    packagePath: string | undefined;
    /** The folder that receives the output folder of each run. */
    outputFolderParent: string;
    apiToken: string;
}

export interface ServerStart {
    /** Whether the call launched the process, or found a server. */
    started: boolean;
}

/** Why the running server is not the one this window would launch. */
export type LaunchDifference = "version" | "settings";

const MIN_JAVA_VERSION = 17;
const READY_INTERVAL_MS = 1000;
const READY_MAX_WAIT_MS = 400_000;
const READY_REQUEST_TIMEOUT_MS = 5000;
const PROBE_TIMEOUT_MS = 5000;
// The server lets the calls in progress end, for 30 s at most, before it closes
const STOP_MAX_WAIT_MS = 60_000;
// A declaration lasts 60 s (ADR 0013): the window is still known when a renewal is lost
const RENEWAL_INTERVAL_MS = 20_000;
// VS Code gives a closing window about 5 s: enough for a renewal under way, then the withdrawal
const CONSUMER_TIMEOUT_MS = 2000;

const ok = <T>(data: T): Result<T> => ({ ok: true, data });
const fail = <T>(message: string): Result<T> => ({ ok: false, message });

/**
 * The validation server as the extension sees it: check it runs, launch it if needed, wait until it is ready, check
 * the API token, call its endpoints, and declare this window as a consumer of it (ADR 0013). Nothing here talks to the
 * user: callers decide what to show.
 */
export class ValidationServer {
    private pendingStart: Promise<Result<ServerStart>> | undefined;
    private tokenAccepted = false;
    private tokenRejected = false;
    private readonly address: ServerAddress;
    private readonly consumerId = randomUUID();
    private readonly consumerUrl: string;
    private renewal: ReturnType<typeof setInterval> | undefined;
    private latestDeclaration: Promise<void> = Promise.resolve();
    private windowClosed = false;

    constructor(
        private config: ValidationServerConfig,
        private readonly http: HttpClient,
        private readonly launcher: ProcessLauncher,
        private readonly logger: Logger,
        private readonly onTokenMismatch: () => void,
    ) {
        this.address = serverAddress(config.port, config.apiToken);
        this.consumerUrl = this.address.url(`/consumers/${this.consumerId}`);
    }

    /** The working package the server loads, if any: `extension.ts` decides where it is. */
    public get packagePath(): string | undefined {
        return this.config.packagePath;
    }

    /**
     * `started` is true only when this call launched the process. One start at a time: every caller during a start
     * awaits the same promise. It is dropped once settled, so a server that crashes later is launched again.
     */
    public ensureRunning(): Promise<Result<ServerStart>> {
        if (this.tokenRejected) {
            return Promise.resolve(this.skippedForRejectedToken());
        }
        return this.pendingStart ?? this.start(this.checkOrLaunch());
    }

    // Until the server is there, every caller awaits this start
    private start(starting: Promise<Result<ServerStart>>): Promise<Result<ServerStart>> {
        this.pendingStart = starting
            .then((result) => {
                if (result.ok) {
                    this.becomeConsumer(result.data.started);
                }
                return result;
            })
            .finally(() => {
                this.pendingStart = undefined;
            });
        return this.pendingStart;
    }

    /**
     * Stops the server, waits until it no longer answers, then launches it with these settings (ADR 0013). Meanwhile, the
     * calls of this window wait. `started` is false when another window launched its own first.
     */
    public async restart(settings: LaunchSettings): Promise<Result<ServerStart>> {
        let underWay: Result<ServerStart> | undefined;
        while (this.pendingStart) {
            underWay = await this.pendingStart;
        }
        if (this.tokenRejected) {
            return this.skippedForRejectedToken();
        }
        const launchedWith = JSON.stringify([this.config.javaPath, this.launchArgs()]);
        this.config = { ...this.config, ...settings };
        const unchanged = JSON.stringify([this.config.javaPath, this.launchArgs()]) === launchedWith;
        if (underWay?.ok && underWay.data.started && unchanged) {
            // The command was what activated the extension: the server is as new as it gets
            return underWay;
        }
        return this.start(this.stopThenLaunch());
    }

    private async stopThenLaunch(): Promise<Result<ServerStart>> {
        // Before the stop: a wrong Java must not cost every window a server that works
        const java = this.resolveJavaCommand();
        if (!java.ok) {
            return java;
        }
        if ((await this.healthStatus(READY_REQUEST_TIMEOUT_MS)) !== undefined) {
            const asked = await this.call("/shutdown", {});
            if (!asked.ok) {
                return asked;
            }
            const deadline = performance.now() + STOP_MAX_WAIT_MS;
            while ((await this.healthStatus(READY_REQUEST_TIMEOUT_MS)) !== undefined) {
                if (performance.now() >= deadline) {
                    return fail("the running validation server did not stop within the expected time.");
                }
                await new Promise((resolve) => setTimeout(resolve, READY_INTERVAL_MS));
            }
        }
        this.tokenAccepted = false;
        return this.checkOrLaunch();
    }

    /** How many other windows use the running server; undefined when one runs but cannot say. */
    public async otherConsumers(): Promise<number | undefined> {
        const state = await this.readState();
        if (state.ok && Array.isArray(state.data?.consumers)) {
            return state.data.consumers.filter((id) => id !== this.consumerId).length;
        }
        return (await this.healthStatus(READY_REQUEST_TIMEOUT_MS)) === undefined ? 0 : undefined;
    }

    /**
     * How the running server differs from the one this window would launch: undefined when it does not, when it was
     * started by hand, or when it cannot say. The IG package is not compared: it depends on the folder of each window.
     */
    public async launchDifference(): Promise<LaunchDifference | undefined> {
        const state = await this.readState();
        if (!state.ok) {
            return undefined;
        }
        if (state.data === undefined) {
            return "version";
        }
        const { launchId } = state.data;
        if (typeof launchId !== "string" || launchId === this.launchId()) {
            return undefined;
        }
        return launchId.startsWith(`${this.config.version}+`) ? "settings" : "version";
    }

    // What the server says of itself: undefined for one too old to have the endpoint
    private async readState(): Promise<Result<{ consumers?: unknown[]; launchId?: unknown } | undefined>> {
        const sent = await this.send("/server", {}, PROBE_TIMEOUT_MS);
        if (sent.ok && sent.data.status === 404) {
            return ok(undefined);
        }
        const state = this.read(sent);
        if (!state.ok) {
            return state;
        }
        return typeof state.data === "object" && state.data !== null
            ? ok(state.data)
            : fail("the validation server did not say its state");
    }

    // Given to the server at launch, which only gives it back. A digest of the settings: it needs no quoting on a command
    // line, and the server never gives their values
    private launchId(): string {
        const { version, javaPath, javaVmArgs } = this.config;
        const settings = JSON.stringify([javaPath ?? "", ...javaVmArgs]);
        return `${version}+${createHash("sha256").update(settings).digest("hex").slice(0, 12)}`;
    }

    /**
     * Success carries the result report, or nothing when the server gave none: a server older than the extension, which
     * may already be running, answers a plain text.
     */
    public async validateStructureMap(
        sourceFilePath: string,
        dataFile?: string,
    ): Promise<Result<ResultReport | undefined>> {
        const params: Record<string, string> = { source: sourceFilePath };
        if (dataFile) {
            params.data = dataFile;
        }
        params.output = this.config.outputFolderParent;
        const response = await this.callRunning("/api/matchbox/validate", params);
        if (!response.ok) {
            return response;
        }
        if (typeof response.data === "string") {
            return ok(undefined);
        }
        const report = readResultReport(response.data);
        // Not a success: a result report the extension cannot read may say that the result was not checked
        return report
            ? ok(report)
            : fail(`the validation server gave a result report the extension cannot read, for ${sourceFilePath}`);
    }

    /** Success is the StructureMap the engine built from the FML (#312). Parsing also registers the map in the engine. */
    public async parseStructureMap(filePath: string): Promise<Result<StructureMapJson>> {
        const response = await this.callRunning("/api/matchbox/parse", { source: filePath });
        if (!response.ok) {
            return response;
        }
        if (!isStructureMap(response.data)) {
            return fail(`the validation server answered no StructureMap for ${filePath}`);
        }
        return ok(response.data);
    }

    /**
     * Success is the items the expression gives on the data file, none when it finds nothing (#376), and the variables it
     * used. The expression and the values go in the body, and are not logged: they may hold patient data.
     */
    public async evaluateFhirPath(request: FhirPathRequest): Promise<Result<FhirPathAnswer>> {
        const running = await this.ensureRunning();
        if (!running.ok) {
            return running;
        }
        const sent = await this.post("/api/matchbox/evaluateFhirPath", request);
        if (sent.ok && sent.data.status === 404) {
            return fail(
                "the running validation server is older than the extension and cannot evaluate FHIRPath." +
                    ' Run the command "Restart Validation Server".',
            );
        }
        const response = this.read(sent);
        if (!response.ok) {
            return response;
        }
        const answer = response.data as Partial<FhirPathAnswer> | undefined;
        if (!Array.isArray(answer?.items)) {
            return fail("the validation server gave no list of items for the expression");
        }
        // A server that ran before the extension was updated does not say which variables it used
        const { items, variables = request.variables, mapNotUsed } = answer;
        return ok(mapNotUsed === undefined ? { items, variables } : { items, variables, mapNotUsed });
    }

    /** Success says what was loaded, including the dependencies that could not be. */
    public async resetAndLoadEngine(): Promise<Result<PackageLoad>> {
        const running = await this.ensureRunning();
        if (!running.ok) {
            return running;
        }
        const packagePath = this.config.packagePath;
        if (!packagePath) {
            return fail("no workspace folder, so no package to load");
        }
        const response = await this.call("/api/matchbox/resetAndLoadEngine", { path: packagePath });
        if (!response.ok) {
            return response;
        }
        if (!isPackageLoad(response.data)) {
            return fail(`the validation server gave no account of what it loaded from ${packagePath}`);
        }
        return ok(response.data);
    }

    /**
     * The window closes: it no longer uses the server, which stops by itself once no window does. Never launches
     * anything. A window that has not declared itself has nothing to withdraw, even if a start is under way.
     */
    public async withdraw(): Promise<void> {
        this.windowClosed = true;
        if (this.renewal === undefined) {
            return;
        }
        clearInterval(this.renewal);
        // A declaration that arrived after the withdrawal would keep the server for nothing
        await this.latestDeclaration;
        let status: number;
        try {
            ({ status } = await this.http.delete(this.consumerUrl, this.address.headers, CONSUMER_TIMEOUT_MS));
        } catch {
            // No server any more, or a declaration that will expire
            return;
        }
        if (status === 404) {
            // A server older than the consumers never stops by itself
            await this.call("/shutdown", {});
        }
    }

    // Each renewal declares the window again, so a server that was launched again meanwhile knows it too
    private becomeConsumer(serverIsNew: boolean): void {
        if (this.windowClosed || (this.renewal !== undefined && !serverIsNew)) {
            return;
        }
        clearInterval(this.renewal);
        this.renewal = setInterval(() => this.declare(), RENEWAL_INTERVAL_MS);
        // Alone, it must not keep the process alive
        this.renewal.unref();
        this.declare();
    }

    // Not logged, whatever happens: it comes every 20 s, and the calls the user asks for report their own failures
    private declare(): void {
        this.latestDeclaration = this.http.put(this.consumerUrl, this.address.headers, CONSUMER_TIMEOUT_MS).then(
            () => undefined,
            () => undefined,
        );
    }

    private async checkOrLaunch(): Promise<Result<ServerStart>> {
        if (await this.isHealthy()) {
            return this.tokenAccepted ? ok({ started: false }) : this.probeToken();
        }
        const launched = await this.launch();
        if (launched.ok && launched.data.started) {
            // Launched with our token: nothing to probe
            this.tokenAccepted = true;
        }
        return launched;
    }

    // Whoever holds the port may have been started with another token: find out now, not on the first request.
    // /health is open, so a parameterless call to a protected endpoint is the probe: the token filter answers 401
    // before any parameter is bound.
    private async probeToken(): Promise<Result<ServerStart>> {
        const response = await this.send("/api/matchbox/parse", {}, PROBE_TIMEOUT_MS);
        if (!response.ok) {
            // Unreachable or too slow: inconclusive, the regular calls report their own failures
            return ok({ started: false });
        }
        if (response.data.status === 401) {
            return this.tokenRejectedFailure();
        }
        this.tokenAccepted = true;
        return ok({ started: false });
    }

    // Every endpoint call heals a missing server first
    private async callRunning(path: string, params: Record<string, string>): Promise<Result<unknown>> {
        const running = await this.ensureRunning();
        if (!running.ok) {
            return running;
        }
        return this.call(path, params);
    }

    private async call(path: string, params: Record<string, string>): Promise<Result<unknown>> {
        return this.read(await this.send(path, params));
    }

    // What an answer means: the data, or the failure it describes
    private read(response: Result<HttpResponse>): Result<unknown> {
        if (!response.ok) {
            return response;
        }
        const { status, data } = response.data;
        if (status === 401) {
            return this.tokenRejectedFailure();
        }
        if (status < 200 || status >= 300) {
            const problem = readProblem(data);
            if (problem) {
                return { ok: false, message: describeProblem(problem), problem };
            }
            return fail(`HTTP ${status}${describeBody(data)}`);
        }
        return ok(data);
    }

    // A protected endpoint, reached with the token. Only a missing answer fails here: any HTTP status is an answer.
    private async send(
        path: string,
        params: Record<string, string>,
        timeoutMs?: number,
    ): Promise<Result<HttpResponse>> {
        const query = Object.entries(params)
            .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
            .join("&");
        const url = this.address.url(query ? `${path}?${query}` : path);
        this.logger.log(`Invoking validation server: URL= ${url}`);
        try {
            const response = await this.http.get(url, this.address.headers, timeoutMs);
            this.logger.log(`Response from ${path}: status ${response.status}, data: ${String(response.data)}`);
            return ok(response);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.logger.log(`Error invoking ${path}: ${message}`);
            return fail(message);
        }
    }

    // Like send, but the log says nothing of the body nor of the answer
    private async post(path: string, body: unknown): Promise<Result<HttpResponse>> {
        const url = this.address.url(path);
        this.logger.log(`Invoking validation server: URL= ${url}`);
        try {
            const response = await this.http.post(url, body, this.address.headers);
            this.logger.log(`Response from ${path}: status ${response.status}`);
            return ok(response);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            this.logger.log(`Error invoking ${path}: ${message}`);
            return fail(message);
        }
    }

    // Reported once per instance: the fix is to stop the other server and reload the window, which builds a new one
    private tokenRejectedFailure<T>(): Result<T> {
        if (!this.tokenRejected) {
            this.tokenRejected = true;
            this.onTokenMismatch();
        }
        return fail(`the validation server on port ${this.config.port} rejected the API token.`);
    }

    // A rejected token cannot succeed on retry: skip the request instead of stacking 401s in the log
    private skippedForRejectedToken<T>(): Result<T> {
        const message = `skipped: the validation server on port ${this.config.port} rejected the API token.`;
        this.logger.log(message);
        return fail(message);
    }

    private async isHealthy(timeoutMs?: number): Promise<boolean> {
        return (await this.healthStatus(timeoutMs)) === 200;
    }

    // Undefined without an answer; a server that is still loading its packages answers 503
    private async healthStatus(timeoutMs?: number): Promise<number | undefined> {
        try {
            return (await this.http.get(this.address.url("/health"), undefined, timeoutMs)).status;
        } catch {
            return undefined;
        }
    }

    private async launch(): Promise<Result<ServerStart>> {
        const command = this.resolveJavaCommand();
        if (!command.ok) {
            return command;
        }
        const args = this.launchArgs();
        this.logger.log(`Starting java process - cmd: ${command.data} ${args.join(" ")}`);
        // The token goes through the environment: a command-line argument would show in the process list
        const proc = this.launcher.spawn(command.data, args, { [API_TOKEN_ENV_VAR]: this.config.apiToken });
        proc.onStdout((chunk) => this.logger.log(chunk));
        proc.onStderr((chunk) => this.logger.log(chunk));
        // A process that ends before /health answers never will: stop waiting and say why
        let hasEnded = false;
        let reportEnd!: (reason: string) => void;
        const ended = new Promise<string>((resolve) => {
            reportEnd = (reason) => {
                hasEnded = true;
                resolve(reason);
            };
        });
        proc.onExit((code) => {
            this.logger.log(`Java process exited with code ${code}`);
            reportEnd(`the validation server exited with code ${code} before it was ready. See the log for details.`);
        });
        proc.onError((error) => {
            this.logger.log(`Error starting Java process, message: ${error.message}`);
            reportEnd(`the validation server could not be started: ${error.message}`);
        });

        const ready = await this.waitUntilReady(ended);
        if (ready.ok) {
            return ok({ started: true });
        }
        if (!hasEnded || (await this.healthStatus(READY_REQUEST_TIMEOUT_MS)) === undefined) {
            return ready;
        }
        // Ours ended but one answers: another window opened at the same time, and its server got the port first
        this.logger.log("Another validation server is starting on the same port: waiting for that one.");
        const other = await this.waitUntilReady(new Promise(() => {}));
        return other.ok ? this.probeToken() : other;
    }

    private launchArgs(): string[] {
        const args = [
            `-Dserver.port=${this.config.port}`,
            "-Dmapbuilder.stop-without-consumers=true",
            `-Dmapbuilder.launch-id=${this.launchId()}`,
            "-Dfile.encoding=UTF-8",
            ...this.config.javaVmArgs,
            "-jar",
            this.config.jarPath,
        ];
        if (this.config.includeWorkingPackage && this.config.packagePath) {
            args.push("-ig", this.config.packagePath);
        }
        return args;
    }

    // Readiness rests on /health alone, never on the server's log lines
    private async waitUntilReady(ended: Promise<string>): Promise<Result<void>> {
        let endReason: string | undefined;
        void ended.then((reason) => (endReason = reason));
        this.logger.log(`Waiting for the validation server, for at most ${READY_MAX_WAIT_MS / 1000} s.`);
        // A deadline, not a number of attempts: a slow answer must not make the wait longer
        const deadline = performance.now() + READY_MAX_WAIT_MS;
        while (performance.now() < deadline) {
            if (await this.isHealthy(READY_REQUEST_TIMEOUT_MS)) {
                this.logger.log("Validation server is ready.");
                return ok(undefined);
            }
            await sleepUnless(READY_INTERVAL_MS, ended);
            if (endReason) {
                return fail(endReason);
            }
        }
        return fail("the validation server did not start within the expected time.");
    }

    // An empty setting means the `java` on the PATH; a configured path must exist, be executable and be a java >= 17
    private resolveJavaCommand(): Result<string> {
        const javaPath = this.config.javaPath;
        if (!javaPath) {
            const valid = this.checkJava("java");
            return valid.ok ? ok("java") : valid;
        }
        if (!existsSync(javaPath)) {
            return this.javaFailure(`Java executable not found: ${javaPath}`);
        }
        if (!isExecutable(javaPath)) {
            return this.javaFailure(`Java executable is not executable: ${javaPath}`);
        }
        const valid = this.checkJava(javaPath);
        // Quoted: the process is spawned through a shell and the path may hold spaces
        return valid.ok ? ok(`"${javaPath}"`) : valid;
    }

    private checkJava(javaPath: string): Result<string> {
        if (!(javaPath.endsWith("java.exe") || javaPath.endsWith("java"))) {
            return this.javaFailure(`Not a java program: ${javaPath}`);
        }
        const result = spawnSync(javaPath, ["-version"], { encoding: "utf8" });
        if (result.error) {
            return this.javaFailure(`Java could not be run (${javaPath}): ${result.error.message}`);
        }
        this.logger.log(`Java version output: ${result.stderr}`);
        const match = /version\s+"(\d+)/.exec(result.stderr ?? "");
        const version = match ? parseInt(match[1], 10) : null;
        if (!version || version < MIN_JAVA_VERSION) {
            return this.javaFailure(
                `Invalid Java version. Expected >= ${MIN_JAVA_VERSION}, got ${version ?? "unknown"}`,
            );
        }
        return ok(javaPath);
    }

    private javaFailure<T>(message: string): Result<T> {
        this.logger.log(message);
        return fail(message);
    }
}

// Resolves after `ms`, or as soon as `wake` settles; the timer never outlives the wait
async function sleepUnless(ms: number, wake: Promise<unknown>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([new Promise((resolve) => (timer = setTimeout(resolve, ms))), wake]);
    clearTimeout(timer);
}

function isPackageLoad(data: unknown): data is PackageLoad {
    if (typeof data !== "object" || data === null) {
        return false;
    }
    const body = data as Record<string, unknown>;
    return (
        Array.isArray(body.loaded) &&
        body.loaded.every((id) => typeof id === "string") &&
        Array.isArray(body.missing) &&
        body.missing.every(
            (m) =>
                typeof m === "object" &&
                m !== null &&
                typeof (m as Record<string, unknown>).package === "string" &&
                typeof (m as Record<string, unknown>).reason === "string",
        )
    );
}

function readResultReport(data: unknown): ResultReport | undefined {
    if (typeof data !== "object" || data === null) {
        return undefined;
    }
    const { resultReport, resultReportFile } = data as Record<string, unknown>;
    if (typeof resultReport !== "object" || resultReport === null || typeof resultReportFile !== "string") {
        return undefined;
    }
    const { status, reason, findings } = resultReport as Record<string, unknown>;
    const known = RESULT_STATUSES.find((candidate) => candidate === status);
    if (known === undefined || !Array.isArray(findings)) {
        return undefined;
    }
    const report: ResultReport = { status: known, findings, file: resultReportFile };
    if (typeof reason === "string") {
        report.reason = reason;
    }
    return report;
}

function isStructureMap(data: unknown): data is StructureMapJson {
    return (
        typeof data === "object" && data !== null && (data as Record<string, unknown>).resourceType === "StructureMap"
    );
}

const PROBLEM_TYPE_PREFIX = "urn:fhir-mapbuilder:problem:";

function readProblem(data: unknown): ServerProblem | undefined {
    if (typeof data !== "object" || data === null) {
        return undefined;
    }
    const body = data as Record<string, unknown>;
    if (
        typeof body.type !== "string" ||
        !body.type.startsWith(PROBLEM_TYPE_PREFIX) ||
        typeof body.detail !== "string"
    ) {
        return undefined;
    }
    const name = body.type.slice(PROBLEM_TYPE_PREFIX.length);
    const type = PROBLEM_TYPES.find((known) => known === name);
    if (type === undefined) {
        return undefined; // a newer server's type: read the body as text rather than guess
    }
    const problem: ServerProblem = { type, detail: body.detail };
    if (typeof body.line === "number" && typeof body.column === "number") {
        problem.line = body.line;
        problem.column = body.column;
    }
    if (Array.isArray(body.unboundVariables) && body.unboundVariables.length > 0) {
        problem.unboundVariables = body.unboundVariables.map(String);
    }
    const candidates = readCandidates(body.candidates);
    if (candidates) {
        problem.candidates = candidates;
    }
    if (typeof body.suggestion === "string") {
        problem.suggestion = body.suggestion;
    }
    if (typeof body.mapNotUsed === "string") {
        problem.mapNotUsed = body.mapNotUsed;
    }
    if (Array.isArray(body.missingDefinitions)) {
        const missing = body.missingDefinitions.filter(isMissingDefinition);
        if (missing.length > 0) {
            problem.missingDefinitions = missing;
        }
    }
    return problem;
}

function readCandidates(data: unknown): Record<string, VariableCandidates> | undefined {
    if (typeof data !== "object" || data === null) {
        return undefined;
    }
    return Object.fromEntries(
        Object.entries(data as Record<string, Partial<VariableCandidates> | null>).map(([name, given]) => [
            name,
            { ...given, elements: Array.isArray(given?.elements) ? given.elements : [] },
        ]),
    );
}

function isMissingDefinition(value: unknown): value is MissingDefinition {
    if (typeof value !== "object" || value === null) {
        return false;
    }
    const { url, mode } = value as Record<string, unknown>;
    return typeof url === "string" && (mode === "source" || mode === "target");
}

function describeProblem(problem: ServerProblem): string {
    return problem.line === undefined
        ? problem.detail
        : `line ${problem.line}, column ${problem.column}: ${problem.detail}`;
}

function describeBody(data: unknown): string {
    if (typeof data === "string") {
        return data ? `: ${data}` : "";
    }
    return data === undefined || data === null ? "" : `: ${JSON.stringify(data)}`;
}

function isExecutable(path: string): boolean {
    try {
        accessSync(path, constants.X_OK);
        return true;
    } catch {
        return process.platform === "win32" && path.endsWith(".exe");
    }
}

import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync } from "fs";
import { API_TOKEN_ENV_VAR } from "./ApiToken";
import { ServerAddress, serverAddress } from "./ServerAddress";

/**
 * A failure the validation server described as `application/problem+json` (ADR 0008). `type` is the short name
 * (`fml-syntax`, `fhirpath`...). `line` and `column` are 1-based and mark the end of the offending token; only a syntax
 * error, in the FML or in a FHIRPath expression, has them. `unboundVariables` names the variables of a FHIRPath
 * expression that have no value. When the request named the map, `candidates` says what each of them can be,
 * `suggestion` how to change the map to get some, and `mapNotUsed` why the map could not be used (#382).
 * `missingDefinitions` lists the definitions a `definition-missing` map or data file lacks, the blocking one first; it is
 * never empty.
 */
export type ServerProblemType =
    | "fml-syntax"
    | "transformation"
    | "definition-missing"
    | "fhirpath"
    | "data-invalid"
    | "file-unreadable"
    | "internal"
    | "package-unloadable";

const PROBLEM_TYPES: ReadonlySet<string> = new Set<ServerProblemType>([
    "fml-syntax",
    "transformation",
    "definition-missing",
    "fhirpath",
    "data-invalid",
    "file-unreadable",
    "internal",
    "package-unloadable",
]);

export interface ServerProblem {
    type: ServerProblemType;
    detail: string;
    line?: number;
    column?: number;
    unboundVariables?: string[];
    candidates?: Record<string, VariableCandidates>;
    suggestion?: string;
    mapNotUsed?: string;
    missingDefinitions?: MissingDefinition[];
}

/** What a variable of the map can be in the data file; without any element, `reason` says why. */
export interface VariableCandidates {
    elements: VariableCandidate[];
    reason?: string;
}

/** An element of the data file, by its `path`, or a `value` the map computes. */
export interface VariableCandidate {
    label: string;
    type: string;
    path?: string;
    value?: string;
}

/** A source or target structure of a map, or the type of a data file, that is not in the loaded packages (#377). */
export interface MissingDefinition {
    /** The canonical URL, or the `resourceType` of the data file, which may be a name. */
    url: string;
    mode: "source" | "target";
}

/**
 * What the validation server loaded (ADR 0009): the IG package then its dependencies, as `id#version`, and the
 * dependencies it could not load. A missing dependency does not fail the load.
 */
export interface PackageLoad {
    loaded: string[];
    missing: { package: string; reason: string }[];
}

/**
 * The value of a variable of a FHIRPath expression: a text, with the FHIR primitive type it is converted to, or the path
 * of an element of the data file.
 */
export type FhirPathVariable = { type: string; value: string } | { path: string };

/**
 * A FHIRPath evaluation to run (#376). `variables` are named without their `%`. The server infers the others from the
 * map (#382) when it has `source`, the FML file, and `group`, the group that holds the expression.
 */
export interface FhirPathRequest {
    expression: string;
    data: string;
    source?: string;
    group?: string;
    variables: Record<string, FhirPathVariable>;
}

/** `variables` are those the expression used, given or inferred. `mapNotUsed` says why the map could not be used. */
export interface FhirPathAnswer {
    items: FhirPathItem[];
    variables: Record<string, unknown>;
    mapNotUsed?: string;
}

/** An item a FHIRPath expression gives. It has no `path` when the expression computed it. */
export interface FhirPathItem {
    type: string;
    path?: string;
    value: unknown;
}

const RESULT_STATUSES = ["checked", "partially-checked", "not-checked"] as const;

/**
 * The validator's findings on the transformation result of a run (#375). `status` says how much of the result was
 * checked, not whether it conforms; `reason` says why part or all of it was not. `file` is the report on disk.
 */
export interface ResultReport {
    status: (typeof RESULT_STATUSES)[number];
    reason?: string;
    findings: { level: string }[];
    file: string;
}

/**
 * A StructureMap as FHIR R4 JSON, as the validation server's engine serialises it. Only its resource type is checked:
 * its readers take the elements they need.
 */
export interface StructureMapJson {
    resourceType: "StructureMap";
    [element: string]: unknown;
}

/** The outcome of a call: the data on success, or a message that says why it failed, and the server's problem. */
export type Result<T> = { ok: true; data: T } | { ok: false; message: string; problem?: ServerProblem };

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

/** Values the caller has already resolved from the settings and the workspace. */
export interface ValidationServerConfig {
    port: number;
    jarPath: string;
    /** `undefined` means the `java` on the PATH. */
    javaPath: string | undefined;
    javaVmArgs: string[];
    includeWorkingPackage: boolean;
    /** `.../output/package.tgz` of the first workspace folder, or `undefined` without a workspace. */
    packagePath: string | undefined;
    /** The folder that receives the output folder of each run. */
    outputFolderParent: string;
    apiToken: string;
}

const MIN_JAVA_VERSION = 17;
const READY_MAX_ATTEMPTS = 20;
const READY_INTERVAL_MS = 20000;
const PROBE_TIMEOUT_MS = 5000;

const ok = <T>(data: T): Result<T> => ({ ok: true, data });
const fail = <T>(message: string): Result<T> => ({ ok: false, message });

/**
 * The validation server as the extension sees it: check it runs, launch it if needed, wait until it is ready, check
 * the API token, call its endpoints and stop it. Nothing here talks to the user: callers decide what to show.
 */
export class ValidationServer {
    private pendingStart: Promise<Result<{ started: boolean }>> | undefined;
    private tokenAccepted = false;
    private tokenRejected = false;
    private readonly address: ServerAddress;

    constructor(
        private readonly config: ValidationServerConfig,
        private readonly http: HttpClient,
        private readonly launcher: ProcessLauncher,
        private readonly logger: Logger,
        private readonly onTokenMismatch: () => void,
    ) {
        this.address = serverAddress(config.port, config.apiToken);
    }

    /** The working package the server loads, if any: `extension.ts` decides where it is. */
    public get packagePath(): string | undefined {
        return this.config.packagePath;
    }

    /**
     * `started` is true only when this call launched the process. One start at a time: every caller during a start
     * awaits the same promise. It is dropped once settled, so a server that crashes later is launched again.
     */
    public ensureRunning(): Promise<Result<{ started: boolean }>> {
        if (this.tokenRejected) {
            return Promise.resolve(this.skippedForRejectedToken());
        }
        this.pendingStart ??= this.checkOrLaunch().finally(() => {
            this.pendingStart = undefined;
        });
        return this.pendingStart;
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
                    " Stop it, then reload the window.",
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

    /** Never launches anything: a server that does not answer is already as stopped as it gets. */
    public async shutdown(): Promise<Result<void>> {
        if (this.tokenRejected) {
            return this.skippedForRejectedToken();
        }
        if (!(await this.isHealthy())) {
            return ok(undefined);
        }
        return dropData(await this.call("/shutdown", {}));
    }

    private async checkOrLaunch(): Promise<Result<{ started: boolean }>> {
        if (await this.isHealthy()) {
            return this.tokenAccepted ? ok({ started: false }) : this.probeToken();
        }
        const launched = await this.launch();
        if (launched.ok) {
            // Launched with our token: nothing to probe
            this.tokenAccepted = true;
        }
        return launched;
    }

    // Whoever holds the port may have been started with another token: find out now, not on the first request.
    // /health is open, so a parameterless call to a protected endpoint is the probe: the token filter answers 401
    // before any parameter is bound.
    private async probeToken(): Promise<Result<{ started: boolean }>> {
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

    private async isHealthy(): Promise<boolean> {
        try {
            const response = await this.http.get(this.address.url("/health"));
            return response.status === 200;
        } catch {
            return false;
        }
    }

    private async launch(): Promise<Result<{ started: boolean }>> {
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
        let reportEnd!: (reason: string) => void;
        const ended = new Promise<string>((resolve) => (reportEnd = resolve));
        proc.onExit((code) => {
            this.logger.log(`Java process exited with code ${code}`);
            reportEnd(`the validation server exited with code ${code} before it was ready. See the log for details.`);
        });
        proc.onError((error) => {
            this.logger.log(`Error starting Java process, message: ${error.message}`);
            reportEnd(`the validation server could not be started: ${error.message}`);
        });

        const ready = await this.waitUntilReady(ended);
        return ready.ok ? ok({ started: true }) : ready;
    }

    private launchArgs(): string[] {
        const args = [
            `-Dserver.port=${this.config.port}`,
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
        for (let attempt = 1; attempt <= READY_MAX_ATTEMPTS; attempt++) {
            if (await this.isHealthy()) {
                this.logger.log("Validation server is ready.");
                return ok(undefined);
            }
            this.logger.log(`Waiting for the validation server. Attempt ${attempt}/${READY_MAX_ATTEMPTS} failed.`);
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
    const type = body.type.slice(PROBLEM_TYPE_PREFIX.length);
    if (!PROBLEM_TYPES.has(type)) {
        return undefined; // a newer server's type: read the body as text rather than guess
    }
    const problem: ServerProblem = { type: type as ServerProblemType, detail: body.detail };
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

function dropData(result: Result<unknown>): Result<void> {
    return result.ok ? ok(undefined) : result;
}

function isExecutable(path: string): boolean {
    try {
        accessSync(path, constants.X_OK);
        return true;
    } catch {
        return process.platform === "win32" && path.endsWith(".exe");
    }
}

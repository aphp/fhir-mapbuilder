/**
 * Unit suite for `src/core/ValidationRun.ts` (#400): fakes that write down what happens, in order; no `vscode`.
 */
import * as assert from "assert";
import type { MissingDefinition, PackageLoad, Result, ResultReport } from "../../core/ServerResults";
import { ValidationRun } from "../../core/ValidationRun";
import { WorkingPackage } from "../../core/WorkingPackage";

const INPUTS = { map: "/ws/map.fml", data: "/ws/in.json" };
const REPORT: ResultReport = { status: "checked", findings: [], file: "/ws/report.json" };
const MISSING: MissingDefinition[] = [{ url: "http://example.org/StructureDefinition/A", mode: "source" }];

type Answer = Result<ResultReport | undefined>;

const COMPLETED: Answer = { ok: true, data: REPORT };
const FAILED: Answer = { ok: false, message: "boom", problem: { type: "transformation", detail: "boom" } };
const LACKING: Answer = {
    ok: false,
    message: "the server's text",
    problem: { type: "definition-missing", detail: "the server's text", missingDefinitions: MISSING },
};

suite("ValidationRun", () => {
    let happened: string[];
    let accepts: boolean;
    let packageExists: boolean;
    let load: Result<PackageLoad>;

    setup(() => {
        happened = [];
        accepts = true;
        packageExists = true;
        load = { ok: true, data: { loaded: ["my.ig#0.1.0"], missing: [] } };
    });

    /** A run on a server that gives these answers, one after the other. */
    function runGiving(...answers: Answer[]): ValidationRun {
        const say = (event: string) => void happened.push(event);
        const server = {
            resetAndLoadEngine: async () => load,
            validateStructureMap: async (map: string, data: string) => {
                say(`validated ${map} on ${data}`);
                return answers.shift() ?? assert.fail("one run too many");
            },
        };
        return new ValidationRun({
            server,
            diagnostics: { update: (map, result) => say(`diagnostics of ${map}: ${result.ok}`) },
            workingPackage: new WorkingPackage(server, async () => say("maps parsed")),
            view: {
                whileRunning: async (run) => {
                    say("progress shown");
                    await run();
                    say("progress hidden");
                },
                completed: (report) => say(`completed: ${report?.file ?? "no report"}`),
                failed: (message) => say(`failed: ${message}`),
                offerToLoad: async (missing) => {
                    say(`load offered for ${missing[0].url}`);
                    return accepts;
                },
                stillMissing: (missing) => say(`still missing: ${missing[0].url}`),
            },
            loadView: {
                checkPackage: async () => packageExists,
                whileLoading: (loading) => loading(),
                loaded: () => say("package loaded"),
                failed: (message) => say(`load failed: ${message}`),
            },
        });
    }

    const run = (ok: boolean) => [
        "progress shown",
        "validated /ws/map.fml on /ws/in.json",
        `diagnostics of /ws/map.fml: ${ok}`,
        "progress hidden",
    ];
    const OFFERED = [...run(false), `load offered for ${MISSING[0].url}`];
    const LOADED = [...OFFERED, "package loaded", "maps parsed"];

    test("a run that ends gives its result report", async () => {
        await runGiving(COMPLETED).run(INPUTS);
        assert.deepStrictEqual(happened, [...run(true), "completed: /ws/report.json"]);
    });

    test("an older server gives no result report", async () => {
        await runGiving({ ok: true, data: undefined }).run(INPUTS);
        assert.deepStrictEqual(happened, [...run(true), "completed: no report"]);
    });

    test("a run that fails gives the server's message", async () => {
        await runGiving(FAILED).run(INPUTS);
        assert.deepStrictEqual(happened, [...run(false), "failed: boom"]);
    });

    test("no diagnostic is shown without a map", async () => {
        await runGiving(FAILED).run({ map: "", data: "/ws/in.json" });
        assert.ok(!happened.some((event) => event.startsWith("diagnostics")));
        assert.strictEqual(happened.at(-1), "failed: boom");
    });

    test("a missing definition offers to load the package, then the same files run again", async () => {
        await runGiving(LACKING, COMPLETED).run(INPUTS);
        assert.deepStrictEqual(happened, [...LOADED, ...run(true), "completed: /ws/report.json"]);
    });

    test("the second run may fail for another reason", async () => {
        await runGiving(LACKING, FAILED).run(INPUTS);
        assert.deepStrictEqual(happened, [...LOADED, ...run(false), "failed: boom"]);
    });

    test("a definition still missing after the load is told, without another offer", async () => {
        await runGiving(LACKING, LACKING).run(INPUTS);
        assert.deepStrictEqual(happened, [...LOADED, ...run(false), `still missing: ${MISSING[0].url}`]);
    });

    test("nothing is loaded nor run again when the user declines", async () => {
        accepts = false;
        await runGiving(LACKING).run(INPUTS);
        assert.deepStrictEqual(happened, OFFERED);
    });

    test("nothing runs again when there is no package", async () => {
        packageExists = false;
        await runGiving(LACKING).run(INPUTS);
        assert.deepStrictEqual(happened, OFFERED);
    });

    test("nothing runs again when the load fails", async () => {
        load = { ok: false, message: "HTTP 500" };
        await runGiving(LACKING).run(INPUTS);
        assert.deepStrictEqual(happened, [...OFFERED, "load failed: HTTP 500"]);
    });

    test("a server that does not list the missing definitions gives its message", async () => {
        const problem = { type: "definition-missing" as const, detail: "the server's text" };
        await runGiving({ ok: false, message: "the server's text", problem }).run(INPUTS);
        assert.deepStrictEqual(happened, [...run(false), "failed: the server's text"]);
    });
});

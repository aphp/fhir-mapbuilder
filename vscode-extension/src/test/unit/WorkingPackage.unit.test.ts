/**
 * Unit suite for `src/core/WorkingPackage.ts` (#399): fakes that write down what happens, in order; no `vscode`.
 */
import * as assert from "assert";
import type { PackageLoad, Result } from "../../core/ServerResults";
import { WorkingPackage, type RequestedLoadView } from "../../core/WorkingPackage";

const LOADED: PackageLoad = { loaded: ["my.ig#0.1.0"], missing: [] };
const PARTLY_LOADED: PackageLoad = { loaded: ["my.ig#0.1.0"], missing: [{ package: "a#dev", reason: "Not found." }] };

suite("WorkingPackage", () => {
    let happened: string[];
    let answer: Result<PackageLoad>;
    let packageExists: boolean;
    let workingPackage: WorkingPackage;

    /** Ends later, as a call to the server does. */
    async function later(done: string): Promise<void> {
        await new Promise((resolve) => setImmediate(resolve));
        happened.push(done);
    }

    const view: RequestedLoadView = {
        checkPackage: async () => {
            await later("package checked");
            return packageExists;
        },
        whileLoading: async (load) => {
            happened.push("progress shown");
            await load();
            happened.push("progress hidden");
        },
        loaded: (load) => happened.push(`loaded, ${load.missing.length} missing`),
        failed: (message) => happened.push(`failed: ${message}`),
    };

    setup(() => {
        happened = [];
        answer = { ok: true, data: LOADED };
        packageExists = true;
        const server = {
            resetAndLoadEngine: async () => {
                await later("engine reset");
                return answer;
            },
        };
        workingPackage = new WorkingPackage(server, () => later("maps parsed"));
    });

    test("a load parses the maps again, under the same progress", async () => {
        assert.strictEqual(await workingPackage.load(view), true);
        assert.deepStrictEqual(happened, [
            "progress shown",
            "engine reset",
            "loaded, 0 missing",
            "maps parsed",
            "progress hidden",
        ]);
    });

    test("a load without some dependencies succeeds and says which (ADR 0009)", async () => {
        answer = { ok: true, data: PARTLY_LOADED };
        assert.strictEqual(await workingPackage.load(view), true);
        assert.ok(happened.includes("loaded, 1 missing"));
    });

    test("the command validates once the maps are parsed again", async () => {
        await workingPackage.loadThenValidate(view, () => later("validated"));
        assert.deepStrictEqual(happened, [
            "package checked",
            "progress shown",
            "engine reset",
            "loaded, 0 missing",
            "maps parsed",
            "progress hidden",
            "validated",
        ]);
    });

    test("the command stops at a failed load, with one error", async () => {
        answer = { ok: false, message: "HTTP 500" };
        await workingPackage.loadThenValidate(view, () => later("validated"));
        assert.deepStrictEqual(happened, [
            "package checked",
            "progress shown",
            "engine reset",
            "failed: HTTP 500",
            "progress hidden",
        ]);
    });

    test("the command waits for the load that a build starts meanwhile, so it finds the maps", async () => {
        const command = workingPackage.loadThenValidate(view, () => later("validated"));
        while (!happened.includes("engine reset")) {
            await new Promise((resolve) => setImmediate(resolve));
        }
        const build = workingPackage.load(view);
        await Promise.all([command, build]);
        assert.deepStrictEqual(
            happened.filter((event) => /engine|maps|validated/.test(event)),
            ["engine reset", "maps parsed", "engine reset", "maps parsed", "validated"],
        );
    });

    test("a load that breaks does not block the next one", async () => {
        const broken = { ...view, loaded: () => assert.fail("broken view") };
        await assert.rejects(workingPackage.load(broken), /broken view/);
        assert.strictEqual(await workingPackage.load(view), true);
    });

    test("the command loads and validates nothing without a package", async () => {
        packageExists = false;
        await workingPackage.loadThenValidate(view, () => later("validated"));
        assert.deepStrictEqual(happened, ["package checked"]);
    });
});

/**
 * Unit suite for `src/FmlValidation.ts` (spec #143, ticket #149) — out-of-host,
 * `vscode` stubbed by `_setup.ts`. Target: >= 85 % line coverage.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import fs from "fs";
import os from "os";
import path from "path";
import { FmlDiagnostics } from "../../FmlDiagnostics";
import { WorkingPackage } from "../../core/WorkingPackage";
import { FmlValidation, type FmlValidationServer } from "../../FmlValidation";
import {
    commands,
    DiagnosticCollectionLike,
    languages,
    setConfig,
    setWorkspaceConfig,
    Uri,
    window,
    workspace,
} from "./vscode.mock";
import { LOADED, MISSING_WARNING, noopChannel, PARTLY_LOADED, standardTeardown } from "./_helpers";

function makeServer(packagePath?: string): FmlValidationServer {
    return {
        packagePath,
        validateStructureMap: sinon.stub().resolves({ ok: true, data: undefined }),
    };
}

suite("FmlValidation", () => {
    let server: FmlValidationServer;
    let load: sinon.SinonStub;
    let parseMaps: sinon.SinonStub;
    let val: FmlValidation;
    let diagnostics: DiagnosticCollectionLike;

    setup(() => {
        server = makeServer();
        diagnostics = languages.createDiagnosticCollection("fml");
        load = sinon.stub().resolves({ ok: true, data: LOADED });
        parseMaps = sinon.stub().resolves();
        val = makeValidation(server);
    });

    teardown(standardTeardown);

    function makeValidation(on: FmlValidationServer): FmlValidation {
        const workingPackage = new WorkingPackage({ resetAndLoadEngine: load }, parseMaps);
        return new FmlValidation(noopChannel, on, new FmlDiagnostics(diagnostics as never), workingPackage);
    }

    suite("validateAfterLoadingPackage", () => {
        setup(() => {
            sinon.stub(val, "isPackagePath").resolves(true);
            window.activeTextEditor = { document: { uri: { fsPath: "/ws/map.fml" } } };
            sinon.stub(window, "showOpenDialog").resolves([Uri.file("/data/in.json")]);
        });

        test("shows an info message naming the package and the dependencies it loaded", async () => {
            const info = sinon.stub(window, "showInformationMessage");
            const warn = sinon.stub(window, "showWarningMessage");
            load.resolves({ ok: true, data: LOADED });
            await val.validateAfterLoadingPackage();
            assert.deepStrictEqual(info.firstCall.args, ["Package my.ig#0.1.0 loaded, with fr.core#2.1.0."]);
            assert.strictEqual(warn.called, false);
        });

        test("warns, without a modal, about the dependencies that could not be loaded", async () => {
            sinon.stub(window, "showInformationMessage");
            const warn = sinon.stub(window, "showWarningMessage");
            load.resolves({ ok: true, data: PARTLY_LOADED });
            await val.validateAfterLoadingPackage();
            assert.deepStrictEqual(warn.firstCall.args, [MISSING_WARNING]);
        });

        test("validates the map open when the command starts, even if the user opens another one meanwhile", async () => {
            sinon.stub(window, "showInformationMessage");
            load.callsFake(async () => {
                window.activeTextEditor = { document: { uri: { fsPath: "/ws/other.fml" } } };
                return { ok: true, data: LOADED };
            });
            await val.validateAfterLoadingPackage();
            assert.deepStrictEqual((server.validateStructureMap as sinon.SinonStub).args, [
                ["/ws/map.fml", Uri.file("/data/in.json").fsPath],
            ]);
        });

        test("shows one error, followed by its cause, and validates nothing when nothing was loaded", async () => {
            const err = sinon.stub(window, "showErrorMessage");
            load.resolves({ ok: false, message: "HTTP 500" });
            await val.validateAfterLoadingPackage();
            assert.deepStrictEqual(err.args, [["Failed to load package: HTTP 500"]]);
            assert.strictEqual((server.validateStructureMap as sinon.SinonStub).called, false);
        });
    });

    suite("performValidation (via validateWithDefaultFiles)", () => {
        test("validates the file of the active editor with the configured data file", async () => {
            window.activeTextEditor = { document: { uri: { fsPath: "/ws/map.fml" } } };
            setConfig("dataFile", "/ws/in.json");
            await val.validateWithDefaultFiles();
            assert.deepStrictEqual((server.validateStructureMap as sinon.SinonStub).firstCall.args, [
                "/ws/map.fml",
                "/ws/in.json",
            ]);
        });

        /** Runs a validation that gives this result report, and lets the message settle. */
        async function runGiving(report: object): Promise<void> {
            (server.validateStructureMap as sinon.SinonStub).resolves({
                ok: true,
                data: { findings: [], file: "/ws/fml-generated/t_result-report.json", ...report },
            });
            await val.validateWithDefaultFiles();
            await new Promise((resolve) => setImmediate(resolve));
        }

        const findings = (errors: number, warnings: number) => [
            ...Array.from({ length: errors }, () => ({ level: "ERROR" })),
            ...Array.from({ length: warnings }, () => ({ level: "WARNING" })),
            { level: "INFORMATION" },
        ];

        for (const [report, text] of [
            [{ status: "checked", findings: findings(0, 0) }, "Transformation completed. The result has no errors."],
            [
                { status: "checked", findings: findings(0, 2) },
                "Transformation completed. The result has no errors (2 warnings).",
            ],
        ] as const) {
            test(`informs: ${text}`, async () => {
                const info = sinon.stub(window, "showInformationMessage").resolves(undefined);
                const warn = sinon.stub(window, "showWarningMessage").resolves(undefined);
                await runGiving(report);
                assert.deepStrictEqual(info.args, [[text, "Open result report"]]);
                assert.strictEqual(warn.called, false);
            });
        }

        for (const [report, text] of [
            [{ status: "checked", findings: findings(1, 0) }, "Transformation completed, but the result has 1 error."],
            [
                { status: "checked", findings: findings(35, 143) },
                "Transformation completed, but the result has 35 errors and 143 warnings.",
            ],
            [
                { status: "partially-checked", reason: "Unknown entry.", findings: [{ level: "FATAL" }] },
                "Transformation completed, but the result was only partly checked (1 error, 0 warnings): Unknown entry.",
            ],
            [
                { status: "not-checked", reason: "Unknown type.", findings: [{ level: "FATAL" }] },
                "Transformation completed, but the result was not checked: Unknown type.",
            ],
            [
                { status: "not-checked" },
                "Transformation completed, but the result was not checked: the validation server gave no reason.",
            ],
        ] as const) {
            test(`warns: ${text}`, async () => {
                const info = sinon.stub(window, "showInformationMessage").resolves(undefined);
                const warn = sinon.stub(window, "showWarningMessage").resolves(undefined);
                await runGiving(report);
                assert.deepStrictEqual(warn.args, [[text, "Open result report"]]);
                assert.strictEqual(info.called, false);
            });
        }

        test("opens the result report from the button of the message", async () => {
            sinon.stub(window, "showInformationMessage").resolves("Open result report");
            const execute = sinon.stub(commands, "executeCommand").resolves(undefined);
            await runGiving({ status: "checked" });
            const [command, uri] = execute.firstCall.args as [string, { fsPath: string }];
            assert.strictEqual(command, "vscode.open");
            assert.strictEqual(uri.fsPath, Uri.file("/ws/fml-generated/t_result-report.json").fsPath);
        });

        test("says so when the result report cannot be opened", async () => {
            sinon.stub(window, "showInformationMessage").resolves("Open result report");
            sinon.stub(commands, "executeCommand").rejects(new Error("file not found"));
            const err = sinon.stub(window, "showErrorMessage").resolves(undefined);
            await runGiving({ status: "checked" });
            assert.deepStrictEqual(err.args, [["The result report could not be opened: Error: file not found"]]);
        });

        test("opens nothing when the message is closed", async () => {
            sinon.stub(window, "showInformationMessage").resolves(undefined);
            const execute = sinon.stub(commands, "executeCommand").resolves(undefined);
            await runGiving({ status: "checked" });
            assert.strictEqual(execute.called, false);
        });

        test("reports success when the server gives no result report", async () => {
            const info = sinon.stub(window, "showInformationMessage");
            await val.validateWithDefaultFiles();
            assert.strictEqual(info.calledOnceWith("Validation completed successfully."), true);
        });

        test("reports an error followed by its cause when the validation fails", async () => {
            const err = sinon.stub(window, "showErrorMessage");
            (server.validateStructureMap as sinon.SinonStub).resolves({
                ok: false,
                message: "the validation server did not start within the expected time.",
            });
            await val.validateWithDefaultFiles();
            assert.strictEqual(
                err.calledOnceWith(
                    "Validation error occurred: the validation server did not start within the expected time.",
                ),
                true,
            );
        });
    });

    suite("diagnostics (#284)", () => {
        const syntaxError = {
            ok: false,
            message: "line 1, column 4: boom",
            problem: { type: "fml-syntax", detail: "boom", line: 1, column: 4 },
        };

        test("shows the FML syntax error of the validated file, then clears it once validation succeeds", async () => {
            window.activeTextEditor = { document: { uri: { fsPath: "/ws/missing-on-disk.fml" } } };
            sinon.stub(window, "showErrorMessage");
            (server.validateStructureMap as sinon.SinonStub).resolves(syntaxError);

            await val.validateWithDefaultFiles();

            const [diagnostic] = diagnostics.get(Uri.file("/ws/missing-on-disk.fml")) ?? [];
            assert.strictEqual(diagnostic?.message, "boom");
            assert.strictEqual(diagnostic.range.startLine, 0, "on line 1, even when the file cannot be read back");

            (server.validateStructureMap as sinon.SinonStub).resolves({ ok: true, data: undefined });
            await val.validateWithDefaultFiles();

            assert.strictEqual(diagnostics.get(Uri.file("/ws/missing-on-disk.fml")), undefined);
        });
    });

    suite("missing definitions (#377)", () => {
        const BUTTON = "Load package and run again";
        const MESSAGE = "StructureDefinition CoreDataSet is not in the loaded packages (and 2 more).";
        const absent = (name: string, mode = "source") => ({
            url: `http://example.org/StructureDefinition/${name}`,
            mode,
        });
        const failure = (...missingDefinitions: object[]) => ({
            ok: false,
            message: "the server's text",
            problem: { type: "definition-missing", detail: "the server's text", missingDefinitions },
        });
        const FAILURE = failure(absent("CoreDataSet"), absent("A"), absent("CoreDataSet", "target"), absent("B|1.0"));

        let validate: sinon.SinonStub;
        let error: sinon.SinonStub;
        let picker: sinon.SinonStub;

        setup(() => {
            validate = server.validateStructureMap as sinon.SinonStub;
            error = sinon.stub(window, "showErrorMessage").resolves(undefined);
            picker = sinon.stub(window, "showOpenDialog").resolves(undefined);
            sinon.stub(window, "showInformationMessage").resolves(undefined);
            sinon.stub(val, "isPackagePath").resolves(true);
            window.activeTextEditor = { document: { uri: { fsPath: "/ws/map.fml" } } };
            setConfig("dataFile", "/ws/in.json");
        });

        /** Runs the validation, and lets the messages and the run they start settle. */
        async function run(): Promise<void> {
            await val.validateWithDefaultFiles();
            await new Promise((resolve) => setImmediate(resolve));
        }

        /** Presses the button, after the user has moved to another editor and another data file. */
        function pressTheButtonFromAnotherEditor(): void {
            error.withArgs(MESSAGE, BUTTON).callsFake(() => {
                window.activeTextEditor = { document: { uri: { fsPath: "/ws/other.fml" } } };
                setConfig("dataFile", "/ws/other.json");
                return Promise.resolve(BUTTON);
            });
        }

        test("names the blocking definition, counts the others once each, and offers to load the package", async () => {
            validate.resolves(FAILURE);
            await run();
            assert.deepStrictEqual(error.args, [[MESSAGE, BUTTON]]);
            assert.strictEqual(load.called, false, "nothing is loaded until the user asks for it");
        });

        test("counts nothing when only one definition is missing, and leaves its version out", async () => {
            validate.resolves(failure(absent("CoreDataSet|1.0")));
            await run();
            assert.strictEqual(
                error.firstCall.args[0],
                "StructureDefinition CoreDataSet is not in the loaded packages.",
            );
        });

        test("the button loads the package, then runs again with the same map and data file", async () => {
            pressTheButtonFromAnotherEditor();
            validate.onFirstCall().resolves(FAILURE);
            await run();
            assert.strictEqual(load.calledOnce, true);
            assert.deepStrictEqual(validate.args, [
                ["/ws/map.fml", "/ws/in.json"],
                ["/ws/map.fml", "/ws/in.json"],
            ]);
            assert.strictEqual(load.firstCall.calledBefore(parseMaps.firstCall), true);
            assert.strictEqual(parseMaps.firstCall.calledBefore(validate.secondCall), true);
            assert.strictEqual(picker.called, false);
        });

        test("says that the package does not help, without a button, when the definition is still missing", async () => {
            pressTheButtonFromAnotherEditor();
            validate.resolves(FAILURE);
            await run();
            assert.deepStrictEqual(error.args, [
                [MESSAGE, BUTTON],
                ["The package was loaded, but it does not contain StructureDefinition CoreDataSet (and 2 more)."],
            ]);
            assert.strictEqual(validate.callCount, 2);
        });

        test("does not run again when the package cannot be loaded", async () => {
            pressTheButtonFromAnotherEditor();
            validate.resolves(FAILURE);
            load.resolves({ ok: false, message: "HTTP 500" });
            await run();
            assert.deepStrictEqual(error.lastCall.args, ["Failed to load package: HTTP 500"]);
            assert.strictEqual(validate.callCount, 1);
        });

        test("neither loads nor runs again when there is no package", async () => {
            pressTheButtonFromAnotherEditor();
            validate.resolves(FAILURE);
            (val.isPackagePath as sinon.SinonStub).resolves(false);
            await run();
            assert.match(String(error.lastCall.args[0]), /There is no output.package\.tgz/);
            assert.strictEqual(load.called, false);
            assert.strictEqual(validate.callCount, 1);
        });

        test("shows the server's text when it does not list the definitions", async () => {
            validate.resolves({ ...FAILURE, problem: { type: "definition-missing", detail: "the server's text" } });
            await run();
            assert.deepStrictEqual(error.args, [["Validation error occurred: the server's text"]]);
        });

        test("clears a former syntax error: the map parsed", async () => {
            validate.resolves({
                ok: false,
                message: "boom",
                problem: { type: "fml-syntax", detail: "boom", line: 1, column: 4 },
            });
            await run();
            assert.strictEqual(diagnostics.get(Uri.file("/ws/map.fml"))?.length, 1);
            validate.resolves(FAILURE);
            await run();
            assert.strictEqual(diagnostics.get(Uri.file("/ws/map.fml")), undefined);
        });
    });

    suite("validateWithPossibilityToChooseFiles", () => {
        const OLD = Uri.file("/data/A.json").fsPath;
        const PICKED = Uri.file("/data/B.json").fsPath;
        let validate: sinon.SinonStub;
        let picker: sinon.SinonStub;

        /** The value of the setting at each level. */
        const saved = () => {
            const { globalValue, workspaceValue } = workspace.getConfiguration().inspect("dataFile");
            return { user: globalValue, workspace: workspaceValue };
        };

        setup(() => {
            validate = server.validateStructureMap as sinon.SinonStub;
            picker = sinon.stub(window, "showOpenDialog").resolves([Uri.file("/data/B.json")]);
            sinon.stub(val, "isPackagePath").resolves(true);
            window.activeTextEditor = { document: { uri: { fsPath: "/ws/map.fml" } } };
        });

        test("validates on the picked file when the workspace settings define another one (#391)", async () => {
            setWorkspaceConfig("dataFile", OLD);
            await val.validateWithPossibilityToChooseFiles();
            assert.deepStrictEqual(validate.args, [["/ws/map.fml", PICKED]]);
        });

        for (const value of [OLD, ""]) {
            test(`replaces the workspace value "${value && "A.json"}", for the next commands too`, async () => {
                setConfig("dataFile", "/data/user.json");
                setWorkspaceConfig("dataFile", value);
                await val.validateWithPossibilityToChooseFiles();
                assert.deepStrictEqual(saved(), { user: "/data/user.json", workspace: PICKED });

                await val.validateWithDefaultFiles();
                assert.deepStrictEqual(validate.secondCall.args, ["/ws/map.fml", PICKED]);
            });
        }

        test("saves the choice in the user settings when the workspace does not define the setting", async () => {
            await val.validateWithPossibilityToChooseFiles();
            assert.deepStrictEqual(validate.args, [["/ws/map.fml", PICKED]]);
            assert.deepStrictEqual(saved(), { user: PICKED, workspace: undefined });
        });

        test("validates on the picked file, and warns, when the choice cannot be saved", async () => {
            setWorkspaceConfig("dataFile", OLD);
            sinon.stub(workspace.getConfiguration(), "update").rejects(new Error("read-only"));
            const warn = sinon.stub(window, "showWarningMessage");
            await val.validateWithPossibilityToChooseFiles();
            assert.deepStrictEqual(validate.args, [["/ws/map.fml", PICKED]]);
            assert.deepStrictEqual(warn.args, [
                ["The data file could not be saved in the settings for the next time: Error: read-only"],
            ]);
        });

        test("neither validates nor saves anything when the dialog is cancelled", async () => {
            setWorkspaceConfig("dataFile", OLD);
            picker.resolves(undefined);
            await val.validateWithPossibilityToChooseFiles();
            assert.strictEqual(validate.called, false);
            assert.deepStrictEqual(saved(), { user: undefined, workspace: OLD });
        });
    });

    suite("checkPackagePath / checkPackagePathWarningMessage", () => {
        test("warning variant returns true and stays silent when the package exists", async () => {
            sinon.stub(val, "isPackagePath").resolves(true);
            const warn = sinon.stub(window, "showWarningMessage");
            assert.strictEqual(await val.checkPackagePathWarningMessage(), true);
            assert.strictEqual(warn.called, false);
        });

        test("warning variant returns false and warns when the package is missing", async () => {
            sinon.stub(val, "isPackagePath").resolves(false);
            const warn = sinon.stub(window, "showWarningMessage");
            assert.strictEqual(await val.checkPackagePathWarningMessage(), false);
            assert.strictEqual(warn.calledOnce, true);
        });

        test("error variant returns false and shows an error when the package is missing", async () => {
            sinon.stub(val, "isPackagePath").resolves(false);
            const err = sinon.stub(window, "showErrorMessage");
            assert.strictEqual(await val.checkPackagePath(), false);
            assert.strictEqual(err.calledOnce, true);
        });

        test("error variant returns true when the package exists", async () => {
            sinon.stub(val, "isPackagePath").resolves(true);
            assert.strictEqual(await val.checkPackagePath(), true);
        });
    });

    suite("isPackagePath", () => {
        let folder: string;

        setup(() => {
            // A space in the path, as in C:\Users\Jane Doe\…
            folder = fs.mkdtempSync(path.join(os.tmpdir(), "fml validation "));
        });

        teardown(() => fs.rmSync(folder, { recursive: true, force: true }));

        /** A validation whose server loads the working package from `packagePath`. */
        function validationFor(packagePath: string | undefined): FmlValidation {
            return makeValidation(makeServer(packagePath));
        }

        test("accepts a package path containing spaces when the file exists", async () => {
            const packagePath = path.join(folder, "output", "package.tgz");
            fs.mkdirSync(path.dirname(packagePath));
            fs.writeFileSync(packagePath, "");
            assert.strictEqual(await validationFor(packagePath).isPackagePath(), true);
        });

        test("rejects a package path whose file does not exist", async () => {
            assert.strictEqual(await validationFor(path.join(folder, "output", "package.tgz")).isPackagePath(), false);
        });

        test("rejects a missing package path: no workspace folder", async () => {
            assert.strictEqual(await validationFor(undefined).isPackagePath(), false);
        });
    });
});

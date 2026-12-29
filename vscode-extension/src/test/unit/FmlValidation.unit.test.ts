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
import { FmlValidation } from "../../FmlValidation";
import type { ValidationServer } from "../../ValidationServer";
import { commands, DiagnosticCollectionLike, languages, setConfig, Uri, window } from "./vscode.mock";
import { LOADED, MISSING_WARNING, noopChannel, PARTLY_LOADED, priv, standardTeardown } from "./_helpers";

function makeServer(): ValidationServer {
    return {
        validateStructureMap: sinon.stub().resolves({ ok: true, data: undefined }),
        resetAndLoadEngine: sinon.stub().resolves({ ok: true, data: { loaded: ["my.ig#0.1.0"], missing: [] } }),
    } as unknown as ValidationServer;
}

suite("FmlValidation", () => {
    let server: ValidationServer;
    let val: FmlValidation;
    let diagnostics: DiagnosticCollectionLike;

    setup(() => {
        server = makeServer();
        diagnostics = languages.createDiagnosticCollection("fml");
        val = new FmlValidation(noopChannel, server, new FmlDiagnostics(diagnostics as never));
    });

    teardown(standardTeardown);

    suite("loadPackage", () => {
        test("shows an info message naming the package and the dependencies it loaded", async () => {
            const info = sinon.stub(window, "showInformationMessage");
            const warn = sinon.stub(window, "showWarningMessage");
            (server.resetAndLoadEngine as sinon.SinonStub).resolves({ ok: true, data: LOADED });
            await val.loadPackage();
            assert.deepStrictEqual(info.firstCall.args, ["Package my.ig#0.1.0 loaded, with fr.core#2.1.0."]);
            assert.strictEqual(warn.called, false);
        });

        test("warns, without a modal, about the dependencies that could not be loaded", async () => {
            sinon.stub(window, "showInformationMessage");
            const warn = sinon.stub(window, "showWarningMessage");
            (server.resetAndLoadEngine as sinon.SinonStub).resolves({ ok: true, data: PARTLY_LOADED });
            await val.loadPackage();
            assert.deepStrictEqual(warn.firstCall.args, [MISSING_WARNING]);
        });

        test("shows an error message followed by its cause when nothing was loaded", async () => {
            const err = sinon.stub(window, "showErrorMessage");
            (server.resetAndLoadEngine as sinon.SinonStub).resolves({ ok: false, message: "HTTP 500" });
            await val.loadPackage();
            assert.strictEqual(err.calledOnceWith("Failed to load package: HTTP 500"), true);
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

    suite("validateWithPossibilityToChooseFiles", () => {
        test("runs the validation when an editor is active and the dialog is confirmed", async () => {
            window.activeTextEditor = { document: { uri: { fsPath: "/ws/map.fml" } } };
            sinon.stub(val, "isPackagePath").resolves(true);
            sinon.stub(val, "openFileDialog").resolves(true);
            const perform = sinon.stub(priv(val), "performValidation").resolves();

            await val.validateWithPossibilityToChooseFiles();

            assert.strictEqual(perform.calledOnce, true);
        });

        test("does not validate when the dialog is cancelled", async () => {
            window.activeTextEditor = { document: { uri: { fsPath: "/ws/map.fml" } } };
            sinon.stub(val, "isPackagePath").resolves(true);
            sinon.stub(val, "openFileDialog").resolves(false);
            const perform = sinon.stub(priv(val), "performValidation").resolves();

            await val.validateWithPossibilityToChooseFiles();

            assert.strictEqual(perform.called, false);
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

    suite("openFileDialog", () => {
        test("stores the chosen file and returns true", async () => {
            sinon.stub(window, "showOpenDialog").resolves([Uri.file("/data/in.json")]);
            assert.strictEqual(await val.openFileDialog(), true);
        });

        test("returns false when the dialog is dismissed", async () => {
            sinon.stub(window, "showOpenDialog").resolves(undefined);
            assert.strictEqual(await val.openFileDialog(), false);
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
            const withPackage = { ...makeServer(), packagePath } as unknown as ValidationServer;
            return new FmlValidation(noopChannel, withPackage, new FmlDiagnostics(diagnostics as never));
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

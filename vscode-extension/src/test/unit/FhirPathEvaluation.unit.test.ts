/**
 * Unit suite for `src/FhirPathEvaluation.ts` (#376), the adapter of the FHIRPath session to VS Code: what each question
 * and message looks like, and the result document. What is asked, and when, is in `FhirPathSession.unit.test.ts`.
 * `vscode` is stubbed by `_setup.ts`.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import fs from "fs";
import os from "os";
import path from "path";
import { FhirPathEvaluation, fhirPathView } from "../../FhirPathEvaluation";
import type { FhirPathView } from "../../core/FhirPathSession";
import { setConfig, setWorkspaceConfig, Uri, window, workspace } from "./vscode.mock";
import { standardTeardown } from "./_helpers";

suite("FhirPathEvaluation", () => {
    let tmp: string;
    let dataFile: string;
    let pick: sinon.SinonStub;
    let input: sinon.SinonStub;

    /** The user picks the choice at this place of the next list. */
    const picks = (index: number) => pick.callsFake((choices) => Promise.resolve(choices[index]));

    setup(() => {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fhirpath-"));
        dataFile = path.join(tmp, "patient.json");
        fs.writeFileSync(dataFile, "{}");
        setConfig("dataFile", dataFile);
        pick = sinon.stub(window, "showQuickPick").resolves(undefined);
        input = sinon.stub(window, "showInputBox").resolves(undefined);
    });

    teardown(() => {
        standardTeardown();
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    suite("command", () => {
        const ITEMS = [{ type: "id", path: "Patient.id", value: "p1" }];
        const FML = 'map "x" = "x"\ngroup names(source src, target tgt) { src.id as i -> tgt.id = i "r"; }';
        let fml: string;
        let evaluate: sinon.SinonStub;
        let show: sinon.SinonStub;
        let offerToLoad: sinon.SinonStub;
        let command: FhirPathEvaluation;

        const shown = () => JSON.parse(command.results.provideTextDocumentContent());

        function openFml(scheme = "file"): void {
            window.activeTextEditor = {
                selection: { start: "the start" },
                document: {
                    uri: { ...Uri.file("/ws/map.fml"), scheme },
                    languageId: "fml",
                    getText: (range?: unknown) => (range ? "id" : fml),
                    offsetAt: (position: unknown) => (position === "the start" ? FML.indexOf("src.id") : -1),
                },
            } as never;
        }

        setup(() => {
            fml = FML;
            openFml();
            picks(0);
            input.callsFake((options) => Promise.resolve(options.value));
            evaluate = sinon.stub().resolves({ ok: true, data: { items: ITEMS, variables: {} } });
            sinon.stub(workspace, "openTextDocument").resolves("the document");
            show = sinon.stub(window, "showTextDocument").resolves();
            offerToLoad = sinon.stub().resolves(false);
            command = new FhirPathEvaluation({ evaluateFhirPath: evaluate }, offerToLoad);
        });

        test("evaluates the selection on the data file, and shows the result beside", async () => {
            await command.run();
            assert.deepStrictEqual(evaluate.args, [
                [{ expression: "id", data: dataFile, source: "/ws/map.fml", group: "names", variables: {} }],
            ]);
            assert.deepStrictEqual(shown(), {
                expression: "id",
                data: dataFile,
                group: "names",
                variables: {},
                items: ITEMS,
            });
            assert.deepStrictEqual(show.args, [
                ["the document", { viewColumn: -2, preserveFocus: true, preview: false }],
            ]);
        });

        test("shows an empty result as an empty list", async () => {
            evaluate.resolves({ ok: true, data: { items: [], variables: {} } });
            await command.run();
            assert.deepStrictEqual(shown().items, []);
        });

        test("shows that there was no group, and why the map was not used", async () => {
            fml = 'map "x" = "x"';
            evaluate.resolves({ ok: true, data: { items: ITEMS, variables: {}, mapNotUsed: "It does not parse." } });
            await command.run();
            assert.strictEqual(shown().group, null);
            assert.strictEqual(shown().mapNotUsed, "It does not parse.");
        });

        test("offers to load the package that may have a missing definition", async () => {
            const missingDefinitions = [{ url: "ehr", mode: "source" }];
            const problem = { type: "definition-missing", detail: "", missingDefinitions };
            evaluate.resolves({ ok: false, message: "", problem });
            await command.run();
            assert.deepStrictEqual(offerToLoad.args, [[missingDefinitions]]);
        });

        test("tells the result document that it changed, at each evaluation", async () => {
            const changed = sinon.spy();
            command.results.onDidChange(changed);
            await command.run();
            await command.run();
            assert.strictEqual(changed.callCount, 2);
        });

        test("leaves the last result in place after an error", async () => {
            sinon.stub(window, "showErrorMessage");
            await command.run();
            evaluate.resolves({ ok: false, message: "boom" });
            await command.run();
            assert.deepStrictEqual(shown().items, ITEMS);
            assert.strictEqual(show.callCount, 1);
        });

        for (const [text, open] of [
            ["no file is active", () => (window.activeTextEditor = undefined)],
            ["the FML file is not on disk", () => openFml("untitled")],
        ] as const) {
            test(`asks for an FML file when ${text}`, async () => {
                const warn = sinon.stub(window, "showWarningMessage");
                open();
                await command.run();
                assert.deepStrictEqual(warn.args, [["Open an FML file to evaluate a FHIRPath expression."]]);
                assert.strictEqual(pick.called, false);
                assert.strictEqual(input.called, false);
            });
        }
    });

    suite("view", () => {
        let view: FhirPathView;

        setup(() => {
            view = fhirPathView({ show: () => Promise.resolve() });
        });

        suite("data file (#390)", () => {
            test("shows the current file with its folder first", async () => {
                picks(0);
                assert.strictEqual(await view.askDataFile(), dataFile);
                assert.deepStrictEqual(pick.args, [
                    [
                        [
                            { label: "patient.json", description: tmp },
                            { label: "$(folder-opened) Choose another file..." },
                        ],
                        {
                            title: "Data file of the evaluation",
                            placeHolder: "The expression is evaluated on the resource of this file",
                            ignoreFocusOut: true,
                        },
                    ],
                ]);
            });

            test("takes another file, and shows it first the next time", async () => {
                const another = path.join(tmp, "another.json");
                fs.writeFileSync(another, "{}");
                sinon.stub(window, "showOpenDialog").resolves([Uri.file(another)]);
                picks(1);
                assert.strictEqual(await view.askDataFile(), another);
                await view.askDataFile();
                assert.strictEqual(pick.secondCall.args[0][0].label, "another.json");
            });

            test("has no answer when the list or the dialog is cancelled", async () => {
                const open = sinon.stub(window, "showOpenDialog").resolves(undefined);
                assert.strictEqual(await view.askDataFile(), undefined);
                assert.strictEqual(open.called, false);
                picks(1);
                assert.strictEqual(await view.askDataFile(), undefined);
                assert.strictEqual(open.called, true);
            });

            for (const setting of ["", "/no/such/file.json"]) {
                test(`opens the dialog and keeps the file when the setting is "${setting}"`, async () => {
                    setConfig("dataFile", setting);
                    sinon.stub(window, "showOpenDialog").resolves([Uri.file(dataFile)]);
                    assert.strictEqual(await view.askDataFile(), dataFile);
                    assert.strictEqual(pick.called, false, "there is no current file to show");
                    assert.strictEqual(workspace.getConfiguration().get("dataFile"), dataFile);
                });
            }

            test("keeps the file in the workspace settings when they define the setting (#391)", async () => {
                setWorkspaceConfig("dataFile", "/no/such/file.json");
                sinon.stub(window, "showOpenDialog").resolves([Uri.file(dataFile)]);
                assert.strictEqual(await view.askDataFile(), dataFile);
                assert.strictEqual(workspace.getConfiguration().get("dataFile"), dataFile);
            });
        });

        test("lists the groups in the order given, and says that the cursor is outside them", async () => {
            picks(1);
            assert.strictEqual((await view.askGroup([{ group: "acts" }, {}, { group: "names" }]))?.group, undefined);
            assert.deepStrictEqual(pick.args, [
                [
                    [
                        { label: "acts", group: "acts" },
                        { label: "No group", description: "for an expression without the variables of the map" },
                        { label: "names", group: "names" },
                    ],
                    {
                        title: "Group of the expression",
                        placeHolder:
                            "The cursor is outside any group: pick the one whose variables the expression uses",
                        ignoreFocusOut: true,
                    },
                ],
            ]);
            picks(0);
            assert.strictEqual((await view.askGroup([{ group: "acts" }, {}]))?.group, "acts");
            pick.resolves(undefined);
            assert.strictEqual(await view.askGroup([{ group: "acts" }, {}]), undefined);
        });

        test("asks for the expression, and names the data file and the group", async () => {
            input.resolves("birthDate");
            assert.strictEqual(
                await view.askExpression({ data: dataFile, group: "names", proposed: "id" }),
                "birthDate",
            );
            await view.askExpression({ data: dataFile, proposed: "" });
            assert.deepStrictEqual(input.firstCall.args, [
                {
                    title: "Evaluate a FHIRPath expression",
                    prompt: "Evaluated on the resource of patient.json, not on the current element of a rule. Group: names",
                    placeHolder: "Patient.name.where(use = 'official').family",
                    value: "id",
                    ignoreFocusOut: true,
                },
            ]);
            assert.match(input.secondCall.args[0].prompt, /Group: none$/);
        });

        test("lists the other groups, then the same one to type a value", async () => {
            const question = { absent: ["acte"], group: "names", others: ["acts", "third"] };
            picks(1);
            assert.strictEqual(await view.askOtherGroup(question), "third");
            picks(2);
            assert.strictEqual(await view.askOtherGroup(question), "names");
            pick.resolves(undefined);
            assert.strictEqual(await view.askOtherGroup({ ...question, absent: ["a", "b"] }), undefined);

            const [choices, options] = pick.firstCall.args;
            assert.deepStrictEqual(
                choices.map((choice: { label: string }) => choice.label),
                ["acts", "third", "$(edit) Keep the group names and type a value..."],
            );
            assert.deepStrictEqual(options, {
                title: "Group of the expression",
                placeHolder: "%acte is not a variable of the group names: pick the right group",
                ignoreFocusOut: true,
            });
            assert.strictEqual(
                pick.thirdCall.args[1].placeHolder,
                "%a, %b are not variables of the group names: pick the right group",
            );
        });

        test("lists the elements a variable can be, then a value to type", async () => {
            const elements = [
                { label: "Dupont, Marie", type: "HumanName", path: "Patient.name[0]" },
                { label: "2", type: "integer", value: "2" },
            ];
            picks(1);
            assert.deepStrictEqual(await view.askElement("nom", elements), elements[1]);
            picks(2);
            assert.strictEqual(await view.askElement("nom", elements), "typed-value");
            pick.resolves(undefined);
            assert.strictEqual(await view.askElement("nom", elements), undefined);

            const [choices, options] = pick.firstCall.args;
            assert.strictEqual(choices.length, 3);
            assert.strictEqual(choices[0].label, "Dupont, Marie");
            assert.strictEqual(choices[0].description, "HumanName");
            assert.strictEqual(choices[0].detail, "Patient.name[0]");
            assert.strictEqual(choices[2].label, "$(edit) Type a value...");
            assert.deepStrictEqual(options, {
                title: "Value of %nom",
                placeHolder: "A map runs the rule once for each: pick one",
                matchOnDescription: true,
                matchOnDetail: true,
                ignoreFocusOut: true,
            });
        });

        for (const [reason, title] of [
            [undefined, "Type of %id"],
            ["no-element", "Type of %id - no element in this data file"],
            ["not-in-group", "Type of %id - not a variable of this group"],
            ["a-newer-reason", "Type of %id - a-newer-reason"],
        ] as const) {
            test(`lists the types, and says why: ${reason}`, async () => {
                picks(1);
                assert.strictEqual(await view.askType({ name: "id", reason, types: ["date", "string"] }), "string");
                assert.deepStrictEqual(pick.args, [
                    [
                        ["date", "string"],
                        { title, placeHolder: "The value is read as this type", ignoreFocusOut: true },
                    ],
                ]);
            });
        }

        test("asks for the value of a type", async () => {
            input.resolves("");
            assert.strictEqual(await view.askValue({ name: "birth", type: "date", proposed: "1965-09-21" }), "");
            assert.deepStrictEqual(input.args, [
                [
                    {
                        title: "Value of %birth (date)",
                        prompt: "Plain text, without FHIRPath quotes",
                        value: "1965-09-21",
                        ignoreFocusOut: true,
                    },
                ],
            ]);
        });

        test("tells what the session says", () => {
            const info = sinon.stub(window, "showInformationMessage");
            const error = sinon.stub(window, "showErrorMessage");
            view.suggested("Write its type in the map.");
            view.mapNotUsed("The map does not parse.");
            view.createdByMap(["a"]);
            view.createdByMap(["a", "b"]);
            view.failed("boom");
            view.stillMissing([{ url: "ehr", mode: "source" }]);
            assert.deepStrictEqual(info.args as unknown[][], [
                ["Write its type in the map."],
                ["The map could not be used. The map does not parse."],
                ["The map creates %a: the data file has no value for it."],
                ["The map creates %a, %b: the data file has no value for them."],
            ]);
            assert.deepStrictEqual(error.args as unknown[][], [
                ["FHIRPath evaluation failed: boom"],
                ["The package was loaded, but it does not contain StructureDefinition ehr."],
            ]);
        });
    });
});

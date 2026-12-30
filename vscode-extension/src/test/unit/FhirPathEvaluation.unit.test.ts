/**
 * Unit suite for `src/FhirPathEvaluation.ts` (#376) — the command as the user goes through it: input box, data file,
 * variables, result document. `vscode` is stubbed by `_setup.ts`, the validation server by a fake.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import fs from "fs";
import os from "os";
import path from "path";
import { FhirPathEvaluation } from "../../FhirPathEvaluation";
import type { ValidationServer } from "../../ValidationServer";
import { setConfig, setWorkspaceConfig, Uri, window, workspace } from "./vscode.mock";
import { standardTeardown } from "./_helpers";

const FML = `map "x" = "x"
group names(source src, target tgt) { src.name as nom -> tgt.id = (%nom.family) "r"; }`;

const TWO_GROUPS = `${FML}
group acts(source src, target tgt) { src.act as acte -> tgt.id = (%acte.id) "a"; }`;

/** The map and the group of a request in the only group of FML. */
const IN_NAMES = { source: "/ws/map.fml", group: "names" };

const ITEMS = [{ type: "date", path: "Patient.birthDate", value: "1965-09-21" }];

suite("FhirPathEvaluation", () => {
    let tmp: string;
    let dataFile: string;
    let evaluate: sinon.SinonStub;
    let input: sinon.SinonStub;
    let fml: string;
    // Each list the command shows, by what it asks for: the variables' ones are in `pick`
    let pickFile: sinon.SinonStub;
    let pickGroup: sinon.SinonStub;
    let pick: sinon.SinonStub;
    let showError: sinon.SinonStub;
    let show: sinon.SinonStub;
    let offerToLoad: sinon.SinonStub;
    let command: FhirPathEvaluation;
    let cursor: string;

    function select(text: string): void {
        window.activeTextEditor = {
            selection: {},
            document: {
                uri: Uri.file("/ws/map.fml"),
                languageId: "fml",
                getText: (range?: unknown) => (range ? text : fml),
                offsetAt: () => fml.indexOf(cursor),
            },
        } as never;
    }

    function unbound(names: string[], map: object = {}) {
        const detail = `No value for the variables of the expression: %${names.join(", %")}.`;
        return { ok: false, message: detail, problem: { type: "fhirpath", detail, unboundVariables: names, ...map } };
    }

    const answer = (variables: object, more: object = {}) => ({ ok: true, data: { items: ITEMS, variables, ...more } });

    /** The labels of the list a call shows. */
    const labels = (call: sinon.SinonSpyCall) => call.args[0].map((choice: { label: string }) => choice.label);

    const shown = () => JSON.parse(command.results.provideTextDocumentContent());

    setup(() => {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fhirpath-"));
        dataFile = path.join(tmp, "patient.json");
        fs.writeFileSync(dataFile, "{}");
        setConfig("dataFile", dataFile);
        fml = FML;
        cursor = "map";
        select("");
        evaluate = sinon.stub().resolves(answer({}));
        input = sinon.stub(window, "showInputBox").resolves("birthDate");
        pickFile = sinon.stub().callsFake((choices) => Promise.resolve(choices[0]));
        pickGroup = sinon.stub().callsFake((choices) => Promise.resolve(choices[0]));
        pick = sinon.stub();
        sinon.stub(window, "showQuickPick").callsFake(((choices: unknown, options: { title: string }) => {
            const ask = /^Data file/.test(options.title) ? pickFile : /^Group/.test(options.title) ? pickGroup : pick;
            return ask(choices, options);
        }) as never);
        showError = sinon.stub(window, "showErrorMessage");
        sinon.stub(workspace, "openTextDocument").resolves("the document");
        show = sinon.stub(window, "showTextDocument").resolves();
        offerToLoad = sinon.stub().resolves(false);
        command = new FhirPathEvaluation({ evaluateFhirPath: evaluate } as unknown as ValidationServer, offerToLoad);
    });

    teardown(() => {
        standardTeardown();
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    test("evaluates what the user types on the configured data file, and shows the result beside", async () => {
        await command.run();

        assert.deepStrictEqual(evaluate.firstCall.args, [
            { expression: "birthDate", data: dataFile, ...IN_NAMES, variables: {} },
        ]);
        assert.deepStrictEqual(shown(), {
            expression: "birthDate",
            data: dataFile,
            group: "names",
            variables: {},
            items: ITEMS,
        });
        assert.strictEqual(show.calledOnce, true);
        assert.strictEqual(show.firstCall.args[0], "the document");
        assert.strictEqual(show.firstCall.args[1].viewColumn, -2);
        assert.strictEqual(show.firstCall.args[1].preserveFocus, true);
        assert.strictEqual(showError.called, false);
    });

    test("shows an empty result as an empty list", async () => {
        evaluate.resolves({ ok: true, data: { items: [], variables: {} } });
        await command.run();
        assert.deepStrictEqual(shown().items, []);
    });

    test("offers the selected text, on one line, and names the data file", async () => {
        select("name\n        .where(use = 'official')");
        await command.run();
        assert.strictEqual(input.firstCall.args[0].value, "name .where(use = 'official')");
        assert.match(input.firstCall.args[0].prompt, /patient\.json/);
    });

    test("offers the last expression when nothing is selected", async () => {
        await command.run();
        await command.run();
        assert.strictEqual(input.firstCall.args[0].value, "");
        assert.strictEqual(input.secondCall.args[0].value, "birthDate");
    });

    test("tells the result document that it changed, at each evaluation", async () => {
        const changed = sinon.spy();
        command.results.onDidChange(changed);
        await command.run();
        await command.run();
        assert.strictEqual(changed.callCount, 2);
    });

    for (const answer of [undefined, "  "]) {
        test(`evaluates nothing when the expression is ${answer === undefined ? "cancelled" : "blank"}`, async () => {
            input.resolves(answer);
            await command.run();
            assert.strictEqual(evaluate.called, false);
            assert.strictEqual(show.called, false);
        });
    }

    test("asks for an FML file when none is active", async () => {
        const warn = sinon.stub(window, "showWarningMessage");
        window.activeTextEditor = undefined;
        await command.run();
        assert.strictEqual(warn.calledOnce, true);
        assert.strictEqual(input.called, false);
    });

    for (const setting of ["", "/no/such/file.json"]) {
        test(`asks for the data file and keeps it when the setting is "${setting}"`, async () => {
            setConfig("dataFile", setting);
            const open = sinon.stub(window, "showOpenDialog").resolves([Uri.file(dataFile)]);
            await command.run();
            assert.strictEqual(pickFile.called, false, "there is no current file to show");
            assert.strictEqual(open.calledOnce, true);
            assert.strictEqual(evaluate.firstCall.args[0].data, dataFile);
            assert.strictEqual(workspace.getConfiguration().get("dataFile"), dataFile);
        });
    }

    test("evaluates on the picked file, kept in the workspace settings when they define the setting (#391)", async () => {
        setWorkspaceConfig("dataFile", "/no/such/file.json");
        sinon.stub(window, "showOpenDialog").resolves([Uri.file(dataFile)]);
        await command.run();
        assert.strictEqual(evaluate.firstCall.args[0].data, dataFile);
        assert.strictEqual(workspace.getConfiguration().get("dataFile"), dataFile);
    });

    test("evaluates nothing when no data file is picked", async () => {
        setConfig("dataFile", "");
        await command.run();
        assert.strictEqual(input.called, false);
        assert.strictEqual(evaluate.called, false);
    });

    suite("data file (#390)", () => {
        test("shows the current file with its folder first, at each evaluation", async () => {
            await command.run();
            await command.run();
            assert.strictEqual(pickFile.callCount, 2);
            const [current, other] = pickFile.firstCall.args[0];
            assert.strictEqual(current.label, "patient.json");
            assert.strictEqual(current.description, tmp);
            assert.match(other.label, /Choose another file/);
        });

        test("evaluates on another file, and shows it first the next time", async () => {
            const another = path.join(tmp, "another.json");
            fs.writeFileSync(another, "{}");
            sinon.stub(window, "showOpenDialog").resolves([Uri.file(another)]);
            pickFile.onFirstCall().callsFake((choices) => Promise.resolve(choices[1]));
            await command.run();
            assert.strictEqual(evaluate.firstCall.args[0].data, another);

            await command.run();
            assert.strictEqual(pickFile.secondCall.args[0][0].label, "another.json");
        });

        test("stops when the list or the dialog is cancelled", async () => {
            pickFile.onFirstCall().resolves(undefined);
            await command.run();
            pickFile.onSecondCall().callsFake((choices) => Promise.resolve(choices[1]));
            sinon.stub(window, "showOpenDialog").resolves(undefined);
            await command.run();
            assert.strictEqual(input.called, false);
            assert.strictEqual(evaluate.called, false);
        });
    });

    suite("group (#390)", () => {
        setup(() => {
            fml = TWO_GROUPS;
        });

        test("uses the only group of the map without asking, when the cursor is outside it", async () => {
            fml = FML;
            await command.run();
            assert.strictEqual(pickGroup.called, false);
            assert.strictEqual(evaluate.firstCall.args[0].group, "names");
        });

        test("lists the groups when the cursor is outside them, and says so", async () => {
            pickGroup.callsFake((choices) => Promise.resolve(choices[1]));
            await command.run();
            assert.deepStrictEqual(labels(pickGroup.firstCall), ["names", "acts", "No group"]);
            assert.match(pickGroup.firstCall.args[1].placeHolder, /cursor is outside any group/);
            assert.strictEqual(evaluate.firstCall.args[0].source, "/ws/map.fml");
            assert.strictEqual(evaluate.firstCall.args[0].group, "acts");
            assert.strictEqual(shown().group, "acts");
        });

        test("offers the last choice for that file first", async () => {
            pickGroup.onFirstCall().callsFake((choices) => Promise.resolve(choices[1]));
            await command.run();
            pickGroup.onSecondCall().callsFake((choices) => Promise.resolve(choices[2]));
            await command.run();
            assert.deepStrictEqual(labels(pickGroup.secondCall), ["acts", "names", "No group"]);
            await command.run();
            assert.deepStrictEqual(labels(pickGroup.thirdCall), ["No group", "names", "acts"]);

            window.activeTextEditor!.document.uri.fsPath = "/ws/other.fml";
            await command.run();
            assert.deepStrictEqual(labels(pickGroup.getCall(3)), ["names", "acts", "No group"]);
        });

        test("uses the group at the cursor, even after another choice", async () => {
            await command.run();
            cursor = "%acte";
            await command.run();
            assert.strictEqual(pickGroup.callCount, 1);
            assert.strictEqual(evaluate.secondCall.args[0].group, "acts");
        });

        test("shows the group in the input box", async () => {
            cursor = "%acte";
            await command.run();
            assert.match(input.firstCall.args[0].prompt, /Group: acts/);
        });

        for (const [text, map] of [
            ['with "No group"', TWO_GROUPS],
            ["when the file has no group", 'map "x" = "x"'],
        ]) {
            test(`sends no map ${text}, and shows that there is no group`, async () => {
                fml = map;
                pickGroup.callsFake((choices) => Promise.resolve(choices[2]));
                await command.run();
                assert.deepStrictEqual(evaluate.firstCall.args, [
                    { expression: "birthDate", data: dataFile, variables: {} },
                ]);
                assert.match(input.firstCall.args[0].prompt, /Group: none/);
                assert.strictEqual(shown().group, null);
            });
        }

        test("stops when the list is cancelled", async () => {
            pickGroup.resolves(undefined);
            await command.run();
            assert.strictEqual(input.called, false);
            assert.strictEqual(evaluate.called, false);
        });
    });

    suite("variables", () => {
        setup(() => {
            evaluate.onFirstCall().resolves(unbound(["birth", "id"]));
            input.onCall(0).resolves("%birth.toString() + %id");
            input.onCall(1).resolves("1965-09-21");
            input.onCall(2).resolves("");
            pick.onCall(0).resolves("date");
            pick.onCall(1).resolves("string");
        });

        test("asks the type then the value of each one, and evaluates again with them", async () => {
            const variables = { birth: { type: "date", value: "1965-09-21" }, id: { type: "string", value: "" } };
            evaluate.onSecondCall().resolves(answer(variables));
            await command.run();

            assert.strictEqual(evaluate.callCount, 2);
            assert.deepStrictEqual(evaluate.secondCall.args[0].variables, variables);
            assert.deepStrictEqual(shown().variables, variables);
            assert.strictEqual(pick.firstCall.args[0][0], "string");
            assert.match(pick.firstCall.args[1].title, /%birth/);
            assert.match(input.secondCall.args[0].title, /%birth/);
        });

        test("offers the type and the value given last", async () => {
            await command.run();
            evaluate.onCall(2).resolves(unbound(["birth"]));
            input.onCall(3).resolves("%birth");
            input.onCall(4).resolves("1970-01-01");
            pick.onCall(2).resolves("date");
            await command.run();

            assert.strictEqual(pick.thirdCall.args[0][0], "date");
            assert.strictEqual(pick.thirdCall.args[0].length, pick.firstCall.args[0].length);
            assert.strictEqual(input.getCall(4).args[0].value, "1965-09-21");
        });

        test("does not offer a value of another type", async () => {
            await command.run();
            evaluate.onCall(2).resolves(unbound(["birth"]));
            input.onCall(3).resolves("%birth");
            pick.onCall(2).resolves("integer");
            await command.run();
            assert.strictEqual(input.getCall(4).args[0].value, "");
        });

        test("stops when a type or a value is cancelled", async () => {
            pick.onCall(0).resolves(undefined);
            await command.run();
            assert.strictEqual(evaluate.callCount, 1);

            evaluate.onCall(1).resolves(unbound(["birth"]));
            input.onCall(1).resolves("%birth");
            input.onCall(2).resolves(undefined);
            pick.onCall(1).resolves("string");
            await command.run();
            assert.strictEqual(evaluate.callCount, 2);
            assert.strictEqual(show.called, false);
            assert.strictEqual(showError.called, false);
        });

        test("does not ask again for a value the server still finds missing", async () => {
            evaluate.resolves(unbound(["birth", "id"]));
            await command.run();
            assert.strictEqual(evaluate.callCount, 2);
            assert.strictEqual(showError.calledOnce, true);
        });
    });

    suite("map", () => {
        const DUPONT = { label: "Dupont, Marie", type: "HumanName", path: "Patient.name[0]" };
        const DURAND = { label: "Durand", type: "HumanName", path: "Patient.name[1]" };
        const several = { candidates: { nom: { elements: [DUPONT, DURAND] } } };
        let info: sinon.SinonStub;

        setup(() => {
            cursor = "%nom";
            info = sinon.stub(window, "showInformationMessage");
            input.onCall(0).resolves("%nom.family");
        });

        test("gives the server the map and the group at the cursor", async () => {
            await command.run();
            assert.strictEqual(evaluate.firstCall.args[0].source, "/ws/map.fml");
            assert.strictEqual(evaluate.firstCall.args[0].group, "names");
        });

        test("shows the element the server used without asking", async () => {
            const variables = { nom: { type: "HumanName", path: "Patient.name[0]" } };
            evaluate.resolves(answer(variables));
            await command.run();
            assert.deepStrictEqual(shown().variables, variables);
            assert.strictEqual(pick.called, false);
        });

        test("lists the elements a variable can be, and evaluates again with the one picked", async () => {
            evaluate.onFirstCall().resolves(unbound(["nom"], several));
            pick.callsFake((choices) => Promise.resolve(choices[1]));
            await command.run();

            const [choices, options] = pick.firstCall.args;
            assert.strictEqual(choices.length, 3);
            assert.strictEqual(choices[0].label, "Dupont, Marie");
            assert.strictEqual(choices[0].description, "HumanName");
            assert.strictEqual(choices[0].detail, "Patient.name[0]");
            assert.match(options.title, /%nom/);
            assert.deepStrictEqual(evaluate.secondCall.args[0], {
                ...evaluate.firstCall.args[0],
                variables: { nom: { path: "Patient.name[1]" } },
            });
            assert.strictEqual(input.callCount, 1);
        });

        test("takes a value the map computes, which has no path", async () => {
            const elements = [
                { label: "a", type: "string", value: "a" },
                { label: "2", type: "integer", value: "2" },
            ];
            evaluate.onFirstCall().resolves(unbound(["v"], { candidates: { v: { elements } } }));
            pick.callsFake((choices) => Promise.resolve(choices[1]));
            await command.run();
            assert.deepStrictEqual(evaluate.secondCall.args[0].variables, { v: { type: "integer", value: "2" } });
        });

        test("lets the user type a value instead of picking an element", async () => {
            evaluate.onFirstCall().resolves(unbound(["nom"], several));
            pick.onFirstCall().callsFake((choices) => Promise.resolve(choices[2]));
            pick.onSecondCall().resolves("string");
            input.onCall(1).resolves("typed");
            await command.run();
            assert.deepStrictEqual(evaluate.secondCall.args[0].variables, { nom: { type: "string", value: "typed" } });
        });

        test("stops when no element is picked", async () => {
            evaluate.onFirstCall().resolves(unbound(["nom"], several));
            pick.resolves(undefined);
            await command.run();
            assert.strictEqual(evaluate.callCount, 1);
            assert.strictEqual(show.called, false);
        });

        for (const [reason, text] of [
            ["no-element", /no element in this data file/],
            ["not-in-group", /not a variable of this group/],
            ["a-newer-reason", /a-newer-reason/],
        ] as const) {
            test(`asks for a type and a value, and says why: ${reason}`, async () => {
                evaluate.onFirstCall().resolves(unbound(["id"], { candidates: { id: { elements: [], reason } } }));
                pick.resolves("string");
                input.onCall(1).resolves("1");
                await command.run();
                assert.strictEqual(pickGroup.called, false, "the map has no other group");
                assert.match(pick.firstCall.args[1].title, text);
                assert.strictEqual(pick.firstCall.args[0][0], "string");
                assert.deepStrictEqual(evaluate.secondCall.args[0].variables, { id: { type: "string", value: "1" } });
            });
        }

        test("shows the suggestion to type the map, and why the map was not used", async () => {
            evaluate.onFirstCall().resolves(unbound(["nom"], { suggestion: "Write its type in the map." }));
            await command.run();
            assert.deepStrictEqual(info.firstCall.args, ["Write its type in the map."]);

            evaluate.reset();
            evaluate.resolves(unbound(["nom"], { mapNotUsed: "The map does not parse." }));
            await command.run();
            assert.match(info.secondCall.args[0], /could not be used.*does not parse/);

            evaluate.resolves(answer({}, { mapNotUsed: "The map does not parse." }));
            await command.run();
            assert.strictEqual(shown().mapNotUsed, "The map does not parse.");
        });
    });

    suite("variables of another group, or that the map creates (#390)", () => {
        const none = (reasons: Record<string, string>) =>
            unbound(Object.keys(reasons), {
                candidates: Object.fromEntries(
                    Object.entries(reasons).map(([name, reason]) => [name, { elements: [], reason }]),
                ),
            });
        let info: sinon.SinonStub;

        setup(() => {
            fml = `${TWO_GROUPS}\ngroup third(source src, target tgt) {}`;
            cursor = "%nom";
            info = sinon.stub(window, "showInformationMessage");
            input.onFirstCall().resolves("%acte.id");
        });

        test("offers the other groups for a variable the group does not have, and evaluates in the one picked", async () => {
            evaluate.onFirstCall().resolves(none({ acte: "not-in-group" }));
            await command.run();

            const [, options] = pickGroup.firstCall.args;
            assert.deepStrictEqual(labels(pickGroup.firstCall).slice(0, 2), ["acts", "third"]);
            assert.match(labels(pickGroup.firstCall)[2], /Keep the group names/);
            assert.match(options.placeHolder, /%acte is not a variable of the group names/);
            assert.deepStrictEqual(evaluate.secondCall.args[0], { ...evaluate.firstCall.args[0], group: "acts" });
            assert.strictEqual(shown().group, "acts");
            assert.strictEqual(pick.called, false);
        });

        test("offers the groups again when the one picked does not fit either", async () => {
            evaluate.onFirstCall().resolves(none({ acte: "not-in-group" }));
            evaluate.onSecondCall().resolves(none({ acte: "not-in-group" }));
            pickGroup.onFirstCall().callsFake((choices) => Promise.resolve(choices[1]));
            pickGroup.onSecondCall().callsFake((choices) => Promise.resolve(choices[1]));
            await command.run();
            assert.deepStrictEqual(labels(pickGroup.secondCall).slice(0, 2), ["names", "acts"]);
            assert.deepStrictEqual(
                evaluate.args.map(([request]) => request.group),
                ["names", "third", "acts"],
            );
        });

        test("keeps the group and takes a typed value", async () => {
            evaluate.onFirstCall().resolves(none({ acte: "not-in-group" }));
            pickGroup.callsFake((choices) => Promise.resolve(choices[2]));
            pick.resolves("string");
            input.onSecondCall().resolves("typed");
            await command.run();
            assert.match(pick.firstCall.args[1].title, /not a variable of this group/);
            assert.strictEqual(evaluate.secondCall.args[0].group, "names");
            assert.deepStrictEqual(evaluate.secondCall.args[0].variables, { acte: { type: "string", value: "typed" } });
        });

        test("stops when no group is picked", async () => {
            evaluate.onFirstCall().resolves(none({ acte: "not-in-group" }));
            pickGroup.resolves(undefined);
            await command.run();
            assert.strictEqual(evaluate.callCount, 1);
            assert.strictEqual(show.called, false);
        });

        for (const expression of ["%identifiant", "'Patient/' + %identifiant"]) {
            test(`stops on a variable the map creates, and says so: ${expression}`, async () => {
                input.onFirstCall().resolves(expression);
                evaluate.onFirstCall().resolves(none({ identifiant: "produced-by-map" }));
                await command.run();
                assert.deepStrictEqual(info.args, [
                    ["The map creates %identifiant: the data file has no value for it."],
                ]);
                assert.strictEqual(evaluate.callCount, 1);
                assert.strictEqual(input.callCount, 1);
                assert.strictEqual(pick.called, false);
                assert.strictEqual(show.called, false);
                assert.strictEqual(showError.called, false);
            });
        }

        test("asks for no other value when the map creates one of the variables", async () => {
            evaluate.onFirstCall().resolves(none({ a: "produced-by-map", nom: "no-element", b: "produced-by-map" }));
            await command.run();
            assert.deepStrictEqual(info.args, [["The map creates %a, %b: the data file has no value for them."]]);
            assert.strictEqual(pick.called, false);
        });

        test("settles the group before the variables the map creates", async () => {
            evaluate.onFirstCall().resolves(none({ a: "produced-by-map", acte: "not-in-group" }));
            await command.run();
            assert.strictEqual(info.called, false);
            assert.strictEqual(evaluate.secondCall.args[0].group, "acts");

            evaluate.onThirdCall().resolves(none({ a: "produced-by-map", acte: "not-in-group" }));
            pickGroup.onSecondCall().callsFake((choices) => Promise.resolve(choices[2]));
            await command.run();
            assert.strictEqual(info.calledOnce, true);
            assert.strictEqual(evaluate.callCount, 3);
        });
    });

    suite("definition of the data file missing", () => {
        const MISSING = [{ url: "ehr", mode: "source" }];
        const FAILURE = {
            ok: false,
            message: "the server's text",
            problem: { type: "definition-missing", detail: "the server's text", missingDefinitions: MISSING },
        };

        test("offers to load the package, and only that, until the user accepts", async () => {
            evaluate.resolves(FAILURE);
            await command.run();
            assert.deepStrictEqual(offerToLoad.args, [[MISSING]]);
            assert.strictEqual(evaluate.callCount, 1);
            assert.strictEqual(showError.called, false);
            assert.strictEqual(show.called, false);
        });

        test("evaluates the same request again once the package is loaded, without asking again", async () => {
            offerToLoad.resolves(true);
            evaluate.onFirstCall().resolves(FAILURE);
            await command.run();
            assert.deepStrictEqual(evaluate.secondCall.args, evaluate.firstCall.args);
            assert.strictEqual(input.callCount, 1);
            assert.strictEqual(pickFile.callCount, 1);
            assert.deepStrictEqual(shown().items, ITEMS);
        });

        test("goes on to the variables once the package is loaded", async () => {
            offerToLoad.resolves(true);
            evaluate.onFirstCall().resolves(FAILURE);
            evaluate.onSecondCall().resolves(unbound(["x"]));
            pick.resolves("string");
            input.onSecondCall().resolves("typed");
            await command.run();
            assert.deepStrictEqual(evaluate.thirdCall.args[0].variables, { x: { type: "string", value: "typed" } });
            assert.deepStrictEqual(shown().items, ITEMS);
        });

        test("says that the package does not help, without offering it again", async () => {
            offerToLoad.resolves(true);
            evaluate.resolves(FAILURE);
            await command.run();
            assert.strictEqual(offerToLoad.callCount, 1);
            assert.strictEqual(evaluate.callCount, 2);
            assert.deepStrictEqual(showError.args, [
                ["The package was loaded, but it does not contain StructureDefinition ehr."],
            ]);
        });
    });

    test("shows an error and leaves the last result in place", async () => {
        await command.run();
        evaluate.resolves({ ok: false, message: "line 1, column 13: The name nofunc is not a known function name" });
        await command.run();
        assert.deepStrictEqual(showError.firstCall.args, [
            "FHIRPath evaluation failed: line 1, column 13: The name nofunc is not a known function name",
        ]);
        assert.deepStrictEqual(shown().items, ITEMS);
        assert.strictEqual(show.calledOnce, true);
    });
});

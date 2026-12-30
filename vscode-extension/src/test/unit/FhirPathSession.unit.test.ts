/**
 * Unit suite for `src/core/FhirPathSession.ts` (#376, #406): a fake view gives answers to the questions and writes down
 * what it is asked; no `vscode`.
 */
import * as assert from "assert";
import {
    FhirPathSession,
    type FhirPathView,
    type GroupChoice,
    type MapEditor,
    type ShownEvaluation,
} from "../../core/FhirPathSession";
import type {
    FhirPathAnswer,
    FhirPathRequest,
    MissingDefinition,
    Result,
    ServerProblem,
    VariableCandidate,
} from "../../core/ServerResults";

const FILE = "/ws/map.fml";
const DATA = "/ws/patient.json";

const FML = `map "x" = "x"
group names(source src, target tgt) { src.name as nom -> tgt.id = (%nom.family) "r"; }`;

const TWO_GROUPS = `${FML}
group acts(source src, target tgt) { src.act as acte -> tgt.id = (%acte.id) "a"; }`;

const THREE_GROUPS = `${TWO_GROUPS}
group third(source src, target tgt) {}`;

const ITEMS = [{ type: "date", path: "Patient.birthDate", value: "1965-09-21" }];

/** The request for `id` in the group `names`. */
const REQUEST: FhirPathRequest = { expression: "id", data: DATA, source: FILE, group: "names", variables: {} };

type Outcome = Result<FhirPathAnswer>;

const answer = (more: Partial<FhirPathAnswer> = {}): Outcome => ({
    ok: true,
    data: { items: ITEMS, variables: {}, ...more },
});

function unbound(names: string[], more: Partial<ServerProblem> = {}): Outcome {
    return {
        ok: false,
        message: "no value",
        problem: { type: "fhirpath", detail: "", unboundVariables: names, ...more },
    };
}

/** Variables without candidates, each with the reason why. */
const none = (reasons: Record<string, string>): Outcome =>
    unbound(Object.keys(reasons), {
        candidates: Object.fromEntries(
            Object.entries(reasons).map(([name, reason]) => [name, { elements: [], reason }]),
        ),
    });

/** What the user answers to each question, in order: undefined cancels it. */
interface Answers {
    dataFile: (string | undefined)[];
    group: (GroupChoice | undefined)[];
    expression: (string | undefined)[];
    otherGroup: (string | undefined)[];
    element: (VariableCandidate | "typed-value" | undefined)[];
    type: (string | undefined)[];
    value: (string | undefined)[];
}

suite("FhirPathSession", () => {
    let answers: Answers;
    let outcomes: Outcome[];
    // The questions asked and the messages shown, in order, with what each one says
    let happened: [string, unknown?][];
    let requests: FhirPathRequest[];
    let shown: ShownEvaluation[];
    let offered: MissingDefinition[][];
    let loads: boolean;
    let editor: MapEditor & { file: string };
    let fml: string;
    let cursor: string;
    let selection: string;
    let session: FhirPathSession;

    setup(() => {
        // The data file and the expression are asked each time: most tests do not care
        answers = { dataFile: [], group: [], expression: [], otherGroup: [], element: [], type: [], value: [] };
        outcomes = [];
        happened = [];
        requests = [];
        shown = [];
        offered = [];
        loads = false;
        fml = FML;
        cursor = "%nom";
        selection = "";
        editor = {
            file: FILE,
            text: () => fml,
            cursor: () => fml.indexOf(cursor),
            selectedText: () => selection,
        };
        const say = (event: string) => (detail?: unknown) => void happened.push([event, detail]);
        const ask = <T>(question: string, given: T[], detail?: unknown, usual?: T): Promise<T> => {
            happened.push([question, detail]);
            if (given.length > 0) {
                return Promise.resolve(given.shift() as T);
            }
            return usual === undefined ? assert.fail(`not expected: ${question}`) : Promise.resolve(usual);
        };
        const view: FhirPathView = {
            askDataFile: () => ask("data file?", answers.dataFile, undefined, DATA),
            askGroup: (choices) =>
                ask(
                    "group?",
                    answers.group,
                    choices.map((choice) => choice.group),
                ),
            askExpression: (question) => ask("expression?", answers.expression, question, "id"),
            askOtherGroup: (question) => ask("other group?", answers.otherGroup, question),
            askElement: (name, elements) => ask("element?", answers.element, { name, elements }),
            askType: (question) => ask("type?", answers.type, question),
            askValue: (question) => ask("value?", answers.value, question),
            whileEvaluating: (evaluation) => evaluation(),
            suggested: say("suggested"),
            mapNotUsed: say("map not used"),
            createdByMap: say("created by the map"),
            evaluated: async (evaluation) => {
                happened.push(["evaluated"]);
                shown.push(evaluation);
            },
            failed: say("failed"),
            stillMissing: say("still missing"),
        };
        const server = {
            evaluateFhirPath: async (request: FhirPathRequest) => {
                requests.push(request);
                return outcomes.shift() ?? answer();
            },
        };
        session = new FhirPathSession(
            server,
            async (missing) => {
                offered.push(missing);
                return loads;
            },
            view,
        );
    });

    const events = () => happened.map(([event]) => event);
    /** What each of these questions said, in order. */
    const said = (event: string) => happened.filter(([name]) => name === event).map(([, detail]) => detail);

    test("asks for the data file and the expression, and shows the evaluation in the group at the cursor", async () => {
        const variables = { nom: { type: "HumanName", path: "Patient.name[0]" } };
        outcomes = [answer({ variables })];
        await session.run(editor);

        assert.deepStrictEqual(events(), ["data file?", "expression?", "evaluated"]);
        assert.deepStrictEqual(requests, [REQUEST]);
        assert.deepStrictEqual(shown, [
            { expression: "id", data: DATA, group: "names", mapNotUsed: undefined, variables, items: ITEMS },
        ]);
    });

    test("says why the map was not used, with the result", async () => {
        outcomes = [answer({ mapNotUsed: "The map does not parse." })];
        await session.run(editor);
        assert.strictEqual(shown[0].mapNotUsed, "The map does not parse.");
    });

    test("tells the failure, and shows nothing", async () => {
        outcomes = [{ ok: false, message: "line 1, column 13: unknown function" }];
        await session.run(editor);
        assert.deepStrictEqual(said("failed"), ["line 1, column 13: unknown function"]);
        assert.deepStrictEqual(shown, []);
    });

    test("stops when no data file is chosen", async () => {
        answers.dataFile = [undefined];
        await session.run(editor);
        assert.deepStrictEqual(events(), ["data file?"]);
    });

    suite("expression", () => {
        const proposed = () => said("expression?").map((question) => (question as { proposed: string }).proposed);

        test("is asked with the data file and the group, and proposes the selection on one line", async () => {
            selection = " name\n        .where(use = 'official')";
            await session.run(editor);
            assert.deepStrictEqual(said("expression?"), [
                { data: DATA, group: "names", proposed: "name .where(use = 'official')" },
            ]);
        });

        test("proposes the last one when nothing is selected", async () => {
            answers.expression = ["birthDate"];
            await session.run(editor);
            await session.run(editor);
            assert.deepStrictEqual(proposed(), ["", "birthDate"]);
        });

        for (const given of [undefined, "  "]) {
            test(`stops when it is ${given === undefined ? "cancelled" : "blank"}, and does not keep it`, async () => {
                answers.expression = ["birthDate", given];
                await session.run(editor);
                await session.run(editor);
                await session.run(editor);
                assert.strictEqual(requests.length, 2);
                assert.deepStrictEqual(proposed(), ["", "birthDate", "birthDate"]);
            });
        }
    });

    suite("group (#390)", () => {
        setup(() => {
            fml = TWO_GROUPS;
            cursor = "map";
        });

        test("is the only one of the map, without asking, when the cursor is outside it", async () => {
            fml = FML;
            await session.run(editor);
            assert.strictEqual(requests[0].group, "names");
        });

        test("is asked when the cursor is outside them", async () => {
            answers.group = [{ group: "acts" }];
            await session.run(editor);
            assert.deepStrictEqual(said("group?"), [["names", "acts", undefined]]);
            assert.strictEqual(requests[0].source, FILE);
            assert.strictEqual(requests[0].group, "acts");
            assert.strictEqual(shown[0].group, "acts");
        });

        test("proposes the last choice for that file first", async () => {
            answers.group = [{ group: "acts" }, {}, { group: "names" }, { group: "names" }];
            await session.run(editor);
            await session.run(editor);
            await session.run(editor);
            editor.file = "/ws/other.fml";
            await session.run(editor);
            assert.deepStrictEqual(said("group?"), [
                ["names", "acts", undefined],
                ["acts", "names", undefined],
                [undefined, "names", "acts"],
                ["names", "acts", undefined],
            ]);
        });

        test("is the one at the cursor, even after another choice", async () => {
            answers.group = [{ group: "names" }];
            await session.run(editor);
            cursor = "%acte";
            await session.run(editor);
            assert.deepStrictEqual(
                requests.map((request) => request.group),
                ["names", "acts"],
            );
        });

        for (const [text, map, given] of [
            ["when the user picks none", TWO_GROUPS, [{}]],
            ["when the file has none", 'map "x" = "x"', []],
        ] as const) {
            test(`sends no map ${text}`, async () => {
                fml = map;
                answers.group = [...given];
                await session.run(editor);
                assert.deepStrictEqual(requests, [{ expression: "id", data: DATA, variables: {} }]);
                assert.deepStrictEqual(said("expression?"), [{ data: DATA, group: undefined, proposed: "" }]);
                assert.strictEqual(shown[0].group, null);
            });
        }

        test("stops when it is cancelled", async () => {
            answers.group = [undefined];
            await session.run(editor);
            assert.deepStrictEqual(events(), ["data file?", "group?"]);
        });
    });

    suite("typed values", () => {
        test("asks the type then the value of each variable, and evaluates again with them", async () => {
            outcomes = [unbound(["birth", "id"])];
            answers.type = ["date", "string"];
            answers.value = ["1965-09-21", ""];
            await session.run(editor);

            assert.deepStrictEqual(events().slice(2), ["type?", "value?", "type?", "value?", "evaluated"]);
            assert.deepStrictEqual(said("type?")[0], {
                name: "birth",
                reason: undefined,
                types: ["string", "integer", "decimal", "boolean", "date", "dateTime", "time", "code"],
            });
            assert.deepStrictEqual(said("value?")[0], { name: "birth", type: "date", proposed: "" });
            const variables = { birth: { type: "date", value: "1965-09-21" }, id: { type: "string", value: "" } };
            assert.deepStrictEqual(requests, [REQUEST, { ...REQUEST, variables }]);
        });

        test("proposes the last type first and the last value, unless the type changes", async () => {
            outcomes = [unbound(["birth"]), answer(), unbound(["birth"]), answer(), unbound(["birth"])];
            answers.type = ["date", "date", "integer"];
            answers.value = ["1965-09-21", "1970-01-01", "3"];
            await session.run(editor);
            await session.run(editor);
            await session.run(editor);

            const types = said("type?").map((question) => (question as { types: string[] }).types);
            assert.deepStrictEqual(
                types.map(([first, second]) => [first, second]),
                [
                    ["string", "integer"],
                    ["date", "string"],
                    ["date", "string"],
                ],
            );
            assert.strictEqual(types[1].length, types[0].length);
            assert.deepStrictEqual(said("value?"), [
                { name: "birth", type: "date", proposed: "" },
                { name: "birth", type: "date", proposed: "1965-09-21" },
                { name: "birth", type: "integer", proposed: "" },
            ]);
        });

        test("stops when a type or a value is cancelled", async () => {
            outcomes = [unbound(["birth", "id"]), unbound(["birth", "id"])];
            answers.type = [undefined, "string"];
            answers.value = [undefined];
            await session.run(editor);
            await session.run(editor);
            assert.strictEqual(requests.length, 2);
            assert.deepStrictEqual(events().slice(2), ["type?", "data file?", "expression?", "type?", "value?"]);
        });

        test("does not ask again for a value the server still finds missing", async () => {
            outcomes = [unbound(["birth"]), unbound(["birth"])];
            answers.type = ["string"];
            answers.value = ["x"];
            await session.run(editor);
            assert.strictEqual(requests.length, 2);
            assert.deepStrictEqual(said("failed"), ["no value"]);
        });

        test("gives the suggestion to change the map, or else why the map was not used, first", async () => {
            const [suggestion, mapNotUsed] = ["Write its type in the map.", "The map does not parse."];
            outcomes = [unbound(["nom"], { suggestion, mapNotUsed }), unbound(["nom"], { mapNotUsed })];
            answers.type = [undefined, undefined];
            await session.run(editor);
            await session.run(editor);
            assert.deepStrictEqual(happened[2], ["suggested", suggestion]);
            assert.deepStrictEqual(events().slice(2), [
                "suggested",
                "type?",
                "data file?",
                "expression?",
                "map not used",
                "type?",
            ]);
            assert.deepStrictEqual(said("map not used"), [mapNotUsed]);
        });

        // The last one is of a newer server
        for (const reason of ["no-element", "not-in-group", "a-newer-reason"]) {
            test(`asks for a value and gives the reason: ${reason}`, async () => {
                outcomes = [none({ id: reason })];
                answers.type = ["string"];
                answers.value = ["1"];
                await session.run(editor);
                assert.strictEqual((said("type?")[0] as { reason: string }).reason, reason);
                assert.deepStrictEqual(requests[1].variables, { id: { type: "string", value: "1" } });
            });
        }
    });

    suite("a variable with several candidates (#382)", () => {
        const DUPONT = { label: "Dupont, Marie", type: "HumanName", path: "Patient.name[0]" };
        const DURAND = { label: "Durand", type: "HumanName", path: "Patient.name[1]" };

        setup(() => {
            outcomes = [unbound(["nom"], { candidates: { nom: { elements: [DUPONT, DURAND] } } })];
        });

        test("is the element the user picks", async () => {
            answers.element = [DURAND];
            await session.run(editor);
            assert.deepStrictEqual(said("element?"), [{ name: "nom", elements: [DUPONT, DURAND] }]);
            assert.deepStrictEqual(requests[1], { ...REQUEST, variables: { nom: { path: "Patient.name[1]" } } });
        });

        test("is a value the map computes, which has no path", async () => {
            answers.element = [{ label: "2", type: "integer", value: "2" }];
            await session.run(editor);
            assert.deepStrictEqual(requests[1].variables, { nom: { type: "integer", value: "2" } });
        });

        test("is a value the user types instead", async () => {
            answers.element = ["typed-value"];
            answers.type = ["string"];
            answers.value = ["typed"];
            await session.run(editor);
            assert.deepStrictEqual(requests[1].variables, { nom: { type: "string", value: "typed" } });
        });

        test("stops the evaluation when the user cancels", async () => {
            answers.element = [undefined];
            await session.run(editor);
            assert.deepStrictEqual(events().slice(2), ["element?"]);
            assert.strictEqual(requests.length, 1);
        });
    });

    suite("a variable absent from the group (#390)", () => {
        const groupsAsked = () => requests.map((request) => request.group);

        setup(() => {
            fml = THREE_GROUPS;
            outcomes = [none({ acte: "not-in-group" })];
        });

        test("offers the other groups, and evaluates in the one picked", async () => {
            answers.otherGroup = ["acts"];
            await session.run(editor);
            assert.deepStrictEqual(said("other group?"), [
                { absent: ["acte"], group: "names", others: ["acts", "third"] },
            ]);
            assert.deepStrictEqual(requests, [REQUEST, { ...REQUEST, group: "acts" }]);
            assert.strictEqual(shown[0].group, "acts");
        });

        test("offers them again when the one picked does not fit either", async () => {
            outcomes.push(none({ acte: "not-in-group" }));
            answers.otherGroup = ["third", "acts"];
            await session.run(editor);
            assert.deepStrictEqual(said("other group?")[1], {
                absent: ["acte"],
                group: "third",
                others: ["names", "acts"],
            });
            assert.deepStrictEqual(groupsAsked(), ["names", "third", "acts"]);
        });

        test("proposes the group picked first, the next time the cursor is outside any group", async () => {
            answers.otherGroup = ["third"];
            await session.run(editor);
            cursor = "map";
            answers.group = [undefined];
            await session.run(editor);
            assert.deepStrictEqual(said("group?"), [["third", "names", "acts", undefined]]);
        });

        test("keeps the group and takes a typed value", async () => {
            answers.otherGroup = ["names"];
            answers.type = ["string"];
            answers.value = ["typed"];
            await session.run(editor);
            const variables = { acte: { type: "string", value: "typed" } };
            assert.deepStrictEqual(requests, [REQUEST, { ...REQUEST, variables }]);
        });

        test("stops when the user cancels", async () => {
            answers.otherGroup = [undefined];
            await session.run(editor);
            assert.deepStrictEqual(events().slice(2), ["other group?"]);
            assert.strictEqual(requests.length, 1);
        });
    });

    suite("a variable the map creates (#390)", () => {
        // Alone or in a larger expression: the session does not read it
        for (const expression of ["%identifiant", "'Patient/' + %identifiant"]) {
            test(`stops the evaluation: ${expression}`, async () => {
                answers.expression = [expression];
                outcomes = [none({ identifiant: "produced-by-map" })];
                await session.run(editor);
                assert.deepStrictEqual(happened.slice(2), [["created by the map", ["identifiant"]]]);
                assert.strictEqual(requests.length, 1);
            });
        }

        test("stops the evaluation and says so, without asking for any other value", async () => {
            outcomes = [none({ a: "produced-by-map", nom: "no-element", b: "produced-by-map" })];
            await session.run(editor);
            assert.deepStrictEqual(happened.slice(2), [["created by the map", ["a", "b"]]]);
            assert.strictEqual(requests.length, 1);
        });

        test("comes after the choice of the group, which may read it from the data file", async () => {
            fml = TWO_GROUPS;
            outcomes = [none({ a: "produced-by-map", acte: "not-in-group" })];
            answers.otherGroup = ["acts"];
            await session.run(editor);
            assert.deepStrictEqual(events().slice(2), ["other group?", "evaluated"]);

            outcomes = [none({ a: "produced-by-map", acte: "not-in-group" })];
            answers.otherGroup = ["names"];
            await session.run(editor);
            assert.deepStrictEqual(events().slice(-2), ["other group?", "created by the map"]);
        });
    });

    suite("definition of the data file missing (#377)", () => {
        const MISSING: MissingDefinition[] = [{ url: "ehr", mode: "source" }];
        const LACKING: Outcome = {
            ok: false,
            message: "the server's text",
            problem: { type: "definition-missing", detail: "the server's text", missingDefinitions: MISSING },
        };

        test("offers to load the package, and only that, until the user accepts", async () => {
            outcomes = [LACKING];
            await session.run(editor);
            assert.deepStrictEqual(offered, [MISSING]);
            assert.strictEqual(requests.length, 1);
            assert.deepStrictEqual(events(), ["data file?", "expression?"]);
        });

        test("evaluates the same request once the package is loaded, then goes on to the variables", async () => {
            loads = true;
            outcomes = [LACKING, unbound(["x"])];
            answers.type = ["string"];
            answers.value = ["typed"];
            await session.run(editor);
            const variables = { x: { type: "string", value: "typed" } };
            assert.deepStrictEqual(requests, [REQUEST, REQUEST, { ...REQUEST, variables }]);
            assert.deepStrictEqual(events(), ["data file?", "expression?", "type?", "value?", "evaluated"]);
        });

        test("says that the package does not help, without offering it again", async () => {
            loads = true;
            outcomes = [LACKING, LACKING];
            await session.run(editor);
            assert.strictEqual(offered.length, 1);
            assert.strictEqual(requests.length, 2);
            assert.deepStrictEqual(said("still missing"), [MISSING]);
        });
    });
});

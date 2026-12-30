/**
 * Unit suite for `src/core/ServerResults.ts` (#398): what the server's results and problems say, no `vscode`.
 */
import * as assert from "assert";
import {
    mapParsed,
    missingDefinitionsOf,
    PROBLEM_TYPES,
    syntaxErrorOf,
    type ServerProblem,
} from "../../core/ServerResults";

const failed = (problem?: ServerProblem) => ({ ok: false as const, message: "failed", problem });

const MISSING = [{ url: "http://example.org/StructureDefinition/A", mode: "source" as const }];

suite("ServerResults", () => {
    test("the map parsed on success, and when only what follows the parse failed", () => {
        const parsed = PROBLEM_TYPES.filter((type) => mapParsed(failed({ type, detail: "failed" })));

        assert.deepStrictEqual(parsed, ["transformation", "definition-missing"]);
        assert.strictEqual(mapParsed({ ok: true, data: undefined }), true);
        assert.strictEqual(mapParsed(failed()), false);
    });

    test("a syntax error gives its message, and its position only when it is whole", () => {
        const problem: ServerProblem = { type: "fml-syntax", detail: "Found }" };

        assert.deepStrictEqual(syntaxErrorOf(failed({ ...problem, line: 3, column: 7 })), {
            message: "Found }",
            line: 3,
            column: 7,
        });
        assert.deepStrictEqual(syntaxErrorOf(failed({ ...problem, line: 3 })), { message: "Found }" });
    });

    test("the position of a FHIRPath error is not one in the map", () => {
        assert.strictEqual(
            syntaxErrorOf(failed({ type: "fhirpath", detail: "Found }", line: 1, column: 2 })),
            undefined,
        );
        assert.strictEqual(syntaxErrorOf(failed()), undefined);
    });

    test("only a definition-missing problem names missing definitions", () => {
        const problem = { detail: "failed", missingDefinitions: MISSING };

        assert.deepStrictEqual(missingDefinitionsOf(failed({ type: "definition-missing", ...problem })), MISSING);
        assert.strictEqual(missingDefinitionsOf(failed({ type: "transformation", ...problem })), undefined);
        assert.strictEqual(missingDefinitionsOf(failed()), undefined);
    });
});

/**
 * Unit suite for the token range of `src/FmlDiagnostics.ts` (spec in #284): the lexer reports the 1-based column
 * where the offending token ends, and the diagnostic must cover that token.
 */
import * as assert from "assert";
import { tokenRangeEndingAt } from "../../core/SourceLocator";

suite("tokenRangeEndingAt", () => {
    // Line 7 of the broken test map; the real lexer reports `Error @7, 18: Found "tgt" expecting ";"`
    const line = '  src.id as s tgt.id = s "id";';

    test("covers the token that ends at the reported column", () => {
        const { start, end } = tokenRangeEndingAt(line, 18);
        assert.deepStrictEqual({ start, end }, { start: 14, end: 17 });
        assert.strictEqual(line.slice(start, end), "tgt");
    });

    test("stops at punctuation the lexer treats as its own token", () => {
        // `tgt.id`: the lexer reads `tgt`, then `.`, then `id`
        assert.strictEqual(line.slice(...span(tokenRangeEndingAt(line, 21))), "id");
    });

    test("marks one character when no token ends there", () => {
        assert.deepStrictEqual(tokenRangeEndingAt(line, 15), { start: 13, end: 14 });
    });

    test("stays inside the line when the column runs past its end", () => {
        assert.deepStrictEqual(tokenRangeEndingAt("abc", 99), { start: 0, end: 3 });
        assert.deepStrictEqual(tokenRangeEndingAt("", 5), { start: 0, end: 0 });
    });

    function span(range: { start: number; end: number }): [number, number] {
        return [range.start, range.end];
    }
});

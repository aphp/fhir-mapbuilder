/**
 * Unit suite for `src/core/FmlHeader.ts` (#404): FML text in, structure of an input out. No `vscode`, no `fs`.
 */
import * as assert from "assert";
import { structureUrlOfInput } from "../../core/FmlHeader";

const USES = `
uses "http://acme/Src" alias Src as source
uses "http://acme/Tgt" alias Tgt as target
`;

/** The structure of the input `name`, with the cursor at the `|` of the text. */
function structure(fml: string, name: string): string | undefined {
    const cursor = fml.indexOf("|");
    assert.ok(cursor >= 0, "no cursor in the text");
    return structureUrlOfInput(fml.slice(0, cursor) + fml.slice(cursor + 1), cursor, name);
}

suite("FmlHeader", () => {
    test("finds the structure of a source and of a target", () => {
        const fml = `${USES}group g(source src : Src, target tgt : Tgt) { | }`;
        assert.strictEqual(structure(fml, "src"), "http://acme/Src");
        assert.strictEqual(structure(fml, "tgt"), "http://acme/Tgt");
        assert.strictEqual(structure(fml, "gt"), undefined);
    });

    test("finds every input of the group, not only the first source and the first target", () => {
        const fml = `${USES}group g(source a : Src, source b : Src, target c : Tgt, target d : Tgt) { | }`;
        assert.strictEqual(structure(fml, "b"), "http://acme/Src");
        assert.strictEqual(structure(fml, "d"), "http://acme/Tgt");
    });

    test("uses the group the cursor is in", () => {
        const first = "group first(source x : Src) {";
        const second = "group second(target x : Tgt, target y : Tgt) {";
        assert.strictEqual(structure(`${USES}${first} | }\n${second} }`, "x"), "http://acme/Src");
        assert.strictEqual(structure(`${USES}${first} | }\n${second} }`, "y"), undefined);
        assert.strictEqual(structure(`${USES}${first} }\n${second} | }`, "x"), "http://acme/Tgt");
    });

    test("uses the group under the cursor while the braces of another one do not match, as while typing", () => {
        const fml = `${USES}group first(source x : Src) { x -> { \ngroup second(target x : Tgt) { } | }`;
        assert.strictEqual(structure(fml, "x"), "http://acme/Tgt");
    });

    test("finds nothing before the first group", () => {
        assert.strictEqual(structure(`${USES}|\ngroup g(source src : Src) { }`, "src"), undefined);
    });

    test("reads a group on several lines, indented, comments aside", () => {
        const fml = `${USES.replace(/\n/g, "\r\n")}  /* here */ group g(\r\n  source src : Src, // the patient (raw), as read\r\n  /* out, */ target tgt\r\n    : Tgt\r\n) { | }`;
        assert.strictEqual(structure(fml, "src"), "http://acme/Src");
        assert.strictEqual(structure(fml, "tgt"), "http://acme/Tgt");
    });

    test("takes neither a comment nor a quoted text for a declaration", () => {
        const fml = `
// uses "http://acme/Commented" alias Src as source
/*
group old(target src : Tgt) {
*/
${USES}
group g(source src : Src) {
  src.a as a where "group fake(target src : Tgt) {" -> src.b = 'group fake(target src : Tgt) {'; |
}`;
        assert.strictEqual(structure(fml, "src"), "http://acme/Src");
    });

    test("does not take an element named group for a declaration", () => {
        const fml = `${USES}group g(source src : Src) { src.group where (code = 1) as a -> a.b = 1; | }`;
        assert.strictEqual(structure(fml, "src"), "http://acme/Src");
    });

    test("reads a declaration on several lines, or with other spaces", () => {
        const fml = `uses   "http://acme/Src"\n  alias Src\n  as source // comment\ngroup g(source src:Src) { | }`;
        assert.strictEqual(structure(fml, "src"), "http://acme/Src");
    });

    test("without an alias, the type is the last part of the URL", () => {
        const fml = `uses "http://acme/omop-person" as target\ngroup g(target tgt : omop-person) { | }`;
        assert.strictEqual(structure(fml, "tgt"), "http://acme/omop-person");
    });

    test("an input without a type, or of a type not declared for its mode, has no structure", () => {
        const fml = `${USES}group g(source src, target tgt : Src, source text : string) { | }`;
        assert.strictEqual(structure(fml, "src"), undefined);
        assert.strictEqual(structure(fml, "tgt"), undefined);
        assert.strictEqual(structure(fml, "text"), undefined);
    });

    test("reads what it can of a header being typed", () => {
        assert.strictEqual(structure("uses|", "src"), undefined);
        assert.strictEqual(structure(`uses "http://acme/Src" alias|`, "src"), undefined);
        assert.strictEqual(structure(`${USES}group g(source src : Src, target|`, "src"), "http://acme/Src");
        assert.strictEqual(
            structure(`uses "http://acme/A" alias\n${USES}group g(source src : Src) { | }`, "src"),
            "http://acme/Src",
        );
    });
});

/**
 * Unit suite for `src/FmlCompletionProvider.ts` (spec #143, ticket #147) — out-of-host, `vscode` stubbed by
 * `_setup.ts`. What the header of a map says of an input is tested in `FmlHeader.unit.test.ts`.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import type { OutputChannel } from "vscode";
import { FmlCompletionProvider } from "../../FmlCompletionProvider";
import type { FhirDefinition } from "../../FhirDefinition";
import { setWorkspaceFolders } from "./vscode.mock";
import { makeLogger, standardTeardown } from "./_helpers";

const FML = `
uses "http://acme/Patient" alias Pat as source
uses "http://acme/Bundle" alias Bun as target

group first(source src : Pat, target tgt : Bun) {
  src.
}

group second(source src : Bun, target tgt : Bun, target other : Bun) {
  other.
  unknown.
}
`;

suite("FmlCompletionProvider", () => {
    let logger: OutputChannel;
    let definitions: FhirDefinition;

    setup(() => {
        logger = makeLogger();
        definitions = {
            updateFhirEntities: sinon.stub().resolves(),
            fhirEntities: new Map([
                ["http://acme/Patient", { elements: [{ path: "name" }] }],
                ["http://acme/Bundle", { elements: [{ path: "entry" }] }],
            ]),
            canonicalURL: "http://acme",
        } as unknown as FhirDefinition;
    });

    teardown(standardTeardown);

    /** What is proposed with the cursor right after `typed`, in the text of an editor that was never saved. */
    async function complete(typed: string): Promise<unknown[]> {
        const offset = FML.indexOf(typed) + typed.length;
        const line = FML.slice(0, offset).split("\n").length - 1;
        const document = {
            fileName: "/ws/map.fml",
            getText: () => FML,
            offsetAt: () => offset,
            lineAt: () => ({ text: FML.split("\n")[line] }),
        };
        const character = offset - FML.lastIndexOf("\n", offset - 1) - 1;
        const provider = new FmlCompletionProvider(definitions, logger);
        const items = await provider.provideCompletionItems(document as never, { line, character } as never);
        return items.map((item) => item.label);
    }

    test("proposes the elements of the input before the dot", async () => {
        assert.deepStrictEqual(await complete("  src."), ["name"]);
    });

    test("uses the inputs of the group the cursor is in, all of them", async () => {
        assert.deepStrictEqual(await complete("  other."), ["entry"]);
    });

    test("proposes nothing after another name", async () => {
        assert.deepStrictEqual(await complete("  unknown."), []);
    });

    test("proposes nothing without a dot", async () => {
        assert.deepStrictEqual(await complete("  other"), []);
    });

    test("loads the definitions once a folder is open", () => {
        new FmlCompletionProvider(definitions, logger);
        assert.strictEqual((definitions.updateFhirEntities as sinon.SinonStub).called, false);
        setWorkspaceFolders(["/ws"]);
        new FmlCompletionProvider(definitions, logger);
        assert.strictEqual((definitions.updateFhirEntities as sinon.SinonStub).calledOnce, true);
    });

    test("resolveCompletionItem is not implemented", () => {
        const provider = new FmlCompletionProvider(definitions, logger);
        assert.throws(() => provider.resolveCompletionItem!({} as never, {} as never), /not implemented/i);
    });
});

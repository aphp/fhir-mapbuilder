/**
 * Unit suite for `src/FmlCompletionProvider.ts` (spec #143, ticket #147) — out-of-host, `vscode` stubbed by
 * `_setup.ts`. What the catalogue answers is tested in `DefinitionCatalogue.unit.test.ts`.
 */
import * as assert from "assert";
import * as sinon from "sinon";
import { FmlCompletionProvider } from "../../FmlCompletionProvider";
import type { InputElements } from "../../core/DefinitionCatalogue";
import { standardTeardown } from "./_helpers";

suite("FmlCompletionProvider", () => {
    let elementsAt: sinon.SinonStub;

    setup(() => {
        elementsAt = sinon.stub();
    });

    teardown(standardTeardown);

    async function complete(answer: InputElements): Promise<unknown[]> {
        elementsAt.returns(answer);
        const position = { line: 2, character: 6 };
        const offsetAt = sinon.stub().withArgs(position).returns(42);
        const document = { getText: () => "text of the editor", offsetAt };
        const provider = new FmlCompletionProvider({ elementsAt });
        const items = await provider.provideCompletionItems(document as never, position as never);
        return items.map((item) => item.label);
    }

    test("proposes the elements at the cursor, in the text of the editor", async () => {
        assert.deepStrictEqual(await complete({ elements: ["name", "gender"], buildNeeded: false }), [
            "name",
            "gender",
        ]);
        sinon.assert.calledOnceWithExactly(elementsAt, "text of the editor", 42);
    });

    test("proposes nothing when there is no element", async () => {
        assert.deepStrictEqual(await complete({ elements: [], buildNeeded: false }), []);
    });

    test("asks for a build of the IG when the definition needs one", async () => {
        assert.deepStrictEqual(await complete({ elements: [], buildNeeded: true }), [
            "You need to build IG to access autocomplete",
        ]);
    });

    test("resolveCompletionItem is not implemented", () => {
        const provider = new FmlCompletionProvider({ elementsAt });
        assert.throws(() => provider.resolveCompletionItem!({} as never, {} as never), /not implemented/i);
    });
});

import {
    CancellationToken,
    CompletionItem,
    CompletionItemProvider,
    Position,
    ProviderResult,
    TextDocument,
} from "vscode";
import type { DefinitionCatalogue } from "./core/DefinitionCatalogue";

/** Proposes the elements of the group's input that the user has just typed a dot after. */
export class FmlCompletionProvider implements CompletionItemProvider {
    constructor(private readonly catalogue: Pick<DefinitionCatalogue, "elementsAt">) {}

    // The map is read in the editor's text, saved or not: the position of the cursor is one in that text
    public async provideCompletionItems(document: TextDocument, position: Position): Promise<CompletionItem[]> {
        const { elements, buildNeeded } = this.catalogue.elementsAt(document.getText(), document.offsetAt(position));
        const labels = buildNeeded ? ["You need to build IG to access autocomplete"] : elements;
        return labels.map((label) => new CompletionItem(label));
    }

    resolveCompletionItem?(_item: CompletionItem, _token: CancellationToken): ProviderResult<CompletionItem> {
        throw new Error("Method not implemented.");
    }
}

import {
    CompletionItemProvider,
    TextDocument,
    Position,
    ProviderResult,
    CompletionItem,
    workspace,
    CancellationToken,
    OutputChannel,
} from "vscode";
import { structureUrlOfInput } from "./core/FmlHeader";
import { FhirDefinition } from "./FhirDefinition";
import { getAllParamsFromUrl } from "./utils";

/** Proposes the elements of the group's input that the user has just typed a dot after. */
export class FmlCompletionProvider implements CompletionItemProvider {
    constructor(
        private readonly definitionProvider: FhirDefinition,
        private readonly logger: OutputChannel,
    ) {
        if (workspace.workspaceFolders) {
            void this.definitionProvider.updateFhirEntities();
        }
    }

    // The header is read in the editor's text, saved or not: the position of the cursor is one in that text
    public async provideCompletionItems(document: TextDocument, position: Position): Promise<CompletionItem[]> {
        const linePrefix = document.lineAt(position).text.substring(0, position.character);
        const name = /(\w+)\.$/.exec(linePrefix)?.[1];
        const url = name && structureUrlOfInput(document.getText(), document.offsetAt(position), name);
        return url ? getAllParamsFromUrl(this.logger, url, this.definitionProvider) : [];
    }

    resolveCompletionItem?(_item: CompletionItem, _token: CancellationToken): ProviderResult<CompletionItem> {
        throw new Error("Method not implemented.");
    }
}

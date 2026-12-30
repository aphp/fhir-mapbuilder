import {
    CompletionItemProvider,
    TextDocument,
    Position,
    ProviderResult,
    CompletionItem,
    workspace,
    FileSystemWatcher,
    CancellationToken,
    Uri,
    OutputChannel,
} from "vscode";
import fs from "fs";
import crypto from "crypto";
import path from "path";
import { UserDefinition } from "./Models";
import {
    collectFilesWithExtension,
    retrieveLines,
    retrieveSourceAndTargetFromGroup,
    retrieveNameAndAlias,
    retrieveUrlAliasAs,
    retrieveType,
    getAllParamsFromUrl,
} from "./utils";
import { FhirDefinition } from "./FhirDefinition";

export class FmlCompletionProvider implements CompletionItemProvider {
    fhirVersion: string = "";
    fmlWatcher!: FileSystemWatcher;
    packageWatcher!: FileSystemWatcher;
    latestHashes: Map<string, string> = new Map();
    userDefinitions: Map<string, UserDefinition[]> = new Map();
    logger: OutputChannel;

    constructor(
        private definitionProvider: FhirDefinition,
        private outputChannel: OutputChannel,
    ) {
        this.logger = outputChannel;
        this.logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start FmlCompletionProvider`);
        if (workspace && workspace.workspaceFolders) {
            this.scanAll();
            this.logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Create file watcher for .fml`);
            this.fmlWatcher = workspace.createFileSystemWatcher("**/*");
            this.fmlWatcher.onDidCreate(this.updateFmlDefintion, this);
            this.fmlWatcher.onDidChange(this.updateFmlDefintion, this);
            this.fmlWatcher.onDidDelete(this.handleDeletedFile, this);
        }
        this.logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End FmlCompletionProvider`);
    }

    public async scanAll(): Promise<void> {
        this.logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start scanAll`);
        await this.definitionProvider.updateFhirEntities();
        // clear all maps from previous informations
        this.userDefinitions.clear();
        this.latestHashes.clear();

        // get all our fml files
        const fmlFiles: string[] = [];
        workspace.workspaceFolders!.forEach((folder) => {
            const folderPath = folder.uri.fsPath;
            this.logger.appendLine(
                `${new Date().toLocaleString("fr-FR")} : Start collectFilesFromPath for ${folderPath}`,
            );
            collectFilesWithExtension(folderPath, fmlFiles, ".fml", this.logger);
            this.logger.appendLine(
                `${new Date().toLocaleString("fr-FR")} : End collectFilesFromPath for ${folderPath}`,
            );
        });

        fmlFiles.forEach((fmlFile) => this.indexFile(fmlFile));
        this.logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End scanAll`);
    }

    public async provideCompletionItems(document: TextDocument, position: Position): Promise<CompletionItem[]> {
        const linePrefix = document.lineAt(position).text.substring(0, position.character);
        const completed = /(\w+)\.$/.exec(linePrefix)?.[1];
        const definitions = this.userDefinitions.get(document.fileName) ?? [];

        // Only a typed input has a name here: nothing is completed after an untyped one
        const source = definitions.find((elem) => elem.as === "source" && elem.name);
        const target = definitions.find((elem) => elem.as === "target" && elem.name);
        const input = [source, target].find((elem) => elem && elem.name === completed);

        return input ? getAllParamsFromUrl(this.logger, input.url, this.definitionProvider) : [];
    }

    public updateFmlDefintion(filepath: string | Uri, file?: TextDocument) {
        this.logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start updateFmlDefintion`);
        if (file) {
            filepath = file.uri.fsPath;
        } else if (filepath instanceof Uri) {
            filepath = filepath.fsPath;
        }

        // get fml files from path
        const fmlFiles: string[] = [];
        this.logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start collectFilesFromPath for ${filepath}`);
        collectFilesWithExtension(filepath, fmlFiles, ".fml", this.logger);
        this.logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start collectFilesFromPath for ${filepath}`);

        fmlFiles.forEach((fmlFile) => this.indexFile(fmlFile, file));
        this.logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End updateFmlDefintion`);
    }

    /** Reads the header of a file, unless it has not changed. A file that cannot be read is logged, never thrown. */
    private indexFile(fmlFile: string, file?: TextDocument): void {
        try {
            const fileText = file ? file.getText() : fs.readFileSync(fmlFile).toString();
            const hash = crypto.createHash("sha256");
            hash.update(fileText);
            const newHash = hash.digest().toString();
            if (this.latestHashes.get(fmlFile) === newHash) {
                return;
            }

            // Set again at the end only: a file that fails is read again at its next change, whatever its content
            this.latestHashes.delete(fmlFile);
            const definitions: UserDefinition[] = [];
            this.userDefinitions.set(fmlFile, definitions);

            const allLines = fileText.split(/\r?\n/);
            retrieveLines(this.logger, allLines, "uses").forEach((line) => {
                const [url, alias, as] = retrieveUrlAliasAs(this.logger, line);
                const type = retrieveType(this.logger, url);
                definitions.push({ url, alias: alias === "" ? type : alias, as, type });
            });

            // Hope for only one group definition per file
            const groupStart = allLines.findIndex((line) => line.startsWith("group"));
            if (groupStart !== -1) {
                const groupText = allLines.slice(groupStart).join("\n");
                retrieveSourceAndTargetFromGroup(this.logger, groupText).forEach((input) => {
                    const [name, alias, element] = retrieveNameAndAlias(this.logger, input);
                    // An untyped input matches no definition: its alias is empty
                    const definition = definitions.find((obj) => obj.as === element && obj.alias === alias);
                    if (definition) {
                        definition.name = name;
                    }
                });
            }

            this.latestHashes.set(fmlFile, newHash);
        } catch (error) {
            this.logger.appendLine(
                `${new Date().toLocaleString("fr-FR")} : Error indexing ${fmlFile} for completion : ${error}`,
            );
        }
    }

    public handleDeletedFile(filepath: string | Uri): void {
        this.logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start handleDeletedFile`);
        if (filepath instanceof Uri) {
            filepath = filepath.fsPath;
        }

        Array.from(this.userDefinitions.keys()).forEach((knownFile) => {
            if (knownFile === filepath || knownFile.startsWith(`${filepath}${path.sep}`)) {
                // remove this file from the userDefinitions and latestHashes maps
                this.userDefinitions.delete(knownFile);
                this.latestHashes.delete(knownFile);
            }
        });
        this.logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End handleDeletedFile`);
    }

    resolveCompletionItem?(_item: CompletionItem, _token: CancellationToken): ProviderResult<CompletionItem> {
        throw new Error("Method not implemented.");
    }
}

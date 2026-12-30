import { Disposable, FileSystemWatcher, OutputChannel, workspace } from "vscode";
import type { DefinitionCatalogue } from "./core/DefinitionCatalogue";
import { logData } from "./utils";

/** Gives the catalogue the SUSHI configuration of the workspace: once a folder is open, then each time it changes. */
export class SushiConfigWatcher implements Disposable {
    private readonly watcher: FileSystemWatcher;

    constructor(
        private readonly catalogue: Pick<DefinitionCatalogue, "update">,
        private readonly logger: OutputChannel,
    ) {
        this.watcher = workspace.createFileSystemWatcher("**/sushi-config.{yaml,yml}");
        this.watcher.onDidChange(this.updateCatalogue, this);
        this.watcher.onDidCreate(this.updateCatalogue, this);
        this.watcher.onDidDelete(this.updateCatalogue, this);
        if (workspace.workspaceFolders) {
            void this.updateCatalogue();
        }
    }

    dispose(): void {
        this.watcher.dispose();
    }

    private async updateCatalogue(): Promise<void> {
        logData("Start loading the definitions for completion", this.logger);
        try {
            await this.catalogue.update(await this.readConfiguration());
        } catch (error) {
            logData(`Could not load the definitions for completion : ${error}`, this.logger);
        }
        logData("End loading the definitions for completion", this.logger);
    }

    private async readConfiguration(): Promise<string | undefined> {
        const [file] = await workspace.findFiles("sushi-config.{yaml,yml}");
        if (file === undefined) {
            return undefined;
        }
        try {
            return new TextDecoder().decode(await workspace.fs.readFile(file));
        } catch (error) {
            logData(`The SUSHI configuration could not be read: ${error}`, this.logger);
            return undefined;
        }
    }
}

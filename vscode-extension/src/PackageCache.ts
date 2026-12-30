import { FileType, OutputChannel, Uri, workspace } from "vscode";
import fs from "fs";
import os from "os";
import path from "path";
import YAML from "yaml";
import type { PackageStore } from "./core/DefinitionCatalogue";
import { downloadFHIRPackage, extractTGZ, logData } from "./utils";

const OFFICIAL_REGISTRIES = ["http://packages.fhir.org/", "http://packages2.fhir.org/"];

/** The packages of the user's FHIR cache; one that is absent is downloaded into it from the registries. */
export class PackageCache implements PackageStore {
    private readonly fhirFolder = path.join(os.homedir(), ".fhir");
    private readonly cachePath = path.join(this.fhirFolder, "packages");

    constructor(private readonly logger: OutputChannel) {}

    async versions(packageId: string): Promise<string[]> {
        // Absent until a FHIR tool has run on this machine
        if (!fs.existsSync(this.cachePath)) {
            return [];
        }
        const prefix = `${packageId}#`;
        const entries = await workspace.fs.readDirectory(Uri.file(this.cachePath));
        return entries
            .filter(([name, type]) => name.startsWith(prefix) && (type & FileType.Directory) !== 0)
            .map(([name]) => name.slice(prefix.length));
    }

    /** The validation server reads the same cache (ADR 0009), so the package only appears there once it is whole. */
    async fetch(packageId: string, version: string): Promise<boolean> {
        const cachedPath = this.pathOf(packageId, version);
        // Installed since its versions were read, or under a name in another case on Windows and macOS
        if (fs.existsSync(cachedPath)) {
            return true;
        }
        const registries = await this.registries();
        fs.mkdirSync(this.cachePath, { recursive: true });
        const staging = fs.mkdtempSync(path.join(this.fhirFolder, "download-"));
        try {
            const archivePath = path.join(staging, "package.tgz");
            if (!(await downloadFHIRPackage(this.logger, registries, packageId, version, archivePath))) {
                return false;
            }
            const extracted = path.join(staging, "extracted");
            await extractTGZ(this.logger, archivePath, extracted);
            try {
                fs.renameSync(extracted, cachedPath);
            } catch (error) {
                // Another load, or the validation server, may have installed it meanwhile
                if (!fs.existsSync(cachedPath)) {
                    throw error;
                }
            }
            return true;
        } finally {
            // On Windows, an antivirus may still hold a file just written
            fs.rmSync(staging, { recursive: true, force: true, maxRetries: 3 });
        }
    }

    async readDefinitions(packageId: string, version: string, visit: (content: string) => void): Promise<void> {
        const folder = path.join(this.pathOf(packageId, version), "package");
        const files = await workspace.fs.readDirectory(Uri.file(folder));
        await Promise.all(
            files
                .filter(
                    ([name, type]) =>
                        type === FileType.File && name.startsWith("StructureDefinition") && name.endsWith(".json"),
                )
                .map(async ([name]) => {
                    let content: Uint8Array;
                    try {
                        content = await workspace.fs.readFile(Uri.file(path.join(folder, name)));
                    } catch {
                        // Removed since the folder was read: the other files are still good
                        return;
                    }
                    visit(new TextDecoder().decode(content));
                }),
        );
    }

    private pathOf(packageId: string, version: string): string {
        return path.join(this.cachePath, `${packageId}#${version}`);
    }

    /** The two official ones, then those of the user's FHIR settings. */
    private async registries(): Promise<string[]> {
        const settingsPath = path.join(this.fhirFolder, "fhir-settings.json");
        if (!fs.existsSync(settingsPath)) {
            return OFFICIAL_REGISTRIES;
        }
        try {
            const content = await workspace.fs.readFile(Uri.file(settingsPath));
            const settings: { servers?: { url: string }[] } | null = YAML.parse(new TextDecoder().decode(content));
            return [...OFFICIAL_REGISTRIES, ...(settings?.servers ?? []).map((server) => server.url)];
        } catch (error) {
            logData(`Could not read the servers of ${settingsPath} : ${error}`, this.logger);
            return OFFICIAL_REGISTRIES;
        }
    }
}

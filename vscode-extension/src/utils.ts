import { CompletionItem, ConfigurationTarget, OutputChannel, ProgressLocation, window, workspace } from "vscode";
import fs from "fs";
import path from "path";
import os from "os";
import axios from "axios";
import * as tar from "tar";
import { FhirDefinition } from "./FhirDefinition";
import { ElementInfo } from "./Models";
import { UiConstants } from "./constants/UiConstants";

export function downloadFHIRPackage(
    logger: OutputChannel,
    registries: string[],
    packageName: string,
    version: string,
): boolean {
    logger.appendLine(
        `${new Date().toLocaleString("fr-FR")} : Start downloadFHIRPackage for ${packageName}#${version}`,
    );
    let download = false;

    registries.forEach((url) => {
        try {
            if (!download) {
                axios.get(`${url}/${packageName}/${version}`, { responseType: "arraybuffer" }).then(
                    (result) => {
                        if (result.status === 200) {
                            const filePath = path.join(os.homedir(), ".fhir", `${packageName}-${version}.tgz`);
                            fs.writeFileSync(filePath, result.data);
                            console.log(`Package downloaded successfully: ${filePath}`);
                            logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End downloadFHIRPackage`);
                            download = true;
                        }
                    },
                    () => {
                        logger.appendLine(
                            `${new Date().toLocaleString("fr-FR")} : Error downloading package ${packageName}#${version} from ${url}`,
                        );
                    },
                );
            }
        } catch (er) {
            logger.appendLine(
                `${new Date().toLocaleString("fr-FR")} : Error downloading package ${packageName}#${version} : ${er}`,
            );
            console.error(`Error downloading package ${packageName}#${version} : ${er}`);
        }
    });
    return download;
}

export async function extractTGZ(logger: OutputChannel, filePath: string, outputDir: string): Promise<void> {
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start extractTGZ for ${filePath}`);
    fs.mkdirSync(outputDir, { recursive: true });
    try {
        // tar 8 reads the file itself and detects the gzip compression.
        await tar.extract({ file: filePath, cwd: outputDir });
    } catch (error) {
        console.error("Error during extraction:", error);
        logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Error during extraction of ${filePath} : ${error}`);
        throw error;
    }
    console.log("Extraction complete");
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Extraction complete`);
    fs.unlinkSync(filePath);
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End extractTGZ for ${filePath}`);
}

export function collectFilesWithExtension(filepath: string, files: string[], extension: string): void {
    const stats = fs.statSync(filepath);

    if (stats.isDirectory()) {
        const entries = fs.readdirSync(filepath);
        for (const entry of entries) {
            const fullPath = path.join(filepath, entry);
            collectFilesWithExtension(fullPath, files, extension);
        }
    } else if (filepath.endsWith(extension)) {
        files.push(filepath);
    }
}

export function retrieveAllLines(logger: OutputChannel, fmlFile: string): string[] {
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start eretrieveAllLines`);

    try {
        // Lire tout le contenu du fichier de manière synchrone
        const fileContent: string = fs.readFileSync(fmlFile, "utf-8");

        // Diviser le contenu en lignes
        const lines: string[] = fileContent.split(/\r?\n/);
        logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End retrieveAllLines`);

        return lines;
    } catch (error) {
        console.error("Error reading file :", error);
        logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Error reading file ${error}`);
        return [];
    }
}

export function retrieveLines(logger: OutputChannel, lines: string[], startString: string): string[] {
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start retrieveLines`);
    const returnLines: string[] = [];
    lines.forEach((line) => {
        if (line.startsWith(startString)) {
            returnLines.push(line);
        }
    });
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End retrieveLines`);
    return returnLines;
}

export function retrieveSourceAndTargetFromGroupLine(logger: OutputChannel, groupLine: string): string[] {
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start retrieveSourceAndTargetFromGroupLine`);
    const regex = /\((.*?)\)/;
    const match = groupLine.match(regex);
    let parenthesisString = "";
    const returnLines: string[] = [];

    if (match && match[1]) {
        parenthesisString = match[1];
    }

    const splitParenthesisString = parenthesisString.split(",");

    splitParenthesisString.forEach((line) => {
        returnLines.push(line);
    });

    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End retrieveSourceAndTargetFromGroupLine`);
    return returnLines;
}

export function retrieveNameAndAlias(logger: OutputChannel, line: string): [string, string, string] {
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start retrieveNameAndAlias`);
    let splitSrcLine: string[];
    let element: string;
    if (line.startsWith("source")) {
        element = "source";
        splitSrcLine = line.replace("source ", "").split(":");
    } else {
        element = "target";
        splitSrcLine = line.replace("target ", "").split(":");
    }
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End retrieveNameAndAlias`);
    return [splitSrcLine[0].replace(/\s/g, ""), splitSrcLine[1].replace(/\s/g, ""), element];
}

export function retrieveUrlAliasAs(logger: OutputChannel, line: string): [string, string, string] {
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start retrieveUrlAliasAs`);

    let splitLine = [];
    let url = "";
    let alias = "";
    let as = "";

    splitLine = line.split(" ");

    splitLine.forEach((element, index) => {
        switch (element.toLowerCase()) {
            case "uses":
                url = splitLine[index + 1].slice(1, -1);
                break;
            case "alias":
                alias = splitLine[index + 1];
                break;
            case "as":
                as = splitLine[index + 1];
                break;
        }
    });
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End retrieveUrlAliasAs`);

    return [url, alias, as];
}

export function retrieveType(logger: OutputChannel, url: string): string {
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start retrieveType`);

    const splitUrl = url.split("/");
    const type = splitUrl[splitUrl.length - 1];
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End retrieveType`);

    return type;
}

export async function getAllParamsFromUrl(
    logger: OutputChannel,
    url: string,
    definitionProvider: FhirDefinition,
): Promise<CompletionItem[]> {
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Start getAllParamsFromUrl`);

    const completionItemList: CompletionItem[] = [];

    if (url === "") {
        logger.appendLine(`${new Date().toLocaleString("fr-FR")} : Error url empty`);
        return [];
    }

    if (definitionProvider.fhirEntities && definitionProvider.fhirEntities.has(url)) {
        definitionProvider.fhirEntities.forEach((value, key) => {
            if (key === url) {
                value.elements?.forEach((elem: ElementInfo) => {
                    completionItemList.push(new CompletionItem(elem.path));
                });
            }
        });
    } else if (url.includes(definitionProvider.canonicalURL) && !definitionProvider.fhirEntities.has(url)) {
        //registre local ou id#dev => déjà traité lors du chargement des définitions FHIR => reste qu'à afficher le message demandant de build la solution
        completionItemList.push(new CompletionItem("You need to build IG to access autocomplete"));
    }
    logger.appendLine(`${new Date().toLocaleString("fr-FR")} : End getAllParamsFromUrl`);

    return completionItemList;
}

export function testPath(pathToTest: string): boolean {
    try {
        fs.accessSync(path.resolve(pathToTest));
        return true;
    } catch {
        return false;
    }
}

export function logData(data: string, logger: OutputChannel): void {
    const timestamp = new Date().toLocaleString("fr-FR");
    logger.appendLine(`${timestamp} : ${data}`);
}

export async function executeWithProgress(message: string, task: () => Promise<void>) {
    await window.withProgress(
        {
            location: ProgressLocation.Notification,
            cancellable: false,
        },
        async (progress) => {
            progress.report({ message });
            await task();
        },
    );
}

export function isEmptyOrBlank(str: string): boolean {
    return !str || str.trim() === "";
}

/**
 * Asks for the data file and keeps it in the settings, for every command: undefined when the user cancels. Use the path
 * it returns, not the setting: the choice may not have been saved.
 */
export async function pickDataFile(): Promise<string | undefined> {
    const picked = await window.showOpenDialog({ canSelectMany: false, filters: { Json: ["json"] } });
    const file = picked?.[0]?.fsPath;
    if (file) {
        await saveDataFile(file);
    }
    return file;
}

// Where the setting is already defined: a workspace value, even an empty one, takes precedence over the user's (#391)
async function saveDataFile(file: string): Promise<void> {
    const config = workspace.getConfiguration(UiConstants.configName);
    const inWorkspace = config.inspect("dataFile")?.workspaceValue !== undefined;
    try {
        await config.update("dataFile", file, inWorkspace ? ConfigurationTarget.Workspace : ConfigurationTarget.Global);
    } catch (error) {
        // Not awaited: the command goes on with the file
        void window.showWarningMessage(`The data file could not be saved in the settings for the next time: ${error}`);
    }
}

export function getDataFile(): string {
    const config = workspace.getConfiguration(UiConstants.configName);
    return <string>config?.get("dataFile");
}

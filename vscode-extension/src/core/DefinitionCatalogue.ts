/**
 * What completion asks of the FHIR definitions (#405): which elements does this source or target have? It hides the
 * SUSHI configuration, the choice of versions, the packages and the element tree. Pure, no `vscode`.
 *
 * It serves completion only: the validation server resolves its own packages (ADR 0009).
 */
import { maxSatisfying } from "semver";
import { structureUrlOfInput } from "./FmlHeader";
import { DEFAULT_PROJECT, readSushiConfiguration, type PackageDependency } from "./SushiConfiguration";

/** Where the packages come from. */
export interface PackageStore {
    /** The versions of a package that can be read at once. */
    versions(packageId: string): Promise<string[]>;
    /** Gets a package that is not there yet: false when nobody has it. */
    fetch(packageId: string, version: string): Promise<boolean>;
    /** Gives the content of each StructureDefinition file of a package that is there. */
    readDefinitions(packageId: string, version: string, visit: (content: string) => void): Promise<void>;
}

/** Tells how a load of the definitions goes. */
export interface CatalogueReport {
    /** The project stays the last one known. */
    configurationUnreadable(error: unknown): void;
    /** The definitions of a package are not proposed, or not all of them. */
    packageFailed(packageKey: string, error: unknown): void;
}

export interface InputElements {
    /** The names of the elements, in the order of the definition. */
    elements: readonly string[];
    /**
     * The definition is unknown, and may be one of the project, which has to be built first. True of any unknown one
     * while the canonical URL of the project is not known.
     */
    buildNeeded: boolean;
}

const NO_ELEMENTS: InputElements = { elements: [], buildNeeded: false };

interface ElementNode {
    name: string;
    children: ElementNode[];
}

// The fields of a StructureDefinition that the catalogue reads
interface Definition {
    url?: string;
    snapshot: { element: { path?: string; max?: string | number }[] };
}

/** A package in the version chosen for it. */
interface LocatedPackage extends PackageDependency {
    /** Whether it can be read at once, or has to be fetched. */
    present: boolean;
}

/** The names of the elements of each definition, by canonical URL. */
type ElementsByUrl = Map<string, readonly string[]>;

export class DefinitionCatalogue {
    private project = DEFAULT_PROJECT;
    private definitions: ElementsByUrl = new Map();

    constructor(
        private readonly store: PackageStore,
        private readonly report: CatalogueReport,
    ) {}

    /** The elements of the group's input whose name, followed by a dot, ends at the offset. */
    elementsAt(fmlText: string, offset: number): InputElements {
        const name = /(\w+)\.$/.exec(fmlText.slice(0, offset))?.[1];
        const url = name && structureUrlOfInput(fmlText, offset, name);
        if (!url) {
            return NO_ELEMENTS;
        }
        const elements = this.definitions.get(url);
        return elements
            ? { elements, buildNeeded: false }
            : { elements: [], buildNeeded: url.includes(this.project.canonical) };
    }

    /**
     * Loads the definitions of the project's packages again. Without a configuration that can be read, the project stays
     * the last one known: the user may be in the middle of an edit.
     */
    async update(configuration: string | undefined): Promise<void> {
        if (configuration !== undefined) {
            try {
                this.project = readSushiConfiguration(configuration);
            } catch (error) {
                this.report.configurationUnreadable(error);
            }
        }
        const packages = await Promise.all(this.project.packages.map((dependency) => this.locate(dependency)));
        const definitions: ElementsByUrl = new Map();
        await Promise.all(packages.filter(({ present }) => present).map((found) => this.load(found, definitions)));
        this.definitions = definitions;

        // Not awaited: the absent ones join the others once fetched, a slow registry must not hold these back
        void Promise.all(packages.filter(({ present }) => !present).map((absent) => this.load(absent, definitions)));
    }

    private async locate({ packageId, version }: PackageDependency): Promise<LocatedPackage> {
        const versions = await this.store.versions(packageId);
        const resolved = /^\d+\.\d+\.x$/.test(version) ? (maxSatisfying(versions, version) ?? version) : version;
        return { packageId, version: resolved, present: versions.includes(resolved) };
    }

    // One package that fails does not take the others with it
    private async load({ packageId, version, present }: LocatedPackage, definitions: ElementsByUrl): Promise<void> {
        try {
            if (present || (await this.store.fetch(packageId, version))) {
                await this.store.readDefinitions(packageId, version, (content) => addDefinition(content, definitions));
            }
        } catch (error) {
            this.report.packageFailed(`${packageId}#${version}`, error);
        }
    }
}

function addDefinition(content: string, definitions: ElementsByUrl): void {
    try {
        const { url, snapshot } = JSON.parse(content) as Definition;
        const elements = elementTree(snapshot.element).map((element) => element.name);
        if (url) {
            definitions.set(url, elements);
        }
    } catch {
        // Not JSON, or no snapshot: the other definitions of the package are still good
    }
}

// Throws when an element has no parent in the tree
function elementTree(snapshotElements: Definition["snapshot"]["element"]): ElementNode[] {
    const roots: ElementNode[] = [];
    for (const { path, max } of snapshotElements) {
        const names = path?.split(".").slice(1) ?? [];
        const name = names.pop();
        if (name === undefined) {
            continue;
        }
        const siblings = names.reduce((nodes, parent) => nodes.find((node) => node.name === parent)!.children, roots);
        const allowed = typeof max === "number" ? max > 0 : typeof max === "string" && max !== "0";
        if (allowed && !siblings.some((node) => node.name === name)) {
            siblings.push({ name: name.replace(/\[x\]$/, ""), children: [] });
        }
    }
    return roots;
}

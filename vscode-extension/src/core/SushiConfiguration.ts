/** What completion reads of a `sushi-config.yaml` (#405). Pure, no `vscode`: the text comes from outside. */
import YAML from "yaml";

/** A package, as a project asks for it: the version may be a range such as `4.0.x`. */
export interface PackageDependency {
    packageId: string;
    version: string;
}

export interface SushiProject {
    /** The canonical URL its own definitions contain; empty when it is not known. */
    canonical: string;
    /** The packages its maps may take definitions from, with the package of the project itself. */
    packages: PackageDependency[];
}

/** What is assumed until a configuration has been read. */
export const DEFAULT_PROJECT: SushiProject = {
    canonical: "",
    packages: [{ packageId: "hl7.fhir.r4.core", version: "4.0.1" }],
};

type Version = string | number | null | undefined;

interface Configuration {
    id?: string;
    canonical?: string;
    fhirVersion?: string | string[];
    dependencies?: Record<string, Version | { version?: Version }>;
}

/** Throws when the text is not a configuration. */
export function readSushiConfiguration(text: string): SushiProject {
    const { id, canonical, fhirVersion, dependencies } = YAML.parse(text) as Configuration;
    return {
        canonical: canonical ?? "",
        packages: [
            ...dependenciesOf(dependencies ?? {}),
            // The project's own package, once the IG is built
            ...(id ? [{ packageId: id, version: "dev" }] : []),
            corePackage(fhirVersion),
        ],
    };
}

// More or less SUSHI's importConfiguration.parseDependencies. A dependency without a version names no package.
function dependenciesOf(dependencies: NonNullable<Configuration["dependencies"]>): PackageDependency[] {
    return Object.entries(dependencies).flatMap(([packageId, declared]) => {
        const version = typeof declared === "object" ? declared?.version : declared;
        return version ? [{ packageId, version: `${version}` }] : [];
    });
}

// Of several FHIR versions, the first one that is recognised
function corePackage(fhirVersion: Configuration["fhirVersion"]): PackageDependency {
    const version = [fhirVersion]
        .flat()
        .map((listed) => /^#?(\S*)/.exec(listed ?? "")?.[1] ?? "")
        .find((listed) => /current|4\.0\.1|4\.[1-9]\d*\.\d+|5\.\d+\.\d+/.test(listed));
    if (version === undefined) {
        return { packageId: "hl7.fhir.r4.core", version: "4.0.1" };
    }
    if (/^4\.[13]\./.test(version)) {
        return { packageId: "hl7.fhir.r4b.core", version };
    }
    return { packageId: version.startsWith("4.0.") ? "hl7.fhir.r4.core" : "hl7.fhir.r5.core", version };
}

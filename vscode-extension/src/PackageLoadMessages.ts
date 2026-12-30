import { OutputChannel, window } from "vscode";
import { logData } from "./utils";
import type { PackageLoad } from "./core/ServerResults";

/** What the user is told once the package is loaded: the IG, then the dependencies loaded with it (ADR 0009). */
export function loadedMessage(load: PackageLoad): string {
    const [ig, ...dependencies] = load.loaded;
    return dependencies.length === 0
        ? `Package ${ig} loaded.`
        : `Package ${ig} loaded, with ${dependencies.join(", ")}.`;
}

/** A warning when some dependencies could not be loaded: the load succeeded, but without them. */
function missingWarning(load: PackageLoad): string | undefined {
    if (load.missing.length === 0) {
        return undefined;
    }
    const ids = load.missing.map((dependency) => dependency.package).join(", ");
    return `Some dependencies of the package could not be loaded: ${ids}. Validation runs without them; see the MapBuilder output for details.`;
}

/** One line per dependency that could not be loaded, with the server's reason, for the output channel. */
function missingDetails(load: PackageLoad): string[] {
    return load.missing.map((dependency) => `Dependency not loaded, ${dependency.package}: ${dependency.reason}`);
}

/** Non-modal: the package is loaded and the user can go on; the reasons go to the output channel. */
export function reportMissingDependencies(load: PackageLoad, logger: OutputChannel): void {
    missingDetails(load).forEach((line) => logData(line, logger));
    const warning = missingWarning(load);
    if (warning) {
        void window.showWarningMessage(warning);
    }
}

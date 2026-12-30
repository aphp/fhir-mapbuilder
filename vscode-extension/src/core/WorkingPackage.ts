/**
 * The load of the working package (#399): the same for the watcher, the command and the button offered for a missing
 * definition. Pure, no `vscode`: what shows a load to the user is a narrow interface.
 */
import type { PackageLoad, Result } from "./ServerResults";

/** The validation server, as the load uses it. */
export interface PackageServer {
    resetAndLoadEngine(): Promise<Result<PackageLoad>>;
}

/** Shows a load to the user. */
export interface PackageLoadView {
    /** Runs the load, and shows that it is in progress. */
    whileLoading(load: () => Promise<void>): Promise<void>;
    /** The package is loaded, maybe without some of its dependencies (ADR 0009). */
    loaded(load: PackageLoad): void;
    failed(message: string): void;
}

/** Shows a load the user asked for. */
export interface RequestedLoadView extends PackageLoadView {
    /** Whether there is a package to load; the user is told when there is none. */
    checkPackage(): Promise<boolean>;
}

export class WorkingPackage {
    // The last load asked for, settled whether it succeeds or not: loads run one after the other
    private latest: Promise<unknown> = Promise.resolve();

    constructor(
        private readonly server: PackageServer,
        /** Parses every map of the workspace. */
        private readonly parseMaps: () => Promise<void>,
    ) {}

    /**
     * Loads the package, then parses the maps again: the server starts from a new engine, which has forgotten the maps
     * that others import. A load asked for meanwhile resets the engine too, so this one ends once the maps are parsed
     * after the last of them. Whether the package was loaded; the user is told either way.
     */
    async load(view: PackageLoadView): Promise<boolean> {
        const load = this.latest.then(() => this.loadNow(view));
        let awaited: Promise<unknown> = load.then(
            () => undefined,
            () => undefined,
        );
        this.latest = awaited;
        const loaded = await load;
        while (awaited !== this.latest) {
            awaited = this.latest;
            await awaited;
        }
        return loaded;
    }

    private async loadNow(view: PackageLoadView): Promise<boolean> {
        let loaded = false;
        await view.whileLoading(async () => {
            const result = await this.server.resetAndLoadEngine();
            if (!result.ok) {
                view.failed(result.message);
                return;
            }
            loaded = true;
            view.loaded(result.data);
            await this.parseMaps();
        });
        return loaded;
    }

    /** The same, when the user asks for it: there may be no package to load. */
    async loadOnRequest(view: RequestedLoadView): Promise<boolean> {
        return (await view.checkPackage()) && this.load(view);
    }

    /** Loads the package, then validates; a load that fails stops there. */
    async loadThenValidate(view: RequestedLoadView, validate: () => Promise<void>): Promise<void> {
        if (await this.loadOnRequest(view)) {
            await validate();
        }
    }
}

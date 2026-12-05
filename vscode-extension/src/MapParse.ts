import { Result, StructureMapJson } from "./ValidationServer";

/** Asks the validation server to parse an FML file. */
export type ParseFile = (file: string) => Promise<Result<StructureMapJson>>;

/** The FML files created or changed in the workspace, by path. */
export interface FmlFileEvents {
    onDidCreate(listener: (file: string) => void): void;
    onDidChange(listener: (file: string) => void): void;
}

/** What stops a subscription. */
export interface Disposable {
    dispose(): void;
}

export type ParsedListener = (file: string, result: Result<StructureMapJson>) => void;

/**
 * The map parse (#312, ADR 0010): parses each FML file once per change and publishes the result to every consumer.
 * `/parse` also registers the map in the engine, so nothing else calls it.
 */
export class MapParse {
    private readonly listeners: ParsedListener[] = [];
    // Per file, the number of the latest request: only its answer is published
    private readonly requests = new Map<string, number>();
    private readonly results = new Map<string, Result<StructureMapJson>>();

    constructor(
        private readonly parseFile: ParseFile,
        events: FmlFileEvents,
    ) {
        events.onDidCreate((file) => void this.parse(file));
        events.onDidChange((file) => void this.parse(file));
    }

    /** Called after each published parse of a file, success or failure, until disposed. */
    onParsed(listener: ParsedListener): Disposable {
        this.listeners.push(listener);
        return {
            dispose: () => {
                const index = this.listeners.indexOf(listener);
                if (index >= 0) {
                    this.listeners.splice(index, 1);
                }
            },
        };
    }

    /** The last published result for `file`, if it was parsed. */
    latest(file: string): Result<StructureMapJson> | undefined {
        return this.results.get(file);
    }

    /**
     * Parses `file` now, starting the validation server if needed. The answer is published only if no newer parse of the same file was asked for meanwhile: a
     * slow answer to an older save never overwrites a newer one. The caller gets its own answer either way.
     */
    async parse(file: string): Promise<Result<StructureMapJson>> {
        const request = (this.requests.get(file) ?? 0) + 1;
        this.requests.set(file, request);
        const result = await this.parseFile(file);
        if (this.requests.get(file) === request) {
            this.results.set(file, result);
            [...this.listeners].forEach((listener) => listener(file, result));
        }
        return result;
    }
}

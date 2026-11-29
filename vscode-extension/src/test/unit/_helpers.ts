/**
 * Shared fixtures for the out-of-host unit suites (spec #143).
 */
import * as sinon from "sinon";
import type { OutputChannel } from "vscode";
import { resetVscodeMock } from "./vscode.mock";

/** Standard `teardown` for a unit suite: restore sinon, reset the vscode mock. */
export function standardTeardown(): void {
    sinon.restore();
    resetVscodeMock();
}

/** A logger whose `appendLine` is a spy; everything else is absent. */
export function makeLogger(): OutputChannel {
    return { appendLine: sinon.spy() } as unknown as OutputChannel;
}

/** A logger that swallows output — use when the calls are not under assertion. */
export const noopChannel = { appendLine: () => {}, append: () => {} } as unknown as OutputChannel;

/** Cast an instance to a bag of callables for white-box testing of private members. */
export function priv<T>(instance: T): Record<string, (...args: unknown[]) => unknown> {
    return instance as unknown as Record<string, (...args: unknown[]) => unknown>;
}

/** What the validation server answers to /resetAndLoadEngine (ADR 0009): everything loaded. */
export const LOADED = { loaded: ["my.ig#0.1.0", "fr.core#2.1.0"], missing: [] };

/** What the validation server answers to /resetAndLoadEngine when a dependency could not be found. */
export const PARTLY_LOADED = {
    loaded: ["my.ig#0.1.0"],
    missing: [{ package: "aphp.edsh#dev", reason: "Not found in the package cache or on the package servers." }],
};

/** The warning the user gets for {@link PARTLY_LOADED}. */
export const MISSING_WARNING =
    "Some dependencies of the package could not be loaded: aphp.edsh#dev. Validation runs without them; see the MapBuilder output for details.";

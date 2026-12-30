import { OutputChannel, window } from "vscode";
import type { Result } from "./core/ServerResults";
import type { LaunchDifference, ServerStart } from "./ValidationServer";
import { executeWithProgress } from "./utils";

/** The validation server, as its restart uses it. */
export interface RestartableServer {
    otherConsumers(): Promise<number | undefined>;
    launchDifference(): Promise<LaunchDifference | undefined>;
    restart(): Promise<Result<ServerStart>>;
}

const RESTART = "Restart";
const SHOW_LOG = "Show log";

const DIFFERENCES: Record<LaunchDifference, string> = {
    version: "comes from another version of the extension",
    settings: "was started with other Java settings",
};

/** Restarts the validation server when the user asks for it, with the command or the button of an offer (ADR 0013). */
export class ServerRestart {
    private underWay = false;

    constructor(
        private readonly server: RestartableServer,
        private readonly logger: OutputChannel,
        /** Runs under the same progress as the restart. */
        private readonly afterRestart: () => Promise<unknown>,
    ) {}

    /** Offers the restart when the running server is not the one this window would launch. Never does it on its own. */
    async offer(): Promise<void> {
        const difference = await this.server.launchDifference();
        if (difference === undefined || this.underWay) {
            return;
        }
        const choice = await window.showWarningMessage(
            `FHIR MapBuilder: the running validation server ${DIFFERENCES[difference]}. Restart it to use yours.`,
            RESTART,
        );
        // The offer may have stayed open while the server was restarted
        if (choice === RESTART && (await this.server.launchDifference()) !== undefined) {
            await this.run();
        }
    }

    /** The user confirms when other windows use the server, or when it cannot say. */
    async run(): Promise<void> {
        if (this.underWay) {
            return;
        }
        this.underWay = true;
        try {
            if (await confirmed(await this.server.otherConsumers())) {
                await this.restart();
            }
        } finally {
            this.underWay = false;
        }
    }

    private async restart(): Promise<void> {
        let result!: Result<ServerStart>;
        await executeWithProgress("Restarting the validation server...", async () => {
            result = await this.server.restart();
            if (result.ok) {
                await this.afterRestart();
            }
        });
        if (!result.ok) {
            // Not awaited: the restart is over, and the command can be run again
            void this.showFailure(result.message);
        } else if (result.data.started) {
            void window.showInformationMessage("Validation server restarted");
        } else {
            void window.showWarningMessage(
                "FHIR MapBuilder: another window started the validation server first, with its own version and settings.",
            );
        }
    }

    private async showFailure(message: string): Promise<void> {
        const choice = await window.showErrorMessage(
            `FHIR MapBuilder: the validation server could not be restarted: ${message}`,
            SHOW_LOG,
        );
        if (choice === SHOW_LOG) {
            this.logger.show();
        }
    }
}

async function confirmed(others: number | undefined): Promise<boolean> {
    if (others === 0) {
        return true;
    }
    const choice = await window.showWarningMessage(
        `${usedBy(others)} A restart interrupts what they are doing with it, and the new server only has the package and the maps of this window.`,
        { modal: true },
        RESTART,
    );
    return choice === RESTART;
}

function usedBy(others: number | undefined): string {
    if (others === undefined) {
        return "Other VS Code windows may use the validation server: it cannot say how many.";
    }
    return others === 1
        ? "1 other VS Code window uses the validation server."
        : `${others} other VS Code windows use the validation server.`;
}

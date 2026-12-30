/** Unit suite for `src/SushiConfigWatcher.ts` (#405) — out-of-host, `vscode` stubbed by `_setup.ts`. */
import * as assert from "assert";
import * as sinon from "sinon";
import type { OutputChannel } from "vscode";
import { SushiConfigWatcher } from "../../SushiConfigWatcher";
import { setWorkspaceFolders, Uri, workspace } from "./vscode.mock";
import { makeLogger, standardTeardown } from "./_helpers";

suite("SushiConfigWatcher", () => {
    let logger: OutputChannel;
    let update: sinon.SinonStub;
    let dispose: sinon.SinonSpy;
    /** What VS Code calls when the file is changed, created or deleted. */
    let events: (() => Promise<void>)[];

    setup(() => {
        logger = makeLogger();
        update = sinon.stub().resolves();
        dispose = sinon.spy();
        events = [];
        const subscribe = (listener: (...args: unknown[]) => unknown, thisArg?: unknown) => {
            events.push(async () => {
                await listener.call(thisArg);
            });
            return { dispose: () => {} };
        };
        sinon.stub(workspace, "createFileSystemWatcher").returns({
            onDidChange: subscribe,
            onDidCreate: subscribe,
            onDidDelete: subscribe,
            dispose,
        });
        sinon.stub(workspace, "findFiles").resolves([Uri.file("/ws/sushi-config.yaml")]);
        workspace.fs.readFile = async () => new TextEncoder().encode("id: acme.ig");
    });

    teardown(standardTeardown);

    test("updates the catalogue at once only when a folder is open", async () => {
        new SushiConfigWatcher({ update }, logger);
        await new Promise(setImmediate);
        sinon.assert.notCalled(update);

        setWorkspaceFolders(["/ws"]);
        new SushiConfigWatcher({ update }, logger);
        await new Promise(setImmediate);
        sinon.assert.calledOnceWithExactly(update, "id: acme.ig");
    });

    test("updates it when the configuration is changed, created or deleted", async () => {
        new SushiConfigWatcher({ update }, logger);
        assert.strictEqual(events.length, 3);
        for (const happen of events) {
            await happen();
        }
        sinon.assert.calledThrice(update);
    });

    test("gives no configuration when there is none, or when it cannot be read", async () => {
        new SushiConfigWatcher({ update }, logger);
        workspace.fs.readFile = () => Promise.reject(new Error("EIO"));
        await events[0]();
        (workspace.findFiles as sinon.SinonStub).resolves([]);
        await events[0]();
        assert.deepStrictEqual(update.args, [[undefined], [undefined]]);
        sinon.assert.calledWithMatch(logger.appendLine as sinon.SinonSpy, /could not be read.*EIO/);
    });

    test("logs an update that fails", async () => {
        update.rejects(new Error("EACCES"));
        new SushiConfigWatcher({ update }, logger);
        await events[0]();
        sinon.assert.calledWithMatch(logger.appendLine as sinon.SinonSpy, /Could not load the definitions.*EACCES/);
    });

    test("disposes its file watcher", () => {
        new SushiConfigWatcher({ update }, logger).dispose();
        sinon.assert.calledOnce(dispose);
    });
});

import * as assert from "assert";
import * as vscode from "vscode";
import { UiConstants } from "../../constants/UiConstants";

// This host opens `fixtures/project` (see .vscode-test.mjs), whose only map is in a subfolder. No file is opened here.
suite("A folder that contains an FML file (#430)", () => {
    test("activates the extension, without opening the file", async function (this: Mocha.Context) {
        this.timeout(30_000);
        const extension = vscode.extensions.getExtension(UiConstants.extensionPublisher);
        assert.ok(extension);

        // VS Code searches the folder once its window is ready
        while (!extension.isActive) {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }

        assert.strictEqual(vscode.window.activeTextEditor, undefined);
    });
});

/**
 * Unit suite for `src/ServerAddress.ts` (#339): where the validation server answers, and what every call sends.
 */
import * as assert from "assert";
import { serverAddress } from "../../ServerAddress";

suite("ServerAddress", () => {
    test("gives the URL of a path on the loopback address the server binds", () => {
        const address = serverAddress(9555, "the-token");

        assert.strictEqual(address.url("/mcp"), "http://127.0.0.1:9555/mcp");
        assert.strictEqual(address.url("/health"), "http://127.0.0.1:9555/health");
    });

    test("gives the API token header", () => {
        assert.deepStrictEqual(serverAddress(9555, "the-token").headers, { "X-MapBuilder-Token": "the-token" });
    });
});

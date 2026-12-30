/**
 * Unit suite for `src/core/MapParse.ts` (#312): driven by a fake parse function and fake file events, no `vscode`.
 */
import * as assert from "assert";
import { FmlFileEvents, MapParse } from "../../core/MapParse";
import type { Result, StructureMapJson } from "../../core/ServerResults";

type Parsed = Result<StructureMapJson>;

function structureMap(url: string): StructureMapJson {
    return { resourceType: "StructureMap", url };
}

/** File events the test fires by hand. */
class FakeFileEvents implements FmlFileEvents {
    private readonly created: ((file: string) => void)[] = [];
    private readonly changed: ((file: string) => void)[] = [];

    onDidCreate(listener: (file: string) => void): void {
        this.created.push(listener);
    }
    onDidChange(listener: (file: string) => void): void {
        this.changed.push(listener);
    }
    create(file: string): void {
        this.created.forEach((listener) => listener(file));
    }
    change(file: string): void {
        this.changed.forEach((listener) => listener(file));
    }
}

/** A parse function whose answers the test releases one by one, in any order. */
class FakeParse {
    readonly requests: { file: string; answer: (result: Parsed) => void }[] = [];

    readonly fn = (file: string): Promise<Parsed> =>
        new Promise((resolve) => this.requests.push({ file, answer: resolve }));
}

// Lets the answers released so far reach the listeners
const settle = () => new Promise((resolve) => setImmediate(resolve));

suite("MapParse", () => {
    let events: FakeFileEvents;
    let parse: FakeParse;
    let mapParse: MapParse;
    let published: { file: string; result: Parsed }[];

    setup(() => {
        events = new FakeFileEvents();
        parse = new FakeParse();
        mapParse = new MapParse(parse.fn, events);
        published = [];
        mapParse.onParsed((file, result) => published.push({ file, result }));
    });

    test("parses a changed file once and gives every listener the same result", async () => {
        const second: Parsed[] = [];
        mapParse.onParsed((_file, result) => second.push(result));

        events.change("/ws/a.fml");
        const result: Parsed = { ok: true, data: structureMap("http://example.org/a") };
        parse.requests[0].answer(result);
        await settle();

        assert.deepStrictEqual(
            parse.requests.map((r) => r.file),
            ["/ws/a.fml"],
        );
        assert.deepStrictEqual(published, [{ file: "/ws/a.fml", result }]);
        assert.strictEqual(second[0], published[0].result);
    });

    test("parses a created file", async () => {
        events.create("/ws/new.fml");
        parse.requests[0].answer({ ok: false, message: "line 1, column 4: boom" });
        await settle();

        assert.deepStrictEqual(published, [
            { file: "/ws/new.fml", result: { ok: false, message: "line 1, column 4: boom" } },
        ]);
    });

    test("drops an older answer that arrives after a newer one", async () => {
        events.change("/ws/a.fml");
        events.change("/ws/a.fml");
        const newer: Parsed = { ok: true, data: structureMap("http://example.org/newer") };
        parse.requests[1].answer(newer);
        await settle();
        parse.requests[0].answer({ ok: false, message: "older" });
        await settle();

        assert.deepStrictEqual(published, [{ file: "/ws/a.fml", result: newer }]);
    });

    test("an answer for one file does not drop the answer for another", async () => {
        events.change("/ws/a.fml");
        events.change("/ws/b.fml");
        parse.requests[1].answer({ ok: true, data: structureMap("http://example.org/b") });
        parse.requests[0].answer({ ok: true, data: structureMap("http://example.org/a") });
        await settle();

        assert.deepStrictEqual(
            published.map((p) => p.file),
            ["/ws/b.fml", "/ws/a.fml"],
        );
    });

    suite("latest", () => {
        test("is undefined for a file not parsed yet", () => {
            assert.strictEqual(mapParse.latest("/ws/a.fml"), undefined);
        });

        test("is the last published result, a failure included", async () => {
            events.change("/ws/a.fml");
            parse.requests[0].answer({ ok: true, data: structureMap("http://example.org/a") });
            await settle();
            events.change("/ws/a.fml");
            parse.requests[1].answer({ ok: false, message: "line 2, column 1: boom" });
            await settle();

            assert.deepStrictEqual(mapParse.latest("/ws/a.fml"), { ok: false, message: "line 2, column 1: boom" });
        });

        test("keeps the newer result when an older answer arrives late", async () => {
            events.change("/ws/a.fml");
            events.change("/ws/a.fml");
            const newer: Parsed = { ok: true, data: structureMap("http://example.org/newer") };
            parse.requests[1].answer(newer);
            await settle();
            parse.requests[0].answer({ ok: false, message: "older" });
            await settle();

            assert.strictEqual(mapParse.latest("/ws/a.fml"), newer);
        });
    });

    suite("parse", () => {
        test("parses the file now, publishes the result and returns it", async () => {
            const pending = mapParse.parse("/ws/a.fml");
            const result: Parsed = { ok: true, data: structureMap("http://example.org/a") };
            parse.requests[0].answer(result);

            assert.strictEqual(await pending, result);
            assert.deepStrictEqual(published, [{ file: "/ws/a.fml", result }]);
            assert.strictEqual(mapParse.latest("/ws/a.fml"), result);
        });
    });

    test("a disposed listener hears no more parses", async () => {
        const heard: string[] = [];
        const subscription = mapParse.onParsed((file) => heard.push(file));
        subscription.dispose();

        events.change("/ws/a.fml");
        parse.requests[0].answer({ ok: true, data: structureMap("http://example.org/a") });
        await settle();

        assert.deepStrictEqual(heard, []);
        assert.strictEqual(published.length, 1);
    });
});

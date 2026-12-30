/**
 * `src/core/SourceLocator.ts` (#316) on every map of the reference corpus (#246): real FML, written by hand.
 */
import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { locate } from "../../core/SourceLocator";

// out/test/unit → repository root.
const CORPUS_MAPS = path.resolve(
    __dirname,
    "../../../..",
    "fhir-mapbuilder-validation/src/test/resources/reference-corpus/maps",
);

const maps = fs.readdirSync(CORPUS_MAPS).filter((file) => file.endsWith(".fml"));

// Rough, independent of the module: a `//` inside a string also cuts its line, which only hides names from the check.
function withoutComments(fml: string): string {
    return fml.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*/g, " ");
}

suite("locate on the reference corpus", function () {
    // Each named rule of the largest maps (about 1,300 lines) retokenizes the whole map: slow under coverage.
    this.timeout(10_000);
    let rulesChecked = 0;

    test("the corpus has maps", () => {
        assert.ok(maps.length > 0, `no map in ${CORPUS_MAPS}`);
    });

    suiteTeardown(() => {
        // Guards against a check that silently matches nothing.
        assert.ok(rulesChecked > 100, `only ${rulesChecked} named rules checked`);
    });

    for (const file of maps) {
        test(file, () => {
            const fml = fs.readFileSync(path.join(CORPUS_MAPS, file), "utf8");
            const groups = [...fml.matchAll(/^group\s+(\w+)\s*\(/gm)].map((match) => match[1]);
            assert.ok(groups.length > 0, "no group declaration at the start of a line");

            for (const group of groups) {
                const groupRange = locate(fml, { group });
                assert.ok(groupRange, `group ${group} not found`);
                const body = fml.slice(groupRange.start, groupRange.end);

                for (const [, written] of withoutComments(body).matchAll(/"([^"\\]+)"\s*;/g)) {
                    rulesChecked++;
                    // The scene gives the name the parser keeps: HAPI's fixName drops hyphens.
                    const rule = written.replace(/-/g, "");
                    const ruleRange = locate(fml, { group, rule });
                    assert.ok(ruleRange, `rule ${group}.${rule} not found`);
                    const text = fml.slice(ruleRange.start, ruleRange.end);
                    assert.ok(
                        text.replace(/\s*;$/, "").endsWith(`"${written}"`),
                        `${group}.${rule} resolved to: ${text}`,
                    );
                }
                assert.ok(locate(fml, { group, rule: "no rule has this name" }), `group ${group} lost its fallback`);
            }
        });
    }
});

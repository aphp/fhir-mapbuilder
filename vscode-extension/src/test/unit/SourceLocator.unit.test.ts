/**
 * Unit suite for `src/core/SourceLocator.ts` (#316): pure, no `vscode`.
 */
import * as assert from "assert";
import { groupAt, groupNames, locate, SourceReference } from "../../core/SourceLocator";

// The text a reference resolves to, or undefined when it does not resolve.
function locatedText(fml: string, reference: SourceReference): string | undefined {
    const range = locate(fml, reference);
    return range === undefined ? undefined : fml.slice(range.start, range.end);
}

const PATIENT_GROUP = `group Patient(source src : PatientIn, target tgt : PatientOut) {
  src.name as n -> tgt.name = n "copyName";
}`;

suite("locate", () => {
    test("finds a group from its declaration to the end of its body", () => {
        const fml = `map "http://example.org/StructureMap/x" = "x"\n\n${PATIENT_GROUP}\n`;

        assert.strictEqual(locatedText(fml, { group: "Patient" }), PATIENT_GROUP);
    });

    test("finds a rule by its explicit name, from its first token to its semicolon", () => {
        assert.strictEqual(
            locatedText(PATIENT_GROUP, { group: "Patient", rule: "copyName" }),
            `src.name as n -> tgt.name = n "copyName";`,
        );
    });

    test("falls back to the group for a rule whose name the parser generated", () => {
        // The parser names `src.name -> tgt.name;` "name": that name is never written between double quotes.
        const group = `group Patient(source src, target tgt) {
  src.name -> tgt.name;
}`;

        assert.strictEqual(locatedText(group, { group: "Patient", rule: "name" }), group);
    });

    test("finds a rule by the name the parser keeps: hyphens dropped, escapes resolved", () => {
        // HAPI's StructureMapUtilities stores fixName(readConstant(…)): `"bundle-id"` becomes `bundleid`.
        const hyphenated = `src -> tgt.id = uuid() "bundle-id";`;
        const escaped = `src -> tgt.note = 'x' "say \\"hi\\"\\t\\u00e9";`;
        const group = `group Bundle(source src, target tgt) {\n  ${hyphenated}\n  ${escaped}\n}`;

        assert.strictEqual(locatedText(group, { group: "Bundle", rule: "bundleid" }), hyphenated);
        assert.strictEqual(locatedText(group, { group: "Bundle", rule: 'say "hi"\té' }), escaped);
    });

    test("never gives a rule for a group reference, even one named undefined", () => {
        const group = `group Patient(source src, target tgt) {\n  src -> tgt.x = 'x' "undefined";\n}`;

        assert.strictEqual(locatedText(group, { group: "Patient" }), group);
    });

    test("finds a nested rule, and its enclosing rule up to the enclosing rule's own name", () => {
        const outer = `src -> tgt.entry as entry then {
    src.id as id -> entry.id = id "setId";
  } "newEntry";`;
        const group = `group Bundle(source src, target tgt) {\n  ${outer}\n}`;

        assert.strictEqual(
            locatedText(group, { group: "Bundle", rule: "setId" }),
            `src.id as id -> entry.id = id "setId";`,
        );
        assert.strictEqual(locatedText(group, { group: "Bundle", rule: "newEntry" }), outer);
    });

    test("resolves a rule name shared by two groups inside the group asked for", () => {
        const fml = `group First(source src, target tgt) {
  src.a as a -> tgt.a = a "copy";
}

group Second(source src, target tgt) {
  src.b as b -> tgt.b = b "copy";
}`;

        assert.strictEqual(locatedText(fml, { group: "Second", rule: "copy" }), `src.b as b -> tgt.b = b "copy";`);
    });

    test("ignores declarations and names inside comments", () => {
        const fml = `// group Patient(source src, target tgt) { src -> tgt "copyName"; }
/* group Patient(source src) {
  src.name as n -> tgt.name = n "copyName";
} */
group Patient(source src, target tgt) {
  // src.name as n -> tgt.name = n "copyName";
  /* src.name as n -> tgt.name = n "copyName"; } */
  src.name as n -> tgt.name = n "copyName";
}`;

        const range = locate(fml, { group: "Patient", rule: "copyName" });

        assert.strictEqual(range?.start, fml.lastIndexOf("src.name as n"));
        assert.strictEqual(locatedText(fml, { group: "Patient" }), fml.slice(fml.lastIndexOf("group Patient(")));
    });

    test("ignores declarations, names, braces and comment markers inside other strings", () => {
        const decoy = `src -> tgt.note = 'group Patient(x) { } "copyName"; // \\' }' "setNote";`;
        const rule = `src.name as n -> tgt.name = n "copyName";`;
        const group = `group Patient(source src, target tgt) {\n  ${decoy}\n  ${rule}\n}`;
        const fml = `map "http://example.org/StructureMap/group Patient(" = "x"\n\n${group}`;

        assert.strictEqual(locatedText(fml, { group: "Patient" }), group);
        assert.strictEqual(locatedText(fml, { group: "Patient", rule: "copyName" }), rule);
        assert.strictEqual(locatedText(fml, { group: "Patient", rule: "setNote" }), decoy);
    });

    test("gives undefined when the group is gone from the text edited since the parse", () => {
        const renamed = PATIENT_GROUP.replace("group Patient(", "group Person(");

        assert.strictEqual(locate(renamed, { group: "Patient" }), undefined);
        assert.strictEqual(locate(renamed, { group: "Patient", rule: "copyName" }), undefined);
        assert.strictEqual(locate("", { group: "Patient" }), undefined);
        assert.strictEqual(locate(`map "x" = "x"\ngroup`, { group: "Patient" }), undefined);
    });

    test("runs a group still being typed to the end of the text", () => {
        const unclosed = `group Patient(source src, target tgt) {\n  src.name as n -> tgt.name = n "copyName";\n  src -> tgt then {`;
        const bodyless = "group Patient(source src";
        const openString = `group Patient(source src, target tgt) {\n  src -> tgt.note = 'still } typing "copyName";`;
        const openComment = `group Patient(source src, target tgt) {\n  /* still } typing "copyName";`;

        assert.strictEqual(locatedText(unclosed, { group: "Patient", rule: "missing" }), unclosed);
        assert.strictEqual(
            locatedText(unclosed, { group: "Patient", rule: "copyName" }),
            `src.name as n -> tgt.name = n "copyName";`,
        );
        assert.strictEqual(locatedText(bodyless, { group: "Patient" }), bodyless);
        assert.strictEqual(locatedText(openString, { group: "Patient", rule: "copyName" }), openString);
        assert.strictEqual(locatedText(openComment, { group: "Patient", rule: "copyName" }), openComment);
    });

    test("stops a group still without a body before the next group", () => {
        const bodyless = "group Patient(source src, target tgt)";
        const fml = `${bodyless}\n\ngroup Person(source src, target tgt) {\n  src -> tgt.x = 'x' "copyName";\n}`;

        assert.strictEqual(locatedText(fml, { group: "Patient", rule: "copyName" }), bodyless);
    });
});

suite("groupAt", () => {
    const fml = `map "x" = "x"
// group Commented(source a) {}
group First(source src, target tgt) {
  src.name as n where (n.use = '}') -> tgt.id = 'group Quoted(' "r";
}

group Second(source src, target tgt) { src.id as i -> tgt.id = i "i"; }
`;
    const at = (text: string) => groupAt(fml, fml.indexOf(text));

    test("gives the group whose declaration or body holds the offset", () => {
        assert.strictEqual(at("group First"), "First");
        assert.strictEqual(at("tgt.id = 'group"), "First");
        assert.strictEqual(at("src.id"), "Second");
    });

    test("gives nothing outside the groups", () => {
        assert.strictEqual(at("map"), undefined);
        assert.strictEqual(at("Commented"), undefined);
        assert.strictEqual(groupAt(fml, fml.indexOf("\ngroup Second")), undefined);
        assert.strictEqual(groupAt("", 0), undefined);
    });

    test("lists the groups in the order of the text, each once", () => {
        assert.deepStrictEqual(groupNames(fml), ["First", "Second"]);
        assert.deepStrictEqual(groupNames(fml + "group First(source src) {}"), ["First", "Second"]);
        assert.deepStrictEqual(groupNames('map "x" = "x"'), []);
    });

    test("gives the group still being typed", () => {
        const unclosed = "group Open(source src) {\n  src.name as n where (n.";
        assert.strictEqual(groupAt(unclosed, unclosed.length), "Open");
    });
});

suite("an element named group", () => {
    const FML = "group g(source src : Measure) { src.group where (code = 1) as a -> a.b = 1; }";

    test("is not a declaration", () => {
        assert.deepStrictEqual(groupNames(FML), ["g"]);
        assert.strictEqual(locate(FML, { group: "where" }), undefined);
    });
});

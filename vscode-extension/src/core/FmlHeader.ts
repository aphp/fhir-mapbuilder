/**
 * What completion reads of an FML text (#404): the structures its header declares with `uses`, and the inputs of its
 * groups. A lexical scan, not an FML parser (ADR 0010): a header being typed gives what can be read of it.
 */
import { groupDeclarations, tokenize, type Token } from "./FmlTokens";

/** `uses "<url>" alias <type> as <mode>` */
interface Structure {
    url: string;
    type: string;
    mode: string;
}

/** `<mode> <name> : <type>`, whose type may be left out. */
interface Input {
    mode: string;
    name: string;
    type?: string;
}

/**
 * The canonical URL of the structure an input holds, in the group the offset is in. Undefined when the group has no such
 * input, or when the map does not declare its type.
 */
export function structureUrlOfInput(fmlText: string, offset: number, name: string): string | undefined {
    const tokens = tokenize(fmlText);
    const groups = groupDeclarations(tokens);
    // The last group declared before the offset, wherever it ends, unlike `groupAt` in the source locator: the user is
    // typing, so the braces may not match
    const group = groups.filter((i) => tokens[i].start <= offset).at(-1);
    if (group === undefined) {
        return undefined;
    }
    const input = inputsOf(tokens, group).find((candidate) => candidate.name === name);
    return structuresOf(tokens.slice(0, groups[0])).find(
        ({ type, mode }) => type === input?.type && mode === input?.mode,
    )?.url;
}

function structuresOf(header: Token[]): Structure[] {
    return header.flatMap((token, i) => {
        const quoted = header[i + 1]?.text;
        if (token.text !== "uses" || !/^["']/.test(quoted ?? "")) {
            return [];
        }
        const url = quoted.slice(1, -1);
        const next = header.findIndex((other, j) => j > i && other.text === "uses");
        const words = header.slice(i + 2, next < 0 ? undefined : next).map((word) => word.text);
        const as = words.indexOf("as");
        const alias = words[0] === "alias" ? words.slice(1, as < 0 ? undefined : as).join("") : "";
        return [{ url, type: alias || url.slice(url.lastIndexOf("/") + 1), mode: as < 0 ? "" : (words[as + 1] ?? "") }];
    });
}

// The group is declared at tokens[group]: `group <name>(`
function inputsOf(tokens: Token[], group: number): Input[] {
    const inputs: Input[] = [];
    let words: string[] = [];
    const add = () => {
        const [mode, name, colon, ...type] = words;
        if (name !== undefined) {
            inputs.push({ mode, name, type: colon === ":" ? type.join("") : undefined });
        }
        words = [];
    };
    for (const { text } of tokens.slice(group + 3)) {
        if (text === ")") {
            break;
        }
        if (text === ",") {
            add();
        } else {
            words.push(text);
        }
    }
    add();
    return inputs;
}

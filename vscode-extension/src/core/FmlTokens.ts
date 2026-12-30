/**
 * The tokens of an FML text, for the source locator (#316) and the header that completion reads (#404). A lexical scan,
 * not an FML parser (ADR 0010).
 */

/** Offsets in the FML text, `end` excluded. */
export interface Token {
    text: string;
    start: number;
    end: number;
}

// One alternative per kind of lexeme, tried at each position. Whitespace and comments (the first group) are skipped.
// Quoted text is one token, backslash escapes included: string constants ('…'), quoted names ("…") and FHIRPath
// delimited identifiers (`…`). An unclosed comment or quoted text runs to the end of the text, as while typing.
const LEXEME =
    /(\s+|\/\/.*|\/\*[\s\S]*?(?:\*\/|$))|'(?:\\[\s\S]|[^'\\])*'?|"(?:\\[\s\S]|[^"\\])*"?|`(?:\\[\s\S]|[^`\\])*`?|\w+|[\s\S]/y;

/** The tokens of the text, without its whitespace and its comments. */
export function tokenize(fml: string): Token[] {
    const tokens: Token[] = [];
    const lexeme = new RegExp(LEXEME);
    for (let match = lexeme.exec(fml); match; match = lexeme.exec(fml)) {
        if (match[1] === undefined) {
            tokens.push({ text: match[0], start: match.index, end: lexeme.lastIndex });
        }
    }
    return tokens;
}

/**
 * Whether tokens[i] opens a group declaration, `group <name>(`, of any name or of the one given. An element named group
 * does not: `src.group where (…)`.
 */
export function isGroupDeclaration(tokens: Token[], i: number, name?: string): boolean {
    return (
        tokens[i].text === "group" &&
        tokens[i - 1]?.text !== "." &&
        tokens[i + 1] !== undefined &&
        (name === undefined || tokens[i + 1].text === name) &&
        tokens[i + 2]?.text === "("
    );
}

/** The index, in the tokens, of each group declaration. */
export function groupDeclarations(tokens: Token[]): number[] {
    return tokens.flatMap((_, i) => (isGroupDeclaration(tokens, i) ? [i] : []));
}

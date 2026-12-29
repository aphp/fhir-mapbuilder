/**
 * The source locator (#316): finds, in the FML text, the group or rule a map diagram node stands for, and the group the
 * cursor is in (#382) among the groups of the text (#390). Pure, no `vscode`: the caller turns the offsets into a range of its document.
 *
 * The FML parser keeps no positions and names every rule written without one (`fixName`, `vvv`), so the StructureMap
 * cannot tell an explicit name from a generated one. A rule is therefore found only by its explicit name, written
 * between double quotes before its semicolon, and only inside its group: a generated name is never written that way,
 * and two groups may hold rules of the same name. The name compared is the one the parser keeps (escapes resolved,
 * hyphens dropped). This is a lexical scan, not an FML parser (ADR 0010): it only skips comments and quoted text and
 * counts braces and semicolons.
 */
import type { ServerProblem } from "./ValidationServer";

/** A map diagram node: a group, or a rule of a group, by the names the StructureMap gives them. */
export interface SourceReference {
    group: string;
    rule?: string;
}

/** Offsets in the FML text, `end` excluded. */
export interface SourceRange {
    start: number;
    end: number;
}

interface Token extends SourceRange {
    text: string;
}

// One alternative per kind of lexeme, tried at each position. Whitespace and comments (the first group) are skipped.
// Quoted text is one token, backslash escapes included: string constants ('…'), quoted names ("…") and FHIRPath
// delimited identifiers (`…`). An unclosed comment or quoted text runs to the end of the text, as while typing.
const LEXEME =
    /(\s+|\/\/.*|\/\*[\s\S]*?(?:\*\/|$))|'(?:\\[\s\S]|[^'\\])*'?|"(?:\\[\s\S]|[^"\\])*"?|`(?:\\[\s\S]|[^`\\])*`?|\w+|[\s\S]/y;

function tokenize(fml: string): Token[] {
    const tokens: Token[] = [];
    const lexeme = new RegExp(LEXEME);
    for (let match = lexeme.exec(fml); match; match = lexeme.exec(fml)) {
        if (match[1] === undefined) {
            tokens.push({ text: match[0], start: match.index, end: lexeme.lastIndex });
        }
    }
    return tokens;
}

// The name the parser keeps for a rule written `"…";`: HAPI's StructureMapUtilities stores
// fixName(readConstant(…)), the quoted text with its escapes resolved and its hyphens dropped.
function ruleName(quoted: string): string {
    const escapes: Record<string, string> = { t: "\t", n: "\n", r: "\r", f: "\f" };
    return quoted
        .slice(1, -1)
        .replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (_, escaped: string) =>
            escaped.length > 1 ? String.fromCharCode(parseInt(escaped.slice(1), 16)) : (escapes[escaped] ?? escaped),
        )
        .replace(/-/g, "");
}

// Whether tokens[i] opens a group declaration, `group <name>(`, of any name or of the one given.
function isGroupDeclaration(tokens: Token[], i: number, name?: string): boolean {
    return (
        tokens[i].text === "group" &&
        tokens[i + 1] !== undefined &&
        (name === undefined || tokens[i + 1].text === name) &&
        tokens[i + 2]?.text === "("
    );
}

/**
 * The range of the group, from its declaration `group <name>(` to the end of its body (to the end of the text while
 * the body is not closed, to the next group while it has none); or of the rule, from its first token to its
 * semicolon. A rule not found gives its group's range; a group not found (text changed since the parse) gives
 * undefined. Comments and quoted text are skipped.
 */
export function locate(fmlText: string, reference: SourceReference): SourceRange | undefined {
    const tokens = tokenize(fmlText);
    const declarationIndex = tokens.findIndex((_, i) => isGroupDeclaration(tokens, i, reference.group));
    if (declarationIndex < 0) {
        return undefined;
    }
    const groupStart = tokens[declarationIndex].start;
    let openBraceIndex = declarationIndex + 1;
    while (openBraceIndex < tokens.length && tokens[openBraceIndex].text !== "{") {
        if (isGroupDeclaration(tokens, openBraceIndex)) {
            return { start: groupStart, end: tokens[openBraceIndex - 1].end };
        }
        openBraceIndex++;
    }
    // The first token of the statement under way at each depth of the body, undefined between statements.
    const statementStarts: (Token | undefined)[] = [];
    for (let i = openBraceIndex; i < tokens.length; i++) {
        const token = tokens[i];
        if (token.text === "{") {
            statementStarts.push(undefined);
        } else if (token.text === "}") {
            statementStarts.pop();
            if (statementStarts.length === 0) {
                return { start: groupStart, end: token.end };
            }
        } else if (token.text === ";") {
            statementStarts[statementStarts.length - 1] = undefined;
        } else {
            const depth = statementStarts.length - 1;
            const start = (statementStarts[depth] ??= token);
            if (
                reference.rule !== undefined &&
                tokens[i + 1]?.text === ";" &&
                /^"[\s\S]*"$/.test(token.text) &&
                ruleName(token.text) === reference.rule
            ) {
                return { start: start.start, end: tokens[i + 1].end };
            }
        }
    }
    return { start: groupStart, end: fmlText.length };
}

/** The names of the groups the text declares, in its order, each once. */
export function groupNames(fmlText: string): string[] {
    const tokens = tokenize(fmlText);
    return [...new Set(tokens.flatMap((_, i) => (isGroupDeclaration(tokens, i) ? [tokens[i + 1].text] : [])))];
}

/** The name of the group the offset is in, from its declaration to the end of its body; undefined outside any group. */
export function groupAt(fmlText: string, offset: number): string | undefined {
    return groupNames(fmlText).find((group) => {
        const range = locate(fmlText, { group });
        return range !== undefined && range.start <= offset && offset <= range.end;
    });
}

const WORD_CHAR = /[A-Za-z0-9_]/;

/**
 * The 0-based, end-exclusive span of the token that ends at the lexer's 1-based `column`. The lexer marks where the
 * offending token ends, not where it starts, so the start is found by scanning back over word characters. When no
 * word ends there, the span is the single character before the column.
 */
export function tokenRangeEndingAt(lineText: string, column: number): { start: number; end: number } {
    const end = Math.min(Math.max(column - 1, 0), lineText.length);
    let start = end;
    while (start > 0 && WORD_CHAR.test(lineText[start - 1])) {
        start--;
    }
    if (start === end && end > 0) {
        start = end - 1;
    }
    return { start, end };
}

/**
 * The FML syntax error the validation server reports (ADR 0008): the parser's message and, when it gives both, its
 * 1-based line and column. Undefined for any other problem.
 */
export function syntaxErrorOf(
    problem: ServerProblem | undefined,
): { message: string; line?: number; column?: number } | undefined {
    if (problem?.type !== "fml-syntax") {
        return undefined;
    }
    if (problem.line === undefined || problem.column === undefined) {
        return { message: problem.detail };
    }
    return { message: problem.detail, line: problem.line, column: problem.column };
}

/** The offsets in `text` of the token a syntax error marks at its 1-based line and column; undefined off the text. */
export function tokenEndingAt(text: string, line: number, column: number): SourceRange | undefined {
    const lines = text.split("\n");
    if (line < 1 || line > lines.length) {
        return undefined;
    }
    const lineStart = lines.slice(0, line - 1).reduce((offset, previous) => offset + previous.length + 1, 0);
    const { start, end } = tokenRangeEndingAt(lines[line - 1].replace(/\r$/, ""), column);
    return { start: lineStart + start, end: lineStart + end };
}

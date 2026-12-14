/**
 * Syntax errors in a script: where they are and what is wrong.
 *
 * The JavaScript engine gives a syntax error no place in the script: the script is compiled
 * inside a wrapper function, so there is no stack to read a line from. Its message can even be
 * about that wrapper: a '(' the script never closes comes back as "Unexpected token '}'".
 * So the script is parsed again here with acorn, which does give a position, and the tokens
 * read before it say what is still open and what the line before ended with.
 */

import { Parser } from 'acorn'
import type { Options, Token } from 'acorn'

/** A syntax error in a script, with the line to look at */
export class ScriptSyntaxError extends Error
{
    /** The line to look at (from 1): where it goes wrong, which can be before `lineEnd` */
    line:number;
    /** The line where the parser gave up */
    lineEnd:number;
    /** The column where the parser gave up (from 0, on `lineEnd`) */
    column:number;

    constructor(message:string, line:number, lineEnd:number, column:number)
    {
        super(message);
        this.name = 'ScriptSyntaxError';
        this.line = line;
        this.lineEnd = lineEnd;
        this.column = column;
    }
}

/** What acorn throws */
interface ParseError
{
    message:string;
    pos:number;       // where the unexpected token starts
    raisedAt:number;  // how far the tokenizer had read
    loc:{ line:number, column:number };
}

/** What is wrong, and the lines it is about */
interface Finding
{
    text:string;
    line:number;
    lineEnd:number;
}

const ACORN_OPTIONS:Options = {
    ecmaVersion: 'latest',
    locations: true,
    sourceType: 'script',
    allowAwaitOutsideFunction: true, // scripts use top-level await
};

const OPENERS:Record<string, string> = { '(': ')', '[': ']', '{': '}', '${': '}' };
const CLOSERS:Record<string, string> = { ')': '(', ']': '[', '}': '{' };
const DOTS = ['.', '?.'];
/** A statement that starts with one of these was not meant as a property after a '.' */
const STATEMENT_KEYWORDS = ['return', 'const', 'let', 'var', 'if', 'for', 'while', 'do', 'switch', 'function', 'class', 'throw', 'try', 'break', 'continue'];
/** How many tokens before the error a '.' that ends a line is looked for */
const DOT_LOOKBACK = 12;

/** acorn's messages that need other words */
const MESSAGES:Record<string, string> = {
    'Unterminated string constant': 'a string is not closed: its closing quote is missing',
    'Unterminated template': 'a template string is not closed: its closing ` is missing',
    'Unterminated comment': 'a comment is not closed: its */ is missing',
    'Unterminated regular expression': "a '/' starts a regular expression that is not closed",
    'Assigning to rvalue': "this cannot be assigned to: check what is left of the '='",
};

/** Find the syntax error in a script, or null when it parses.
 *
 *  @param options acorn options that differ from a script's own (top-level await allowed)
 */
export function findSyntaxError(code:string, options:Partial<Options> = {}):ScriptSyntaxError|null
{
    const tokens:Array<Token> = []; // the tokens read before the error
    try
    {
        Parser.parse(code, { ...ACORN_OPTIONS, ...options, onToken: tokens });
        return null;
    }
    catch(e)
    {
        return isParseError(e) ? describe(code, e, tokens) : null;
    }
}

function isParseError(e:any):e is ParseError
{
    return typeof e?.pos === 'number' && typeof e?.loc?.line === 'number' && typeof e?.message === 'string';
}

function describe(code:string, e:ParseError, tokens:Array<Token>):ScriptSyntaxError
{
    const raw = e.message.replace(/\s*\(\d+:\d+\)$/, ''); // acorn ends its message with the position
    const found = (raw !== 'Unexpected token')
        ? { text: MESSAGES[raw] ?? raw.charAt(0).toLowerCase() + raw.slice(1), line: e.loc.line, lineEnd: e.loc.line }
        : (e.pos >= code.length)
            ? endOfScript(tokens)
            : unexpectedToken(code, e, tokens);

    return new ScriptSyntaxError(`Syntax error: ${found.text}`, found.line, found.lineEnd, e.loc.column);
}

const lineOf = (token:Token):number => token.loc!.start.line;
const endLineOf = (token:Token):number => token.loc!.end.line;
const last = <T>(list:Array<T>):T|undefined => list[list.length - 1];
const textOf = (code:string, token:Token):string => code.slice(token.start, token.end);

/** The brackets that are open after these tokens, the innermost last */
function openBrackets(tokens:Array<Token>):Array<Token>
{
    return tokens.reduce((open, token) =>
    {
        if (token.type.label in OPENERS) return [...open, token];
        if (token.type.label in CLOSERS) return open.slice(0, -1);
        return open;
    }, [] as Array<Token>);
}

/** The script stopped while something was unfinished */
function endOfScript(tokens:Array<Token>):Finding
{
    const lastToken = last(tokens);
    const lastLine = lastToken ? endLineOf(lastToken) : 1;
    const opener = last(openBrackets(tokens));

    if (opener)
    {
        return { text: `the script ends before the '${opener.type.label}' opened on line ${lineOf(opener)} is closed`, line: lineOf(opener), lineEnd: lastLine };
    }
    if (lastToken && DOTS.includes(lastToken.type.label))
    {
        return { text: `the script ends with a '.' on line ${lastLine}, and nothing follows it`, line: lastLine, lineEnd: lastLine };
    }
    return { text: 'the script ends in the middle of a statement', line: lastLine, lineEnd: lastLine };
}

/** A token that cannot be where it is: say which, and what led up to it when that is known */
function unexpectedToken(code:string, e:ParseError, tokens:Array<Token>):Finding
{
    const token = tokenAt(code, e.pos, e.raisedAt);
    const line = e.loc.line;
    const here = { line, lineEnd: line };
    const before = last(tokens);

    // A '.' at the end of an earlier line: what comes after it was read as its property
    const dot = lineEndingDot(code, tokens, line);
    if (dot && !dot.next)
    {
        return { text: `line ${dot.line} ends with a '.', but '${token}' on line ${line} cannot follow it`, line: dot.line, lineEnd: line };
    }
    if (dot)
    {
        return { text: `line ${dot.line} ends with a '.', which joins it to '${textOf(code, dot.next!)}' on line ${line} (unexpected '${token}' there)`, line: dot.line, lineEnd: line };
    }

    // A chain continued after the statement was ended
    if (DOTS.includes(token) && before?.type.label === ';' && endLineOf(before) < line)
    {
        return { text: `unexpected '${token}': the ';' on line ${endLineOf(before)} already ended the statement`, ...here };
    }

    // A bracket closed, or a statement ended, while another bracket is still open
    const opener = last(openBrackets(tokens));
    if (token in CLOSERS && !opener)
    {
        return { text: `unexpected '${token}': there is no '${CLOSERS[token]}' for it to close`, ...here };
    }
    const closesAnother = token in CLOSERS && OPENERS[opener!.type.label] !== token;
    const endsInside = token === ';' && opener && ['(', '['].includes(opener.type.label);
    if (opener && (closesAnother || endsInside))
    {
        return { text: `unexpected '${token}': the '${opener.type.label}' opened on line ${lineOf(opener)} is not closed yet`, ...here };
    }

    // A new line that starts a value inside a call or a list: it was not separated or closed
    const startsLine = !before || endLineOf(before) < line;
    if (startsLine && opener && ['(', '['].includes(opener.type.label) && /^[\w$'"`]/.test(token))
    {
        const closer = OPENERS[opener.type.label];
        return { text: `unexpected '${shorten(token)}' inside the '${opener.type.label}' opened on line ${lineOf(opener)}: a ',' or its '${closer}' is missing`, ...here };
    }

    const after = (before && endLineOf(before) === line) ? ` after '${shorten(textOf(code, before))}'` : '';
    return { text: `unexpected '${shorten(token)}'${after}`, ...here };
}

/** The last '.' that ends its line, when the token after it starts the line of the error:
 *  with `next` that token, or without when the unexpected token itself follows the '.'.
 *
 *  `a.b().` followed by `return { x }` on a later line reads as `a.b().return { x }`: valid up
 *  to 'return', so the parser only stops at the '{'. That the '.' is the cause is only said when
 *  the error follows it closely or the next line starts a statement: a chain written with its
 *  dots at the line ends can have another error further on.
 */
function lineEndingDot(code:string, tokens:Array<Token>, errorLine:number):{ line:number, next:Token|null }|null
{
    const from = Math.max(0, tokens.length - DOT_LOOKBACK);
    const at = tokens
        .map((token, i) => i)
        .filter(i => i >= from && DOTS.includes(tokens[i].type.label))
        .filter(i => (tokens[i + 1] ? lineOf(tokens[i + 1]) : errorLine) > endLineOf(tokens[i]))
        .pop();
    if (at === undefined) return null;

    const line = endLineOf(tokens[at]);
    const next = tokens[at + 1];
    if (!next) return { line, next: null };

    const close = (at === tokens.length - 2); // the error is right after the token that follows the '.'
    const startsStatement = STATEMENT_KEYWORDS.includes(textOf(code, next));
    return (lineOf(next) === errorLine && (close || startsStatement)) ? { line, next } : null;
}

/** The text of the token the parser stopped at */
function tokenAt(code:string, pos:number, raisedAt:number):string
{
    const read = code.slice(pos, raisedAt);
    if (read && !read.includes('\n') && read.length <= 40) return read;
    return code.slice(pos).match(/^(?:[A-Za-z_$][\w$]*|\d[\w.]*|\S)/)?.[0] ?? '';
}

function shorten(text:string, max:number = 24):string
{
    const line = text.split('\n')[0];
    return (line.length > max || line !== text) ? `${line.slice(0, max)}…` : line;
}

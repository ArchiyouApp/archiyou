import { describe, it, expect } from 'vitest'
import { findSyntaxError } from '../../../src/execution/syntaxError'

/** What a script with a syntax error gets back: the line to look at and what is wrong */
const found = (code:string, options = {}) =>
{
    const e = findSyntaxError(code, options);
    return e ? { line: e.line, lineEnd: e.lineEnd, message: e.message } : null;
}

describe('findSyntaxError', () =>
{
    it('gives nothing for a script that parses', () =>
    {
        expect(found(`a = box(10)\n  .move(5);\nb = await something()`)).toBeNull()
        // a chain written with its dots at the line ends is fine
        expect(found(`a = box(10).\n  move(5).\n  color('red')`)).toBeNull()
    })

    it("names the '.' that ends a line when the next statement is read as its property", () =>
    {
        const code = [
            `$pipeline('spec', function()`,                                // 1
            `{`,                                                           // 2
            `    iso = mainConstruction.iso();`,                           // 3
            ``,                                                            // 4
            `    const roofLayout = mainConstruction.elevation('top').`,   // 5 <- the '.'
            `  `,                                                          // 6
            `  return { iso, roofLayout }`,                                // 7 <- where the parser stops
            `}).show();`,                                                  // 8
        ].join('\n')

        expect(found(code)).toEqual({
            line: 5,
            lineEnd: 7,
            message: `Syntax error: line 5 ends with a '.', which joins it to 'return' on line 7 (unexpected '{' there)`,
        })
    })

    it("names that '.' when the next line starts a statement that reads on for a while", () =>
    {
        // a.if(x) is a call: the parser only stops at the '{'
        expect(found(`a = b.\nif (x) { c() }`)).toEqual({
            line: 1,
            lineEnd: 2,
            message: `Syntax error: line 1 ends with a '.', which joins it to 'if' on line 2 (unexpected '{' there)`,
        })
    })

    it("names that '.' when what follows cannot be a property", () =>
    {
        expect(found(`a = b.\n\n(c)`)).toEqual({
            line: 1,
            lineEnd: 3,
            message: `Syntax error: line 1 ends with a '.', but '(' on line 3 cannot follow it`,
        })
    })

    it("leaves a chain with its dots at the line ends alone when the error is further on", () =>
    {
        expect(found(`a = box(10).\n  move(5 6)`)).toEqual({
            line: 2,
            lineEnd: 2,
            message: `Syntax error: unexpected '6' after '5'`,
        })
    })

    it('says which bracket is open where the script ends', () =>
    {
        expect(found(`a = 1\nfunction f()\n{\n  if (a) { b() }\n\n`)).toEqual({
            line: 3,
            lineEnd: 4,
            message: `Syntax error: the script ends before the '{' opened on line 3 is closed`,
        })
        expect(found(`a = 1\nb = box(1,\n  2`)?.message).toBe(`Syntax error: the script ends before the '(' opened on line 2 is closed`)
        expect(found('a = 1\nb = `x ${a')?.message).toBe("Syntax error: the script ends before the '${' opened on line 2 is closed")
    })

    it('says so when the script ends in the middle of a statement', () =>
    {
        expect(found(`a = 1\nb = 2 +\n\n`)).toEqual({ line: 2, lineEnd: 2, message: `Syntax error: the script ends in the middle of a statement` })
        expect(found(`a = 1\nb = a.\n`)).toEqual({ line: 2, lineEnd: 2, message: `Syntax error: the script ends with a '.' on line 2, and nothing follows it` })
    })

    it('says which bracket is still open when another one closes', () =>
    {
        const code = [
            `a.b(c =>`,   // 1
            `{`,          // 2
            `  d()`,      // 3
            `);`,         // 4
        ].join('\n')
        expect(found(code)).toEqual({ line: 4, lineEnd: 4, message: `Syntax error: unexpected ')': the '{' opened on line 2 is not closed yet` })
        expect(found(`x = { a: 1, b: [1, 2 }`)?.message).toBe(`Syntax error: unexpected '}': the '[' opened on line 1 is not closed yet`)
        expect(found(`a = 1\nfoo(1, 2;\nc = 3`)).toEqual({ line: 2, lineEnd: 2, message: `Syntax error: unexpected ';': the '(' opened on line 2 is not closed yet` })
    })

    it('says so when a bracket closes that was never opened', () =>
    {
        expect(found(`a = 1\nf(1))`)).toEqual({ line: 2, lineEnd: 2, message: `Syntax error: unexpected ')': there is no '(' for it to close` })
        expect(found(`a = 1 }`)?.message).toBe(`Syntax error: unexpected '}': there is no '{' for it to close`)
    })

    it("says so when a chain goes on after a ';'", () =>
    {
        expect(found(`a = box(10)\n  .move(5);\n  .color('red')`)).toEqual({
            line: 3,
            lineEnd: 3,
            message: `Syntax error: unexpected '.': the ';' on line 2 already ended the statement`,
        })
    })

    it('says so when a line inside a call or a list is not separated from the one before', () =>
    {
        const code = [
            `w = make.wall(`,   // 1
            `  a,`,             // 2
            `  b`,              // 3
            `  c)`,             // 4
        ].join('\n')
        expect(found(code)).toEqual({ line: 4, lineEnd: 4, message: `Syntax error: unexpected 'c' inside the '(' opened on line 1: a ',' or its ')' is missing` })
        expect(found(`a = 1\nb = box(10,\n  20, 30\nc = 3`)).toEqual({ line: 4, lineEnd: 4, message: `Syntax error: unexpected 'c' inside the '(' opened on line 2: a ',' or its ')' is missing` })
        expect(found(`l = [1, 2\n'three']`)?.message).toBe(`Syntax error: unexpected ''three'' inside the '[' opened on line 1: a ',' or its ']' is missing`)
    })

    it('says what is unexpected and what it comes after', () =>
    {
        expect(found(`a = { b: 1 c: 2 }`)?.message).toBe(`Syntax error: unexpected 'c' after '1'`)
        expect(found(`a = 1\nf(a,, b)`)).toEqual({ line: 2, lineEnd: 2, message: `Syntax error: unexpected ',' after ','` })
    })

    it('puts the other messages in plain words, on their line', () =>
    {
        expect(found(`a = 1\nb = "abc\nc = 3`)).toEqual({ line: 2, lineEnd: 2, message: `Syntax error: a string is not closed: its closing quote is missing` })
        expect(found('a = 1\n\nb = `abc\nc = 3')).toEqual({ line: 3, lineEnd: 3, message: 'Syntax error: a template string is not closed: its closing ` is missing' })
        expect(found(`a = 1\n/* abc`)?.message).toBe(`Syntax error: a comment is not closed: its */ is missing`)
        expect(found(`let a = 1;\nlet a = 2`)).toEqual({ line: 2, lineEnd: 2, message: `Syntax error: identifier 'a' has already been declared` })
    })

    it('takes a return at the top level when told the script runs in a function', () =>
    {
        expect(found(`a = 1\nreturn a`)).toEqual({ line: 2, lineEnd: 2, message: `Syntax error: 'return' outside of function` })
        expect(found(`a = 1\nreturn a`, { allowReturnOutsideFunction: true })).toBeNull()
    })
})

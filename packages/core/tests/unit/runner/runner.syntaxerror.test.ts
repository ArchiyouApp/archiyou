import { describe, it, expect } from 'vitest'
import { Runner } from '../../../src/runner/Runner'

// A script with a syntax error never runs: there is no stack to read the line from, and the
// engine's own message can be about the wrapper the script is compiled in. These check that
// the error still comes back with the line to look at and a message that says what is wrong,
// the same whether the script runs whole (server, CLI) or per statement (editor).

const DANGLING_DOT = [
    `a = 1`,                                                       // 1
    `$pipeline('spec', function()`,                                // 2
    `{`,                                                           // 3
    `    const mainConstruction = collection(box(10, 10, 10))`,    // 4
    `    iso = mainConstruction.iso();`,                           // 5
    ``,                                                            // 6
    `    const roofLayout = mainConstruction.elevation('top').`,   // 7 <- the '.'
    `  `,                                                          // 8
    `  return { iso, roofLayout }`,                                // 9 <- where the parser stops
    `}).show();`,                                                  // 10
    `b = 2`,                                                       // 11
].join('\n')

const UNCLOSED = [
    `a = 1`,           // 1
    `b = box(10,`,     // 2 <- never closed
    `  20, 30`,        // 3
    ``,                // 4
].join('\n')

async function firstError(code:string, perStatement:boolean)
{
    const runner = await new Runner().load()
    const result = await runner.execute({ script: { code }, outputs: ['default/model/glb'], perStatement })
    expect(result.status).toBe('error')
    return result.errors![0]
}

describe.each([
    { mode: 'whole script', perStatement: false },
    { mode: 'per statement', perStatement: true },
])('Runner syntax errors ($mode)', ({ perStatement }) =>
{
    it("points at the line that ends with a '.' and says what it does", async () =>
    {
        const err = await firstError(DANGLING_DOT, perStatement)

        expect(err.lineStart).toBe(7)
        expect(err.lineEnd).toBe(9)
        expect(err.message).toContain(`- error: 'Syntax error: line 7 ends with a '.', which joins it to 'return' on line 9 (unexpected '{' there)'`)
        expect(err.message).toContain(`- line: 7`)
        // both lines marked in the context
        expect(err.message).toMatch(/>\s*7 \|     const roofLayout = mainConstruction\.elevation\('top'\)\./)
        expect(err.message).toMatch(/>\s*9 \|   return \{ iso, roofLayout \}/)
        expect(err.message).toMatch(/\n\s+8 \| /)
    })

    it('names the bracket the script never closes, not the wrapper it is compiled in', async () =>
    {
        const err = await firstError(UNCLOSED, perStatement)

        expect(err.lineStart).toBe(2)
        expect(err.message).toContain(`Syntax error: the script ends before the '(' opened on line 2 is closed`)
        expect(err.message).toMatch(/>\s*2 \| b = box\(10,/)
    })
})

describe('Runner syntax errors: only what failed to compile', () =>
{
    it('keeps the line of an error that a script throws while running', async () =>
    {
        // JSON.parse() throws a SyntaxError too, but the script itself is fine
        const err = await firstError(`a = 1\nb = JSON.parse('{ not json')`, false)

        expect(err.lineStart).toBe(2)
        expect(err.message).not.toContain('Syntax error:')
    })

    it('does not take a return at the top level of a whole script for the error', async () =>
    {
        // the script is compiled as the body of a function, where a return is allowed
        const err = await firstError(`a = box(10)\nreturn\nb = [1, 2`, false)

        expect(err.lineStart).toBe(3)
        expect(err.message).toContain(`Syntax error: the script ends before the '[' opened on line 3 is closed`)
    })
})

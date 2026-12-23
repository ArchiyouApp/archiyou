/**
 *  Every design (tests/designs) says what it is in the same document, 'spec', on both kernels:
 *  drawings, a table of its parts, and a title block with a description.
 */
import { describe, it, expect, beforeAll } from 'vitest'

import { Runner } from '../../src/runner/Runner'
import { designs, linkWorkspace } from './workspace'
import { makeDbContent } from './makedb'

const KERNELS = ['mesh', 'brep'] as const

/** Designs made of products of the real make database, which is not here (see makedb.ts) */
const NEEDS_REAL_MAKE_DB = ['timberwall', 'ur_house_sketch']

describe.each(KERNELS)('the spec document of every design - %s', (kernel) =>
{
    let runner: Runner

    beforeAll(async () =>
    {
        runner = linkWorkspace(await new Runner().load())
    })

    designs(process.env.CADSCRIPT).forEach(({ name, code }) =>
    {
        it.skipIf(NEEDS_REAL_MAKE_DB.includes(name))(name, async () =>
        {
            const result: any = await runner.execute({
                kernel,
                script: { name, code, params: {} },
                content: makeDbContent(),
                outputs: ['default/docs/spec/svg'],
            } as any)
            expect(result.errors ?? [], result.errors?.[0]?.message).toEqual([])
            expect(result.status).toBe('success')
            expect(result.meta.docs).toContain('spec')
            expect((result.warnings ?? []).filter((w: string) => / failed/.test(w))).toEqual([])
            // nothing falls off the page, over something else, or was made smaller to fit
            expect((result.warnings ?? []).filter((w: string) => /^Page "/.test(w))).toEqual([])

            const svg = JSON.stringify(result.outputs[0].output)
            expect(svg, 'the parts list').toMatch(/\d+ parts?, \d+ pieces?/)
        })
    })

    it('has a title block with a description', () =>
    {
        const without = designs().filter(({ code }) => !/titleblock\(\s*\{[^}]*description:/.test(code)).map(d => d.name)
        expect(without).toEqual([])
    })
})

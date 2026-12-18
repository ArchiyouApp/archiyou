import { describe, it, expect } from 'vitest'

import { Runner } from '../../../src/runner/Runner'
import type { RunnerScriptExecutionResult } from '../../../src/runner/types'

/**
 * The `dae` model output, produced by Modeler.toDAE().
 */
describe('Runner dae output', () =>
{
    it('produces a COLLADA document', async () =>
    {
        const runner = await new Runner().load()

        const result: RunnerScriptExecutionResult = await runner.execute({
            script: { code: 'box(100,100,100).color("red")' },
            outputs: ['default/model/dae'],
        } as any)

        const output = result.outputs?.find(o => o.path.requestedPath === 'default/model/dae')?.output

        expect(typeof output).toBe('string')
        expect(output as string).toContain('<COLLADA')
        expect(output as string).toContain('<up_axis>Z_UP</up_axis>')
        expect(output as string).toContain('<polylist')
    })

    it('passes format options through the output path', async () =>
    {
        const runner = await new Runner().load()

        const result: RunnerScriptExecutionResult = await runner.execute({
            script: { code: 'box(100,100,100)' },
            outputs: ['default/model/dae?ngons=false'],
        } as any)

        const output = result.outputs?.find(o => o.path.requestedPath === 'default/model/dae?ngons=false')?.output as string

        expect(output).toBeTruthy()
        expect(output).toContain('<triangles')
        expect(output).not.toContain('<polylist')
    })
})

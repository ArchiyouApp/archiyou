import { describe, it, expect } from 'vitest'

import { Runner } from '../../../src/runner/Runner'
import type { RunnerScriptExecutionResult } from '../../../src/runner/types'

/** The `obj` model output, produced by Modeler.toOBJ(). */
describe('Runner obj output', () =>
{
    const runOBJ = async (kernel: 'mesh' | 'brep', code: string) =>
    {
        const runner = await new Runner().load()
        const result: RunnerScriptExecutionResult = await runner.execute({
            kernel,
            script: { code },
            outputs: ['default/model/obj'],
        } as any)
        return result.outputs?.find(o => o.path.requestedPath === 'default/model/obj')?.output
    }

    it.each(['mesh', 'brep'] as const)('produces an OBJ document on the %s kernel', async (kernel) =>
    {
        const obj = await runOBJ(kernel, 'box(100,100,100)') as string

        expect(typeof obj).toBe('string')
        expect(obj.match(/^o /gm)).toHaveLength(1)
        expect(obj.match(/^v /gm)).toHaveLength(8)
        expect(obj.match(/^f /gm)).toHaveLength(12)
    })
})

import { describe, it, expect, beforeAll } from 'vitest'

import { Runner } from '../../../src/runner/Runner'
import type { RunnerScriptExecutionRequest } from '../../../src/runner/types'

/** The scope of a script answers for every name, so a global that is not in it is no error but
 *  undefined: `reduce(..., Infinity)` then gives NaN, far from where it went wrong. */
describe('the numbers of JavaScript in a script', () =>
{
    let runner: Runner

    beforeAll(async () =>
    {
        runner = await new Runner().load()
    })

    it.each(['mesh', 'brep'] as const)('has Infinity and NaN (%s)', async (kernel) =>
    {
        const code = `
            b = box(10);
            print([5, 3, 8].reduce((least, x) => x < least ? x : least, Infinity));
            print(-Infinity < 0, Number.isNaN(NaN));
            lines = collection(line([0, 0, 0], [100, 0, 0]), line([100, 0, 0], [100, 50, 0]));
            t = lines.topology();
            print(t.graph().path(t.vertices()[0], t.vertices()[2], () => Infinity) === null);
        `
        const result: any = await runner.execute({ kernel, messages: ['user', 'error'], script: { code } } as RunnerScriptExecutionRequest)
        expect(result.errors ?? []).toEqual([])
        const printed = result.messages.filter((m: any) => m.type === 'user').map((m: any) => m.message)
        expect(printed.join(' | ')).toBe('3 | true true | true')
    })
})

/**
 *  The kernels free a shape in a callback of the garbage collector, and those wait for a turn of
 *  the event loop. Runs in a series with only `await` in between have to give one, or the memory of
 *  the kernel grows with every run (see Runner._freeKernelMemory()).
 */
import { describe, it, expect } from 'vitest'
import { Runner } from '../../../src/runner/Runner'

describe('Runner: memory of the kernels', () =>
{
    it('gives the event loop a turn between two runs', async () =>
    {
        const runner = await new Runner().load()
        const request = () => ({ script: { code: 'b = box(10, 10, 10)' }, outputs: ['default/model/glb'] }) as any
        await runner.execute(request())

        let turned = false
        setTimeout(() => { turned = true }, 0)
        const result = await runner.execute(request())

        expect(result.errors ?? []).toEqual([])
        expect(turned).toBe(true)
    })

    it('frees the shapes of earlier runs on the brep kernel', async () =>
    {
        const runner = await new Runner().load()
        const { init } = await import('@archiyou/cadrs-wasm')
        const { KShape } = await init() as any

        // count the kernel's shapes that were collected
        let collected = 0
        const registry = new FinalizationRegistry(() => { collected++ })
        const wrap = KShape.__wrap
        KShape.__wrap = function(pointer: number)
        {
            const shape = wrap.call(this, pointer)
            registry.register(shape, 0)
            return shape
        }

        // memory that grows makes the collector start by itself: a hundred holes, some runs
        const code = 'b = box(200, 200, 10); Array(60).fill(0).forEach((v, i) => b.subtract(cylinder(3, 40).move(i % 10 * 18 - 80, Math.floor(i / 10) * 18 - 80, -20).tmp()))'
        const runs = Array(8).fill(0).map((v, i) => ({ kernel: 'brep', script: { code: `${code}; c = box(${i + 1})` }, outputs: ['default/model/glb'] }))
        await runs.reduce((before, request) => before.then(async () =>
        {
            const result = await runner.execute(request as any)
            expect(result.errors ?? []).toEqual([])
        }), Promise.resolve())
        KShape.__wrap = wrap

        expect(collected).toBeGreaterThan(100)
    }, 60_000)
})

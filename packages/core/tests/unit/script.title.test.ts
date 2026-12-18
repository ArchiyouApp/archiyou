/**
 * script.title.test.ts — a script's title ('UR Tiny') beside its name (ur_tiny_diy): kept through
 * fromData() and toData(), and absent when not given.
 */

import { describe, it, expect } from 'vitest'

import { Script } from '../../src/Script'

describe('Script title', () =>
{
    it('keeps its title beside its name', () =>
    {
        const script = Script.fromData({ name: 'ur_tiny_diy', title: 'UR Tiny', code: 'box()' } as any)
        expect(script.name).toBe('ur_tiny_diy')
        expect(script.title).toBe('UR Tiny')
        expect(script.toData().title).toBe('UR Tiny')
    })

    it('has none when not given, or given empty', () =>
    {
        expect(Script.fromData({ name: 'x', code: 'box()' } as any).title).toBeUndefined()
        expect(Script.fromData({ name: 'x', title: '', code: 'box()' } as any).toData().title).toBeUndefined()
    })
})

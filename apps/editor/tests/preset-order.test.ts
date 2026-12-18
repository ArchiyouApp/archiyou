/**
 * tests/preset-order.test.ts — the order of the presets, as the presets menu sets it by dragging
 * (reorderPresets). The presets are an object on the script, kept in the order of its keys: that
 * is the order the editor and the configurator list them in.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { signal } from '@lit-labs/signals';

import { Script } from '@archiyou/core/src/Script';

const { editorScript, saveCore } = vi.hoisted(() => ({ editorScript: { current: null as any }, saveCore: vi.fn() }));

vi.mock('../src/state/core', () =>
{
  editorScript.current = signal<Script | null>(null, { equals: () => false });
  return {
    editorScript: editorScript.current,
    executionResult: signal(null),
    bumpScript: () => {},
    saveCore,
  };
});
vi.mock('../src/state/viewer', () => ({ scheduleExecution: () => {} }));

import { reorderPresets, applyManagedParamsAndPresets, scriptPresets } from '../src/state/editor.js';

/** A preset with one value: what it is does not matter here, only its place */
const preset = (width: number) => ({ WIDTH: { name: 'WIDTH', type: 'number', _value: width } }) as any;

let script: Script;
const order = () => Object.keys(script.presets);

beforeEach(() =>
{
    script = new Script();
    script.presets = { Cabin: preset(3500), Annex: preset(7000), Starter: preset(6500), Schuurtje: preset(3750) };
    editorScript.current.set(script);
    saveCore.mockClear();
});

describe('reorderPresets', () =>
{
    it('puts the presets in the order given, and saves', () =>
    {
        reorderPresets(['Schuurtje', 'Cabin', 'Annex', 'Starter']);
        expect(order()).toEqual(['Schuurtje', 'Cabin', 'Annex', 'Starter']);
        expect(scriptPresets.get().map(p => p.name)).toEqual(['Schuurtje', 'Cabin', 'Annex', 'Starter']);
        expect(script.presets.Schuurtje).toEqual(preset(3750)); // the presets themselves unchanged
        expect(saveCore).toHaveBeenCalledTimes(1);
    });

    it('saves nothing when the order is the same', () =>
    {
        reorderPresets(['Cabin', 'Annex', 'Starter', 'Schuurtje']);
        expect(saveCore).not.toHaveBeenCalled();
    });

    it('keeps the presets it is not given after the others, and skips unknown names', () =>
    {
        reorderPresets(['Starter', 'Gone', 'Cabin']);
        expect(order()).toEqual(['Starter', 'Cabin', 'Annex', 'Schuurtje']);
    });

    it('keeps its order when a run reports the script\'s own presets back', () =>
    {
        reorderPresets(['Schuurtje', 'Cabin', 'Annex', 'Starter']);
        applyManagedParamsAndPresets(undefined, { Cabin: preset(3600), Schuurtje: preset(3750) });
        expect(order()).toEqual(['Schuurtje', 'Cabin', 'Annex', 'Starter']);
        expect(script.presets.Cabin).toEqual(preset(3600));
    });
});

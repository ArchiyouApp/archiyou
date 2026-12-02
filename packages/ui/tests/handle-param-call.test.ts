/**
 * handle-param-call.test.ts — calling a script function the viewer got as source text
 * (a handle's mapping, a dimension's remap), as plain data in and out so the call can be
 * made in the sandbox.
 */
import { describe, it, expect, afterEach } from 'vitest';

import { callScriptFunction, runScriptFunctionHere, setScriptFunctionEvaluator } from '../src/viewer/handle-param';

afterEach(() => setScriptFunctionEvaluator(async (call) => runScriptFunctionHere(call)));

describe('runScriptFunctionHere', () =>
{
  it('calls the function with its vars and gives what it returned', () =>
  {
    const outcome = runScriptFunctionHere({ src: '(v, current) => v * factor + current', vars: { factor: 10 }, args: [2, 1] });
    expect(outcome.returned).toBe(21);
  });

  it('gives the arguments as the function left them', () =>
  {
    const outcome = runScriptFunctionHere({
      src: '(param, handle) => { param.left += handle.du }',
      args: [{ left: 100 }, { du: 25, position: [1, 2, 3] }],
      handleArg: 1,
    });
    expect(outcome.returned).toBeUndefined();
    expect(outcome.args[0]).toEqual({ left: 125 });
  });

  it('makes position a function for the script, and plain data again on the way out', () =>
  {
    const handle = { du: 0, position: [1, 2, 3] };
    const outcome = runScriptFunctionHere({ src: '(param, handle) => handle.position()[2]', args: [0, handle], handleArg: 1 });
    expect(outcome.returned).toBe(3);
    expect(outcome.args[1]).toBe(handle);
    expect(() => structuredClone(outcome)).not.toThrow();
  });
});

describe('callScriptFunction', () =>
{
  it('calls on the page when nobody decided otherwise', async () =>
  {
    const outcome = await callScriptFunction({ src: '(v) => v + 1', args: [1] });
    expect(outcome.returned).toBe(2);
  });

  it('goes where the evaluator says, and rejects when that refuses', async () =>
  {
    setScriptFunctionEvaluator(async () => { throw new Error('not here'); });
    await expect(callScriptFunction({ src: '(v) => v + 1', args: [1] })).rejects.toThrow('not here');
  });
});

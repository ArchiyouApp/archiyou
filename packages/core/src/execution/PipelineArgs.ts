/**
 *  PipelineArgs.ts
 *      The arguments of a pipeline: values its calculation needs and the model does not, like
 *      the height of the house a frame stands in. What changes the shape is a param of the
 *      script ($PARAMS.define()); what only changes the pipeline's output is an argument.
 *
 *      $pipeline('struct', function()
 *      {
 *          load = $ROOF_WEIGHT * $SPACING;
 *      })
 *      .arg('ROOF_WEIGHT', 'number', { default: 0.97, units: 'kN/m²' })
 *      .arg('SPACING', 'number', { units: 'mm' }); // no default: it has to be given
 *
 *      $component('./frame').pipeline('struct', { SPACING: 4000 }).docs();
 *
 *     NOTES:
 *          - Plain values only (number, boolean, text, one of options), each under its own name:
 *            the declaration says everything the pipeline needs, and the values can be part of a
 *            cache key and be typed on a command line.
 *          - A number has no range unless min and max are given. A number param ranges 0 to 100
 *            without them, since it is a slider; an argument is not.
 */

import { Type } from 'typebox'
import { Check } from 'typebox/value'

import type { PipelineArgData, PipelineArgOptions, PipelineArgPrimitive, PipelineArgType, PipelineArgValue } from './types'
import { ParamManager } from './ParamManager'
import { ScriptParam } from './ScriptParam'

const PIPELINE_ARG_TYPES: Array<PipelineArgType> = ['number', 'boolean', 'text', 'options'];

/** A value an argument can have: a (finite) number, a text or true/false */
export function isPipelineArgPrimitive(value: unknown): value is PipelineArgPrimitive
{
    return typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
}

const show = (value: unknown): string => (typeof value === 'number' || value === undefined) ? String(value) : JSON.stringify(value) ?? String(value);

/** What is wrong with a value for an argument, or null */
function problemWith(arg: PipelineArgData, value: unknown): string | null
{
    if (!isPipelineArgPrimitive(value)) { return `${show(value)} is not a number, a text or true/false`; }
    return Check(Type.Unsafe(arg.schema), value)
        ? null
        : ScriptParam.describeSchemaErrors(Type.Unsafe(arg.schema), value).join('; ');
}

/** The definition of an argument, from what `.arg()` was given. Throws when it is not a good one */
export function definePipelineArg(pipeline: string, name: string, type: PipelineArgType, options: PipelineArgOptions = {}): PipelineArgData
{
    const at = `$pipeline('${pipeline}').arg('${name}')`;
    if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || name.toUpperCase() === 'PARAMS')
    {
        throw new Error(`${at}: Please give the argument a name of letters, digits and _, like 'HOUSE_HEIGHT': the pipeline reads it as $HOUSE_HEIGHT`);
    }
    if (!PIPELINE_ARG_TYPES.includes(type))
    {
        throw new Error(`${at}: An argument is one of ${PIPELINE_ARG_TYPES.map(t => `'${t}'`).join(', ')}, got ${show(type)}. Give a list or an object as separate arguments, each with its own name`);
    }

    const schema = (() =>
    {
        try { return ParamManager.normalizeProperty({ ...options, type } as any); }
        catch (e) { throw new Error(`${at}: ${(e as Error).message}`); }
    })();
    const { default: defaultValue, label, units, ...valueSchema } = schema;

    const arg: PipelineArgData = {
        name: name.toUpperCase(),
        type,
        schema: valueSchema,
        ...(label !== undefined ? { label } : {}),
        ...(units !== undefined ? { units } : {}),
        ...(options.description !== undefined ? { description: options.description } : {}),
        ...(defaultValue !== undefined ? { default: defaultValue } : {}),
    };

    const problem = (arg.default !== undefined) ? problemWith(arg, arg.default) : null;
    if (problem) { throw new Error(`${at}: its default does not fit: ${problem}`); }
    return arg;
}

/** The arguments with their values: those given (names in any case), else the defaults.
 *  Throws one error with everything that is wrong: a name the pipeline does not have, a value
 *  that does not fit, an argument without a default that was not given */
export function resolvePipelineArgs(pipeline: string, args: Array<PipelineArgData>, given: Record<string, unknown> = {}): Array<PipelineArgValue>
{
    const values = new Map(Object.entries(given).map(([name, value]) => [name.toUpperCase(), value]));

    const unknown = [...values.keys()]
        .filter(name => !args.some(a => a.name === name))
        .map(name => `it has no argument ${name}`);
    const missing = args
        .filter(a => !values.has(a.name) && a.default === undefined)
        .map(a => `${a.name}${a.label ? ` (${a.label})` : ''} is not given, and it has no default`);
    const wrong = args
        .filter(a => values.has(a.name))
        .map(a => ({ name: a.name, problem: problemWith(a, values.get(a.name)) }))
        .filter(({ problem }) => problem !== null)
        .map(({ name, problem }) => `${name}: ${problem}`);

    const problems = [...unknown, ...missing, ...wrong];
    if (problems.length > 0)
    {
        throw new Error(`Arguments of pipeline '${pipeline}': ${problems.join('; ')}. Its arguments: ${args.map(describePipelineArg).join(', ') || '(none)'}`);
    }

    return args.map(a => ({
        ...a,
        value: (values.has(a.name) ? values.get(a.name) : a.default) as PipelineArgPrimitive,
        given: values.has(a.name),
    }));
}

/** An argument in a few words: `HOUSE_HEIGHT = 10000 mm`, `SPACING mm (required)` */
export function describePipelineArg(arg: PipelineArgData): string
{
    const units = arg.units ? ` ${arg.units}` : '';
    return (arg.default === undefined) ? `${arg.name}${units} (required)` : `${arg.name} = ${arg.default}${units}`;
}

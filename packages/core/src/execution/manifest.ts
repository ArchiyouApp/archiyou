/**
 *  manifest.ts
 *      What is the same for every run of a script, kept with the script (Script.meta): its
 *      pipelines and their arguments, the names of its tables, documents and metrics, its
 *      presets with their options, and whether it is a component. Read instead of running the
 *      script to learn these.
 *
 *      A run reports it (ScriptMeta); who ran the script keeps it: the editor with every save,
 *      the server when it makes a component's parts.
 *
 *     NOTES:
 *          - CODE: a manifest says which code it was made from. After a change of the code it is
 *            of another script: currentManifest() then gives null, and the script is run.
 *          - PARAMS: a script can make other tables or pipelines for other param values. The
 *            manifest has those of the run it was made from.
 *          - It is data from who saved the script, as its params are: names and labels, never
 *            something to trust a price or a permission on.
 */

import { Type, type Static } from 'typebox'
import { Check } from 'typebox/value'

import type { PipelineArgData, PipelineDesignData, ScriptMeta } from './types'
import { designCodeMark } from './DesignTable'
import { deepEqual } from '../utils'

const Names = Type.Array(Type.String())

/** Loose on purpose: a script is checked on every read, and what a newer version adds to the
 *  manifest is no reason to refuse it */
export const ScriptManifestSchema = Type.Object({
    format:       Type.Literal(1),
    made:         Type.Object({
        at:   Type.String(), // ISO time
        by:   Type.String(), // 'editor' or 'server'
        code: Type.String(), // designCodeMark() of the code it is of
    }),
    units:        Type.Optional(Type.String()),
    params:       Names, // every param, also those the code defines
    pipelines:    Names,
    pipelineArgs: Type.Optional(Type.Record(Type.String(), Type.Array(Type.Unknown()))),
    designs:      Type.Optional(Type.Record(Type.String(), Type.Array(Type.Unknown()))),
    tables:       Names,
    docs:         Names,
    metrics:      Names,
    animations:   Type.Optional(Names),
    // the presets its code declares: only the values each one names, by param name
    presets:      Type.Record(Type.String(), Type.Object({
        values:  Type.Record(Type.String(), Type.Unknown()),
        options: Type.Record(Type.String(), Type.Unknown()),
    })),
    // what make.component() said; null: the script is no component
    // the places its model is put by: $anchor(). Not in a manifest of before they were there
    anchors:      Type.Optional(Type.Record(Type.String(), Type.Object({
        axis:    Type.Boolean(),
        turn:    Type.Boolean(),
        default: Type.Optional(Type.Boolean()),
    }))),
    component:    Type.Union([Type.Null(), Type.Object({ id: Type.Union([Type.Null(), Type.String()]), unit: Type.String() })]),
})

export type ScriptManifest = Omit<Static<typeof ScriptManifestSchema>, 'pipelineArgs'|'designs'> & {
    pipelineArgs?: Record<string, Array<PipelineArgData>>
    designs?: Record<string, Array<PipelineDesignData>>
}

/** A larger manifest is not kept: no list of names comes near it */
export const MAX_MANIFEST_LENGTH = 200_000

/** The manifest in data from outside, or null when it is none (or too large to keep) */
export function readManifest(data: unknown): ScriptManifest | null
{
    if (!data || typeof data !== 'object' || !Check(ScriptManifestSchema, data)) { return null }
    return JSON.stringify(data).length <= MAX_MANIFEST_LENGTH ? data as unknown as ScriptManifest : null
}

/** The manifest of a script from what a run of it reported. `code` is the code that ran.
 *  Null when the run reported too little (an older core) */
export function makeManifest(meta: ScriptMeta | null | undefined, code: string, by: 'editor'|'server'): ScriptManifest | null
{
    if (!meta?.params || !meta.presets) { return null }
    // '__component': the table a component hands its parts over in (make/parts/component.ts)
    const own = (names?: Array<string>) => (names ?? []).filter(name => !name.startsWith('__'))
    const designs = meta.designs
        // `inputs` is what one run went by
        ? Object.fromEntries(Object.entries(meta.designs).map(([pipeline, list]) => [pipeline, list.map(({ inputs: _inputs, ...design }) => design)]))
        : undefined
    const manifest = {
        format: 1,
        made: { at: new Date().toISOString(), by, code: designCodeMark(code) },
        units: meta.units,
        params: meta.params,
        pipelines: own(meta.pipelines),
        pipelineArgs: meta.pipelineArgs,
        designs,
        tables: own(meta.tables),
        docs: own(meta.docs),
        metrics: own(meta.metrics),
        animations: meta.animations?.length ? meta.animations : undefined,
        presets: meta.presets,
        component: meta.component ?? null,
        anchors: meta.anchors ?? {},
    }
    // as it will be stored: no undefined, plain data only
    return readManifest(JSON.parse(JSON.stringify(manifest)))
}

/** The manifest a script carries when it is of its code as it is now, else null */
export function currentManifest(script: { code?: string, meta?: unknown } | null | undefined): ScriptManifest | null
{
    const manifest = readManifest(script?.meta)
    return manifest && manifest.made.code === designCodeMark(script!.code ?? '') ? manifest : null
}

/** Whether two manifests say the same, whenever and by whoever they were made */
export function sameManifest(a: ScriptManifest | null | undefined, b: ScriptManifest | null | undefined): boolean
{
    const plain = (m: ScriptManifest | null | undefined) => (m ? { ...m, made: m.made.code } : null)
    return deepEqual(plain(a), plain(b))
}

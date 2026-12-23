/**
 *  make/parts/component.ts — what a component script publishes per preset: its parts, the size
 *  they are for, and what it is. The server runs each preset of a component script once when a
 *  version is published or shared, and keeps this (see apps/server components); scripts read it
 *  back with $component('@author/name').preset('esb').parts().
 *
 *  The run hands it over as a table of one cell (COMPONENT_DATA_TABLE), so it needs no output
 *  of its own: the server appends componentDataCode() to the script and asks for that table.
 */

import { measurePart } from '../../modeler/parts';
import type { PartsData } from './types';
import type { AnchorPlace } from '../../modeler/anchors';

/** The unit a component is counted in */
export type ComponentUnit = 'pcs' | 'm' | 'm2' | 'm3';
export const COMPONENT_UNITS: ReadonlyArray<ComponentUnit> = ['pcs', 'm', 'm2', 'm3'];

/** The size of an element of a component (as modelled): what parts are scaled from. In m, m2, m3. */
export interface ComponentMeasures
{
    /** Its largest face: length x height */
    area: number;
    /** Its longest side */
    length: number;
    /** Its middle side: the height of a wall, the width of a floor */
    height: number;
    /** Its smallest side: the thickness of a wall */
    thickness: number;
    /** Its box */
    volume: number;
    pcs: number;
}

/** What a component publishes for one preset */
export interface ComponentData
{
    format: 1;
    /** Its id ('timber_frame_wall_esb'), or null when the script is no component */
    component: string | null;
    /** The preset it was made for, or null */
    preset: string | null;
    /** Its name in an offer: the preset's label */
    label: string;
    /** The component it is a variant of, or '' */
    variantOf: string;
    unit: ComponentUnit;
    measures: ComponentMeasures;
    /** The make database the products were found in */
    makeDb: string;
    parts: PartsData;
    /** Numbers of the element as modelled, by the make database's defaults */
    summary: { weight: number, volume: number, hours: number, rc: number | null, gwp: number | null, subtotal: number, total: number, currency: string };
    /** The presets the script declares, with their values and options: what to publish next */
    presets: Record<string, { values: Record<string, unknown>, options: Record<string, unknown> }>;
}

/** The table of one cell a run hands the component's data over in */
export const COMPONENT_DATA_TABLE = '__component';

/** A script's code with what makes its run hand over its component's data */
export function componentDataCode(code: string): string
{
    return `${code}\n;calc.table('${COMPONENT_DATA_TABLE}', [{ data: JSON.stringify(make.componentData()) }], ['data']);\n`;
}

/** The same, for a run that is asked for more than the data (its model and documents, see
 *  RunnerComponentImporter._executeRaw()): a failure to make the data must not fail that run,
 *  so it is swallowed there, and parts() runs the component itself */
export function componentDataCodeQuiet(code: string): string
{
    return `${code}\n;try { calc.table('${COMPONENT_DATA_TABLE}', [{ data: JSON.stringify(make.componentData()) }], ['data']); } catch (e) { }\n`;
}

/** The output path to ask for it */
export const COMPONENT_DATA_OUTPUT = `default/tables/${COMPONENT_DATA_TABLE}/json`;

/** Whether a script's preset was run for its snapshot at a publish or share: `skipped` when the
 *  server did not run it */
export type SnapshotStatus = 'made' | 'failed' | 'skipped';

/** What the server keeps of a script version at one preset, as a run reads it (GET /snapshots).
 *  `component` and what follows from it are null for a script that is no component. */
export interface PublishedPreset
{
    preset: string;
    status?: SnapshotStatus;
    error?: string | null;
    component: string | null;
    label: string;
    variantOf: string;
    unit: ComponentUnit | null;
    measures: ComponentMeasures | null;
    makeDb: string | null;
    parts: PartsData | null;
    summary: ComponentData['summary'] | null;
    /** Where its anchors are at this preset */
    anchors?: Record<string, AnchorPlace> | null;
}

/** The numbers of a component at a preset, see $component(...).summary() */
export type ComponentSummary = ComponentData['summary'] & Pick<ComponentData, 'component' | 'preset' | 'label' | 'unit' | 'measures' | 'makeDb'>
    & { source: 'published' | 'run', why?: string };

/** A script's code with what makes its run hand over its snapshot: its component's data, or that
 *  it is none, so a script without parts needs no make database */
export function presetSnapshotCode(code: string): string
{
    return `${code}\n;calc.table('${COMPONENT_DATA_TABLE}', [{ data: JSON.stringify(make.component() ? make.componentData() : null) }], ['data']);\n`;
}

/** The output paths to ask for it */
export const SNAPSHOT_OUTPUTS = [COMPONENT_DATA_OUTPUT, 'default/metrics/*/json'];

/** The snapshot from a run's outputs: `component` null for a script that is none. Null when the
 *  run did not hand it over */
export function readPresetSnapshot(outputs: Array<{ path?: any, output?: any }> | undefined): { component: ComponentData | null, metrics: Record<string, string | number> } | null
{
    const cell = componentDataCell(outputs);
    if (cell === null) { return null; }
    const given = (outputs ?? []).filter(o => o.path?.category === 'metrics').map(o => o.output ?? {});
    const metrics = Object.entries(Object.assign({}, ...given) as Record<string, any>)
        .map(([name, metric]) => [name, metric?.data])
        .filter(([, value]) => typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)));
    return { component: JSON.parse(cell) as ComponentData | null, metrics: Object.fromEntries(metrics) };
}

/** The JSON a run handed over in its table of one cell, or null */
function componentDataCell(outputs: Array<{ path?: any, output?: any }> | undefined): string | null
{
    const found = (outputs ?? []).find(o =>
    {
        const path = typeof o.path === 'string' ? o.path : (o.path?.requestedPath ?? o.path?.resolvedPath ?? o.path?.entityName ?? '');
        return String(path).includes(COMPONENT_DATA_TABLE) || o.path?.entityName === COMPONENT_DATA_TABLE;
    });
    const rows = found?.output;
    const cell = Array.isArray(rows) ? rows[0]?.data : null;
    return typeof cell === 'string' ? cell : null;
}

/** The component's data from a run's outputs, or null */
export function readComponentData(outputs: Array<{ path?: any, output?: any }> | undefined): ComponentData | null
{
    const cell = componentDataCell(outputs);
    if (cell === null) { return null; }
    const data = JSON.parse(cell) as ComponentData;
    return data?.format === 1 ? data : null;
}

/** Which side of the element (the shapes' box) each shape's longest side runs along: 'length' (the
 *  element's longest side), 'height' (its middle one) or 'thickness' */
export function alongOf(shapes: Array<any>): (shape: any) => 'length' | 'height' | 'thickness' | ''
{
    const boxes = shapes.map(s => (typeof s?.bbox === 'function' ? s.bbox() : null)).filter(Boolean);
    if (!boxes.length) { return () => ''; }
    const extent = (b: any, i: number) => coord(b.max(), i) - coord(b.min(), i);
    const min = [0, 1, 2].map(i => Math.min(...boxes.map((b: any) => coord(b.min(), i))));
    const max = [0, 1, 2].map(i => Math.max(...boxes.map((b: any) => coord(b.max(), i))));
    // the element's axes, smallest side first: thickness, height, length
    const order = [0, 1, 2].sort((a, b) => (max[a]! - min[a]!) - (max[b]! - min[b]!));
    const names = ['thickness', 'height', 'length'] as const;
    return (shape: any) =>
    {
        const b = typeof shape?.bbox === 'function' ? shape.bbox() : null;
        if (!b) { return ''; }
        const axis = [0, 1, 2].reduce((best, i) => (extent(b, i) > extent(b, best) ? i : best), 0);
        return names[order.indexOf(axis)] ?? '';
    };
}

/** The measures of shapes taken together, as one element: their box, its sides sorted (model units mm) */
export function referenceMeasures(shapes: Array<any>, size: { length?: number, height?: number, thickness?: number } = {}): ComponentMeasures
{
    const boxes = shapes.map(s => (typeof s?.bbox === 'function' ? s.bbox() : null)).filter(Boolean);
    const min = [0, 1, 2].map(i => boxes.length ? Math.min(...boxes.map((b: any) => coord(b.min(), i))) : 0);
    const max = [0, 1, 2].map(i => boxes.length ? Math.max(...boxes.map((b: any) => coord(b.max(), i))) : 0);
    const [thickness, height, length] = max.map((v, i) => v - min[i]!).sort((a, b) => a - b) as [number, number, number];
    // the sides the component says (its nominal size) over what is drawn
    const n = (v: unknown, drawn: number) => (Number(v) > 0 ? Number(v) : drawn);
    return measuresOf(n(size.thickness, thickness), n(size.height, height), n(size.length, length));
}

/** The measures of one shape as an element (its oriented box), for fitting a component to it */
export function shapeMeasures(shape: any): ComponentMeasures | null
{
    const m = measurePart(shape);
    return m ? { ...measuresOf(m.thickness, m.width, m.length), volume: Math.abs(Number(shape.volume?.()) || m.volume) / 1e9 } : null;
}

const measuresOf = (thickness: number, height: number, length: number): ComponentMeasures => ({
    area: height * length / 1e6,
    length: length / 1000,
    height: height / 1000,
    thickness: thickness / 1000,
    volume: thickness * height * length / 1e9,
    pcs: 1,
});

const coord = (p: any, i: number): number => Number(Array.isArray(p) ? p[i] : [p.x, p.y, p.z][i]) || 0;

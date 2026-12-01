/**
 *  materials/fromRows.ts — materials from the `materials` tab of the core sheet, as rows: those of
 *  the make database (make.db().table('materials')).
 *
 *  The core sheet (MAKE_DATABASE) is the one source of what a material is: its density,
 *  thermal conductivity λ (EN ISO 10456 design values), vapour resistance, fire class, strength,
 *  recyclability, average price and EN 15804 life-cycle carbon. It is kept online so everyone can
 *  check it and see where each value comes from; the make database is a snapshot of it. This file
 *  only reads one row into a Material.
 *
 *  The tab's columns, as the sheet names them (row 2 of the tab, the named range
 *  `tables.materials`):
 *
 *      material_id, application, name, description, price, price unit, price basis, price source,
 *      density (kg/m3), thermal conductivity λ (W/(m·K)), vapor diffusion resistance μ
 *      (dry / wet), fire class (EN 13501-1), strength class, compressive strength (MPa), tensile
 *      strength (MPa), modulus of elasticity (GPa), recyclability (fraction), property source,
 *      functional unit (EPD), conversion factor → m3, A1-A3, A4, A5, C1, C2, C3, C4, D,
 *      GWP-biogenic A1-A3, standard, dataset, LCA source, valid until, LCA notes
 *
 *  The LCA columns are per m³ (the sheet converts each EPD's own unit with its conversion factor).
 *  Rows of the sheet when it was Dutch (materiaal_id, dichtheid, …) are read as their English
 *  translation (make/db/english.ts).
 */

import type { LCAModule, Material, MaterialGroup, MaterialProperty } from './types';
import { appearanceOf } from './appearance';
import { rowsToEnglish } from '../make/db/english';

type Row = Record<string, unknown>;

/** The sheet's `application` → the group drawings, IFC and the viewer know. */
const GROUP_OF_APPLICATION: Record<string, MaterialGroup> = {
    structural_timber: 'wood',
    facade: 'wood',
    sheet_material: 'wood',
    insulation: 'insulation',
    membranes: 'membrane',
    fasteners: 'metal',
    foundation: 'concrete',
    roofing: 'other',
    finish: 'finish',
    windows_doors: 'other',
};

/** Materials whose group is not their application's. */
const GROUP_OF_MATERIAL: Record<string, MaterialGroup> = {
    plasterboard: 'finish',
    cement_board: 'composite',
    woodfiber_sheathing: 'wood',
    woodfiber_board: 'insulation',
    ground_screw: 'metal',
    structural_steel: 'metal',
    rebar: 'metal',
    zinc: 'metal',
    coated_steel: 'metal',
    ceramic_roof_tile: 'masonry',
    reclaimed_roof_tile: 'masonry',
    epdm: 'membrane',
    wooden_window: 'wood',
    wooden_door_frame: 'wood',
    wooden_door: 'wood',
    wooden_door_glazed: 'wood',
    barn_door: 'wood',
    interior_door: 'wood',
    wooden_floor: 'wood',
    roof_window: 'glass',
};

/** The LCA columns and the module each holds. */
const LCA_COLUMNS: Array<[string, LCAModule]> = [
    ['A1-A3', 'A1A3'], ['A4', 'A4'], ['A5', 'A5'], ['C1', 'C1'], ['C2', 'C2'], ['C3', 'C3'], ['C4', 'C4'], ['D', 'D'],
];

const text = (value: unknown): string => String(value ?? '').trim();

/**
 * A cell as a number. cloudcalc hands numbers over as numbers; a sheet read as text gives
 * '€ 1,021.79' or '1,200' (US-style separators, as the sheet formats them) or '50 / 20'
 * (the first number counts).
 */
export function sheetNumber(value: unknown): number | undefined
{
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    const match = text(value).replace(/[€\s]/g, '').replace(/,(?=\d{3}(\D|$))/g, '').match(/-?\d+(\.\d+)?/);
    return match ? Number(match[0]) : undefined;
}

/** A column by its name, ignoring case and spacing; also by the start of the name ('density'). */
function cell(row: Row, name: string): unknown
{
    const want = name.toLowerCase().replace(/\s+/g, ' ');
    const key = Object.keys(row).find(k => k.toLowerCase().replace(/\s+/g, ' ') === want)
        ?? Object.keys(row).find(k => k.toLowerCase().replace(/\s+/g, ' ').startsWith(want));
    return key === undefined ? undefined : row[key];
}

const property = (row: Row, column: string, unit: string, source?: string): MaterialProperty | undefined =>
{
    const value = sheetNumber(cell(row, column));
    return value === undefined ? undefined : { value, unit, ...(source ? { source } : {}) };
};

/** One row of the `materials` tab as a Material, or null for an empty or headless row. A row
 *  of the sheet when it was Dutch is read as its English translation. */
export function materialFromRow(dutchOrEnglish: Row): Material | null
{
    const [row] = rowsToEnglish('materials', [dutchOrEnglish]) as [Row];
    const id = text(cell(row, 'material_id'));
    if (!id) return null;

    const application = text(cell(row, 'application')).toLowerCase();
    const group = GROUP_OF_MATERIAL[id] ?? GROUP_OF_APPLICATION[application] ?? 'other';
    const source = text(cell(row, 'property source')) || undefined;

    const material: Material = {
        name: id,
        group,
        application: application || undefined,
        description: [text(cell(row, 'name')), text(cell(row, 'description'))].filter(Boolean).join(': ') || undefined,
        density: property(row, 'density', 'kg/m3', source),
        thermalConductivity: property(row, 'thermal conductivity', 'W/mK', source),
        diffusion: property(row, 'vapor diffusion resistance', '-', source),
        compressive: property(row, 'compressive strength', 'MPa', source),
        tensile: property(row, 'tensile strength', 'MPa', source),
        elastic: property(row, 'modulus of elasticity', 'GPa', source),
        recyclability: property(row, 'recyclability', 'fraction', source),
        fireClass: text(cell(row, 'fire class')) || undefined,
        strengthClass: text(cell(row, 'strength class')) || undefined,
        viz: appearanceOf(id, group),
    };

    const price = sheetNumber(cell(row, 'price'));
    if (price !== undefined)
    {
        material.price = { value: price, unit: `EUR/${text(cell(row, 'price unit')) || 'm3'}`, source: text(cell(row, 'price source')) || undefined };
    }

    const modules = Object.fromEntries(LCA_COLUMNS
        .map(([column, module]) => [module, sheetNumber(cell(row, column))] as const)
        .filter(([, value]) => value !== undefined)
        .map(([module, value]) => [module, { value: value!, unit: 'kgCO2e/m3' }]));
    if (Object.keys(modules).length > 0)
    {
        const standard = text(cell(row, 'standard'));
        material.lca = {
            standard: standard.includes('A1') && !standard.includes('A2') ? 'EN 15804+A1' : 'EN 15804+A2',
            indicator: 'GWP-total',
            declaredUnit: 'm3',
            declaredUnitValue: 1,
            density: material.density,
            modules,
            source: {
                dataset: text(cell(row, 'dataset')),
                uuid: '',
                version: '',
                url: text(cell(row, 'LCA source')),
                retrieved: '',
                validUntil: text(cell(row, 'valid until')) || undefined,
            },
        };
    }

    // properties the sheet leaves empty are left out, not set to undefined
    Object.keys(material).forEach(k => (material as any)[k] === undefined && delete (material as any)[k]);
    return material;
}

/** All rows of the tab as Materials. */
export function materialsFromRows(rows: Array<Row>): Material[]
{
    return rows.map(materialFromRow).filter((m): m is Material => m !== null);
}

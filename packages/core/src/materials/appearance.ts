/**
 *  materials/appearance.ts — how a material looks in the viewer and in drawings.
 *
 *  The only material data kept in code. What a material IS (density, λ, strength, LCA,
 *  price) comes from the `materials` tab of the core sheet, where everyone can check it
 *  (see fromRows.ts). How it LOOKS is presentation: a colour and a roughness, here by the sheet's
 *  `material_id`, so a shape given `.material('osb')` looks like OSB without any sheet loaded.
 *  A material's Dutch id of before 2026-12 ('gipsplaat') is read as its English one ('plasterboard').
 *  A material the sheet has and this table does not gets a plain colour from its group.
 *
 *  Its texture goes by its name only: ./textures/<material_id>_sides.jpg for its faces, and
 *  <material_id>_section.jpg for where it is cut (a drawing's hatch). A material without such a
 *  file has its colour only; to give it a texture, add the file. The textures are greyscale masks
 *  that the viewer multiplies by `pbr.color`. Their size in the world follows the material's group
 *  (TEXTURE_SIZE).
 */

import type { MaterialGroup, MaterialViz } from './types';
import { toEnglish } from '../make/db/english';

/** How large a texture is in the world (mm), by the material's group: a mask of wood shows
 *  500 x 875 mm of it. A cut face (section) shows 500 x 500 mm. */
const TEXTURE_SIZE: Record<MaterialGroup, [number, number]> = {
    wood: [500, 875], insulation: [1200, 2100], metal: [1500, 2625], concrete: [3000, 3000],
    composite: [3000, 3000], masonry: [1000, 1000], finish: [1000, 1000], glass: [2000, 3000],
    stone: [1000, 1000], plastic: [1000, 1000], membrane: [1000, 1000], other: [1000, 1000],
};

/** Materials that show the texture of another, in their own colour: ESB as OSB (the roof's
 *  sheathing should look like OSB; the two boards look almost the same) */
const TEXTURE_OF: Record<string, string> = { esb: 'osb' };

/** The textures a material has by its name (or the one it shows, TEXTURE_OF): a file that is not
 *  there is a colour only (see MaterialManager.loadTextureDataURI) */
function texturesOf(id: string, group: MaterialGroup): NonNullable<MaterialViz['textures']>
{
    const [w, h] = TEXTURE_SIZE[group] ?? TEXTURE_SIZE.other;
    const file = TEXTURE_OF[id] ?? id;
    return {
        sides: { image: `./textures/${file}_sides.jpg`, realWidth: w, realHeight: h, repeat: false },
        section: { image: `./textures/${file}_section.jpg`, realWidth: 500, realHeight: 500, repeat: false },
    };
}

const look = (color: string, roughness: number, extra: { metallic?: number; alpha?: number } = {}): MaterialViz => ({
    pbr: { color, roughness, metallic: extra.metallic ?? 0, ...(extra.alpha !== undefined ? { alpha: extra.alpha } : {}) },
});

/** The look per `material_id` of the core sheet. */
export const APPEARANCE: Record<string, MaterialViz> = {
    // structural timber
    softwood_structural: look('#8B5A2B', 0.7),
    softwood_planed: look('#9a6a38', 0.65),
    glulam: look('#cba46c', 0.7),
    i_joist: look('#a87a48', 0.7),
    // facade
    douglas: look('#c08a4a', 0.72),
    larch: look('#b98a55', 0.72),
    thermowood: look('#5e3d24', 0.7),
    reclaimed_wood: look('#7d6a55', 0.75),
    // sheet material
    osb: look('#c2a06a', 0.8),
    esb: look('#c9ad7c', 0.75),
    plywood: look('#d9b380', 0.7),
    three_ply_panel: look('#d6b07a', 0.7),
    cement_board: look('#9a9a94', 0.85),
    plasterboard: look('#e0e0e0', 0.7),
    // insulation and wood fiber boards
    woodfiber_sheathing: look('#7a5a3a', 0.85),
    woodfiber_board: look('#9b7650', 0.9),
    woodfiber_flex: look('#a88257', 0.95),
    hemp_fiber: look('#b9a77a', 0.95),
    glass_wool: look('#e3cf73', 0.95),
    straw: look('#d9c27a', 0.95),
    eps: look('#f4f4f0', 0.9),
    xps: look('#c7e0ef', 0.85),
    // metal
    stainless_steel: look('#b8bcc0', 0.35, { metallic: 1 }),
    galvanized_steel: look('#9aa3ab', 0.45, { metallic: 0.9 }),
    ground_screw: look('#5a5f63', 0.55, { metallic: 1 }),
    structural_steel: look('#808080', 0.5, { metallic: 1 }),
    rebar: look('#666666', 0.5, { metallic: 0.9 }),
    zinc: look('#8E9BA7', 0.4, { metallic: 0.9 }),
    coated_steel: look('#3b3f42', 0.5, { metallic: 0.6 }),
    // foundation, roofing, finish
    concrete: look('#808080', 0.8),
    ceramic_roof_tile: look('#b4583a', 0.8),
    reclaimed_roof_tile: look('#9b5a40', 0.85),
    clay_basecoat: look('#a8865e', 0.9),
    clay_topcoat: look('#c8a983', 0.9),
    ceramic_tile: look('#d8d4cc', 0.4),
    wooden_floor: look('#9b6b3e', 0.6),
    green_roof: look('#5f7a3a', 0.95),
    epdm: look('#2b2b2b', 0.8),
    // membranes and tape
    vapor_control_membrane: look('#d9d9d9', 0.6, { alpha: 0.6 }),
    breather_membrane: look('#8c8c8c', 0.7),   // plain grey, not see-through: the board under it showed through
    airtight_tape: look('#2f6db3', 0.5),
    // windows and doors
    wooden_window: look('#e8e2d6', 0.6),
    wooden_door_frame: look('#e8e2d6', 0.6),
    wooden_door: look('#8a6a48', 0.6),
    wooden_door_glazed: look('#8a6a48', 0.6),
    barn_door: look('#7a5a3a', 0.65),
    interior_door: look('#f0ede6', 0.5),
    roof_window: look('#F8F8F8', 0.05, { alpha: 0.25 }),
};

/** The group of each material above, for drawings and IFC before the sheet is loaded (the sheet
 *  says it too: fromRows.ts derives it from `application`). */
export const APPEARANCE_GROUP: Record<string, MaterialGroup> = Object.fromEntries([
    ...['softwood_structural', 'softwood_planed', 'glulam', 'i_joist', 'douglas', 'larch', 'thermowood',
        'reclaimed_wood', 'osb', 'esb', 'plywood', 'three_ply_panel', 'woodfiber_sheathing', 'wooden_floor', 'wooden_window',
        'wooden_door_frame', 'wooden_door', 'wooden_door_glazed', 'barn_door', 'interior_door'].map(id => [id, 'wood']),
    ...['woodfiber_board', 'woodfiber_flex', 'hemp_fiber', 'glass_wool', 'straw', 'eps', 'xps'].map(id => [id, 'insulation']),
    ...['stainless_steel', 'galvanized_steel', 'ground_screw', 'structural_steel', 'rebar', 'zinc', 'coated_steel'].map(id => [id, 'metal']),
    ...['plasterboard', 'clay_basecoat', 'clay_topcoat', 'ceramic_tile'].map(id => [id, 'finish']),
    ...['vapor_control_membrane', 'breather_membrane', 'airtight_tape', 'epdm'].map(id => [id, 'membrane']),
    ['cement_board', 'composite'], ['concrete', 'concrete'], ['ceramic_roof_tile', 'masonry'], ['reclaimed_roof_tile', 'masonry'],
    ['roof_window', 'glass'], ['green_roof', 'other'],
]) as Record<string, MaterialGroup>;

/** A plain colour per group, for materials without an entry above. */
const GROUP_COLOR: Record<MaterialGroup, string> = {
    wood: '#a87a48', metal: '#808080', stone: '#8b8b8b', concrete: '#808080', masonry: '#a55233',
    glass: '#f8f8f8', plastic: '#dcdcd8', insulation: '#d9c27a', finish: '#e0e0e0',
    membrane: '#d9d9d9', composite: '#9a9a94', other: '#b0b0b0',
};

/** How a material looks: its own colour, else its group's; and the textures of its name. */
export function appearanceOf(name: string, group?: MaterialGroup): MaterialViz
{
    const id = toEnglish('material', name);
    const g = group ?? APPEARANCE_GROUP[id] ?? 'other';
    return { ...(APPEARANCE[id] ?? look(GROUP_COLOR[g] ?? GROUP_COLOR.other, 0.8)), textures: texturesOf(id, g) };
}

import type { ExecutionRequestOutputFormatGLTFOptions } from "./execution/types";
import type { UnitSystem } from "./units/UnitConverter";
import { toMM } from "./units/UnitConverter";
import type { PageSize } from "./docs/types";

//// ENGINE VERSION ////

/** The version script modules declare compatibility against via their manifest
 *  `engine` range (see packages/core/src/modules/ModuleRegistry.ts).
 *
 *  Duplicated from package.json rather than imported: core is consumed as raw
 *  TypeScript source by several bundlers, and a JSON import would need resolveJson
 *  plus assertions in every one of them. `tests/unit/modules/version.test.ts`
 *  fails if the two drift. */
export const ARCHIYOU_CORE_VERSION = '0.10.0';

//// MODELER ////

// TODO: can we define these on runtime in Modeler?
export const MODELER_METHODS_INTO_GLOBAL = [
    'units','mode', // meta
    'point', 'vector', 'vertex',
    'line', 'arc', 'spline', 
    'polyline', 'spiral', 'helix',
    'plane', 'planeBetween', 'rect', 'rectBetween', 'basePlane', 'circle',
    'regularPolygon', 'star', 'arcAround',
    'box', 'boxBetween', 'sphere', 'cone', 'cylinder',
    // scene management 
    'layer', 'collection', 'group',
    'layerShapes',
    // sketch
    'sketch', 'all', 'select', 'atVertices',
    // export
    'explainIFC',
];

/** The class each modeling factory returns in mesh mode (the default kernel). Modeler
 *  types them with the kernel-neutral AnyKernelShape; the editor's autocomplete, the API
 *  reference (scripts/generate-api.ts) and so the docs site need the concrete class.
 *  Keep in step with the return types in src/modeler/Modeler.ts. Factories that throw in
 *  mesh mode (cone, spiral, basePlane) are deliberately absent. */
export const FACTORY_RETURN_TYPES: Record<string, string> = {
    // 3D shapes
    box:          'Solid',
    cube:         'Solid',
    boxBetween:   'Solid',
    sphere:       'Solid',
    cylinder:     'Solid',
    // curves / wires
    line:         'Curve',
    arc:          'Curve',
    spline:       'Curve',
    polyline:     'Curve',
    rect:         'Curve',
    rectBetween:  'Curve',
    circle:       'Curve',
    regularPolygon: 'Curve',
    star:         'Curve',
    arcAround:    'Curve',
    helix:        'Curve',
    // planar faces
    plane:        'Polygon',
    planeBetween: 'Polygon',
    // Sketch
    sketch:       'Sketch',
    // Math types
    point:        'Point',
    vertex:       'Vertex',
    vector:       'Vector',
    // Collections / scene
    all:          'ShapeCollection',
    collection:   'ShapeCollection',
    layerShapes:  'ShapeCollection',
    text:         'ShapeCollection',
    layer:        'SceneNode',
    // Script globals that return a class of their own
    $handle:      'Handle',
};


//// EXECUTION AND OUTPUT SETTINGS ////

export const SCRIPT_OUTPUT_CATEGORIES = ['model','metrics','tables','docs','data'] // see types: ScriptOutputCategory
export const SCRIPT_OUTPUT_MODEL_FORMATS = ['gltf','glb','step','stl','svg', 'dae', 'obj', 'dxf', 'amf', 'fcstd', 'ifc', 'scad'] // see types: ScriptOutputModelFormat
/** A model format a script module builds (manifest `outputs`, e.g. 'btlx'): any plain lowercase
 *  token that is not one of the built-in formats above. See ModuleRegistry.outputProvider(). */
export const MODULE_FORMAT_RE = /^[a-z][a-z0-9-]*$/
/** Core features that need a STANDARD script module (manifest `standard`, see ModuleRegistry).
 *  A standard module needs no `$module()`: the registry loads it for a run whose code names its
 *  global, or matches one of these patterns. Each entry is a core feature that opens a module
 *  without the script writing the module's name — so the dependency is declared here, where
 *  the feature lives, not in the module's manifest. Scanned on the source before the run, like
 *  `$module()` itself; a dynamic name the scan misses is still fixed by writing `$module()`. */
export const STANDARD_MODULE_USES: ReadonlyArray<{ module: string, pattern: RegExp }> = [
    // a Google Sheet named by its URL is opened with cloudcalc
    { module: 'cloudcalc', pattern: /docs\.google\.com\/spreadsheets\// },
]
/** Model formats whose exporter reads shape recipes (see src/modeler/Recipe.ts). A run that
 *  requests one of these records how every shape was made; every other run records nothing. */
export const SCRIPT_OUTPUT_RECIPE_FORMATS = ['fcstd', 'ifc', 'scad']

/** Does any requested output path ask for a format that reads recipes? A model wildcard counts,
 *  because it resolves to every model format. Lives here so the Runner can decide without
 *  loading src/modeler/Recipe.ts. */
export function outputsNeedRecipes(outputs: readonly string[] | null | undefined): boolean
{
    return (outputs ?? []).some(path =>
    {
        const segments = String(path).split('?')[0].split('/');
        if (!segments.includes('model')) return false;
        const format = segments[segments.length - 1];
        return format === '*' || SCRIPT_OUTPUT_RECIPE_FORMATS.includes(format);
    });
}
export const SCRIPT_OUTPUT_METRIC_FORMATS = ['json','xlsx'] // see types: ScriptOutputMetricFormat
export const METRIC_DEFAULT_ICON = 'gauge' // default icon for metrics without an explicit icon set (Lucide icon name)
export const SCRIPT_OUTPUT_TABLE_FORMATS = ['json','xlsx','html'] // see types: ScriptOutputTableFormat
export const SCRIPT_OUTPUT_DOC_FORMATS = ['json','pdf','svg','svg-pages'] // see types: ScriptOutputDocFormat
/** A pipeline's data as a whole, without an entity name: '<pipeline>/data/json' (its dataset, or all its
 *  tables) and '<pipeline>/data/xlsx' (all its tables in one workbook, a sheet each). See types: ScriptOutputFormatData */
export const SCRIPT_OUTPUT_DATA_FORMATS = ['json','xlsx']
/** The categories without an entity name in their path */
export const SCRIPT_OUTPUT_ENTITYLESS_CATEGORIES = ['model','data']

/** The output path for a script's thumbnail as an SVG line drawing (see
 *  exporters/SVGExporter.ts) — for headless consumers that want the drawing itself. The app
 *  no longer stores these: its previews are PNGs rendered from the run's GLB by the viewer
 *  (packages/ui model-viewer's renderModelThumbnail). */
export const THUMBNAIL_OUTPUT_PATH =
    'default/model/svg?thumbnail=1&view=iso&hidden=0&square=1&maxBytes=65536'

export const SCRIPT_OUTPUT_GLTF_OPTIONS_DEFAULT = 
{
    edges: true, // show edges by default in glTF output
    animations: false, // export gltf animations. See Layouter.ts
    // archiyou extra data
    annotations: true,
    metrics: true,
    tables: true, // not too big and often handy
    docs: false, // these can be big 
    scenegraph: false,
} as ExecutionRequestOutputFormatGLTFOptions;

//// DOCS ////

export const DOC_DEFAULT_FONT_FAMILY = 'Outfit'
export const DOC_DEFAULT_SVG_FONT_FAMILY = `'${DOC_DEFAULT_FONT_FAMILY}', sans-serif`

/** Logo placed in the default document titleblock. A root-relative path on the app's
 *  own origin: the editor ships this file (apps/editor/public/img/) and every other
 *  Archiyou surface — login, the configurator attribution — already points here.
 *  Same-origin means no CORS, no proxy hop and no CSP `connect-src` allowance, unlike
 *  the third-party CMS url this used to default to.
 *
 *  It follows that this resolves only where there IS an origin: in the browser. A
 *  node-side run (the /execute API asking for doc outputs) has none, so pass an
 *  absolute `logoUrl` to titleblock() there. */
export const DOC_DEFAULT_LOGO_URL = '/img/archiyou_logo_header.png'
export const DOC_TEXT_HEIGHT_TO_FONT_SIZE_FACTOR = 0.9 // mm/cm/inch text heights are mapped to a slightly smaller typographic font-size so visible glyph height better matches the requested physical size
export const DOC_DIMENSION_LINES_TEXT_HEIGHT = 2.5; // in mm
export const DOC_DIMENSION_LINES_ARROW_SIZE = 1; // in mm, tip to tip
export const DOC_DIMENSION_LINES_LINE_WIDTH = 0.15; // in mm
export const DOC_CONTAINER_TITLE_TEXT_HEIGHT = 6; // in mm
export const DOC_CONTAINER_CAPTION_TEXT_HEIGHT = 3; // in mm
export const DOC_CONTAINER_CAPTION_TEXT_PADDING_FACTOR = 2; // applied to text height
/** Width and height of each page size in millimeters, landscape. ISO (A0-A7), then the US
 *  sizes: Letter/Legal/Tabloid, ANSI A-E and ARCH A-E1, which are defined in inches. */
const inchPage = (w:number, h:number) => ({ w: toMM(w, 'inch'), h: toMM(h, 'inch') });
export const PAGE_SIZE_TO_WIDTH_HEIGHT_MM:Record<PageSize, { w:number, h:number }> = {
    A0: { w : 1189, h:841 },
    A1: { w : 841, h:594  },
    A2: { w : 594, h:420  },
    A3: { w : 420, h:297  },
    A4: { w : 297, h:210  },
    A5: { w : 210, h:148  },
    A6: { w : 148 , h:105  },
    A7: { w : 105, h:74  },
    Letter: inchPage(11, 8.5),
    Legal: inchPage(14, 8.5),
    Tabloid: inchPage(17, 11),
    ANSI_A: inchPage(11, 8.5),
    ANSI_B: inchPage(17, 11),
    ANSI_C: inchPage(22, 17),
    ANSI_D: inchPage(34, 22),
    ANSI_E: inchPage(44, 34),
    ARCH_A: inchPage(12, 9),
    ARCH_B: inchPage(18, 12),
    ARCH_C: inchPage(24, 18),
    ARCH_D: inchPage(36, 24),
    ARCH_E: inchPage(48, 36),
    ARCH_E1: inchPage(42, 30),
}

/** How a table writes model values when it is on no document (see Document.resolveUnitSystem()) */
export const DOC_UNIT_SYSTEM_DEFAULT:UnitSystem = 'metric';

//// GLTF ANIMATIONS ////

export const GLTF_ANIMATION_DURATION = 1.0; // in s
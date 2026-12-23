// timberwall
// Timber frame wall with its layers and screws: the component timber_frame_wall of MAKE_DATABASE

$PARAMS.define('WIDTH', 'number', { label: "Width", group: "main", units: "mm", order: 0, default: 3000, minimum: 1000, maximum: 12000, multipleOf: 1 });
$PARAMS.define('HEIGHT', 'number', { label: "Height", group: "main", units: "mm", order: 1, default: 2700, minimum: 1000, maximum: 4000, multipleOf: 1 });
$PARAMS.define('DEPTH', 'options', { label: "Depth", group: "main", order: 2, default: 235, options: [120, 140, 184, 235] });
$PARAMS.define('INSULATION', 'options', { label: "Insulation", group: "layers", order: 3, default: "woodwool", options: ["none", "glasswool", "woodwool", "hempflax"] });
$PARAMS.define('SHEATHING', 'options', { label: "Sheathing (outside)", group: "layers", order: 4, default: "esb15", options: ["none", "woodfiber16", "esb15", "woodfiber100"] });
$PARAMS.define('MEMBRANE', 'options', { label: "Vapour control (inside)", group: "layers", order: 5, default: "none", options: ["none", "vapor_control"] });
$PARAMS.define('LINING', 'options', { label: "Lining (inside)", group: "layers", order: 6, default: "plasterboard12.5", options: ["none", "plasterboard12.5"] });
$PARAMS.define('TOP_CONNECT', 'boolean', { label: "Double Top", group: "main", order: 7, default: true });
// the openings (windows, doors): a list of them, each from the start of the wall (left) and its
// bottom (sill). make.wall merges openings close together and snaps a low one to the bottom plate
$PARAMS.defineObject('Opening', {
    name:   'text',                                                              // the row label
    left:   { type: 'number', label: 'From left', min: 0,   max: 12000, step: 1, default: 1000, units: 'mm' },
    sill:   { type: 'number', label: 'Sill',      min: 0,   max: 3000, step: 1, default: 500,  units: 'mm' },
    width:  { type: 'number', label: 'Width',     min: 300, max: 3000, step: 1, default: 600,  units: 'mm' },
    height: { type: 'number', label: 'Height',    min: 300, max: 3000, step: 1, default: 1000, units: 'mm' },
});
$PARAMS.define('OPENINGS', 'list', { of: 'Opening', label: 'Openings', group: 'openings', order: 8, default: [] });
$PARAMS.define('ROOF_HEIGHT', 'number', { label: "Ridge height", group: "roof", units: "mm", order: 13, default: 0, minimum: 0, maximum: 4000, multipleOf: 1 });
$PARAMS.define('ROOF_RIDGE_CENTER', 'number', { label: "Ridge at %", group: "roof", order: 14, default: 0, minimum: 0, maximum: 100, multipleOf: 1 });
// the eaves: as high at the end of the wall as at its start (HEIGHT), or with a height of their own
$PARAMS.define('EAVES_SAME', 'boolean', { label: "Same eaves height at both ends", group: "roof", order: 15, default: true });
$PARAMS.define('EAVES_END_HEIGHT', 'number', { label: "Eaves height at the end", group: "roof", units: "mm", order: 16, default: 2700, minimum: 1000, maximum: 4000, multipleOf: 1 });
$PARAMS.define('FASTENERS', 'boolean', { label: "Show fasteners", group: "layers", order: 17, default: false });

//// SETTINGS ////

STUD_THICKNESS = 38;
EAVES_END = $EAVES_SAME ? $HEIGHT : $EAVES_END_HEIGHT; // height at the end of the wall; HEIGHT is at its start
GRID = 600;                      // studs center to center
// the component this wall is, when it runs none of its presets (below): it draws and adds all of
// it (its work below, WORK), and publishes its parts per preset when a version is published or
// shared. Counted in m2, as long and high as its params say (with two eaves heights: their average;
// its end studs stand half outside it)
make.component('timber_frame_wall', { unit: 'm2', size: { length: $WIDTH, height: ($HEIGHT + EAVES_END)/2 } });

// The layers, by the product of the core sheet they are. Everything else about them (thickness,
// λ, density, CO2, price) comes from the sheet through the product's material.
SHEATHINGS = {
    woodfiber16: { product: 'woodfiber-sheathing-16-tg4-635x2510', thickness: 16, board: [2510, 635] },
    // worked as the wood fiber board it replaces (its block has no ESB): not as the gypsum, a board too
    esb15: { product: 'esb-15-tg4-675x2580', thickness: 15, board: [2580, 675], recipe: 'woodfiber-sheathing-16-tg4-635x2510' },
    // an insulating board outside the frame (Rc 8): tongue and groove, so its seams are not taped,
    // and screwed through into the studs (100 mm in)
    woodfiber100: { product: 'woodfiber-sarking-100', thickness: 100, board: [1780, 600], taped: false,
        screw: { product: 'screw-stainless-8x200', pitch: 200, label: 'insulating board on the frame' } },
};
MEMBRANES = { vapor_control: { product: 'vapor-control-1500x50000', thickness: 0.2 } };
LININGS = { 'plasterboard12.5': { product: 'plasterboard-12.5-1200', thickness: 12.5 } };
// the mat for the cavity, by its depth where known: cut at an angle (a gable), a piece can look thinner
WOODWOOL_MATS = { 120: 'woodfiber-flex-120', 140: 'woodfiber-flex-140', 184: 'woodfiber-flex-200', 235: 'woodfiber-flex-240' };
INSULATION_PRODUCTS = { woodwool: WOODWOOL_MATS[$DEPTH] ?? 'WOODFIBER-FLEX', hempflax: 'HEMP', glasswool: 'GLASSWOOL-ROLL' };

// The screws: what goes where, as the block of timber_frame_wall describes it
SCREWS = {
    frame: { product: 'screw-stainless-6x100', pattern: 'end', count: 2, label: 'plates on the studs', per: 'length' }, // 2 through a plate into each stud end: as many as studs
    header: { product: 'screw-stainless-6x100', pitch: 300, label: 'flat plate on the header' },                     // the plate on top of a header, down into it
    double: { product: 'screw-stainless-5x60', pitch: 400, label: 'double top plate', per: 'length' },               // the double top plate: 60 mm, so it stays in the plate below
    sheathing: { product: 'screw-stainless-4.5x50', pitch: 150, label: 'sheathing on the frame' },                   // the outside board on studs and plates
    lining: { product: 'screw-galvanized-4x40', pitch: 200, label: 'lining on the frame' },                   // gypsum: about 12 a m2
};
TAPE = 'tape-universal-60';

//// VARIANTS ////
// The variants of this component, each a component of the core sheet: a preset with what makes
// it this variant (its layers; the reference size is the defaults, 3000 x 2700), and the component
// it is. A run with these values is that component, whatever its size (make.component()); the
// components' rows are made from these by running the script per preset (archiyou components).

$PARAMS.preset('standard', { DEPTH: 235, INSULATION: 'woodwool', SHEATHING: 'woodfiber16', LINING: 'plasterboard12.5' },
    { component: 'timber_frame_wall', label: 'Timber frame wall 235, wood fiber' });
$PARAMS.preset('esb', { DEPTH: 235, INSULATION: 'woodwool', SHEATHING: 'esb15', LINING: 'plasterboard12.5' },
    { component: 'timber_frame_wall_esb', label: 'Timber frame wall 235, wood fiber, ESB', variantOf: 'timber_frame_wall' });
$PARAMS.preset('140', { DEPTH: 140, INSULATION: 'woodwool', SHEATHING: 'woodfiber16', LINING: 'plasterboard12.5' },
    { component: 'timber_frame_wall_140', label: 'Timber frame wall 140, wood fiber', variantOf: 'timber_frame_wall' });
// by insulation, as the house configurator offers it (Rc in m2K/W, estimated: wood wool between
// studs every 600, the boards on them): none (a shed, unheated: no lining either), Rc 3 below the
// minimum for a new home (a garden room, a studio), Rc 5 above it (4.7 for a wall), Rc 8 with an
// insulating board outside
$PARAMS.preset('none', { DEPTH: 120, INSULATION: 'none', SHEATHING: 'woodfiber16', LINING: 'none' },
    { component: 'timber_frame_wall_none', label: 'Timber frame wall, not insulated (SLS 120)', variantOf: 'timber_frame_wall' });
$PARAMS.preset('rc3', { DEPTH: 120, INSULATION: 'woodwool', SHEATHING: 'woodfiber16', LINING: 'plasterboard12.5' },
    { component: 'timber_frame_wall_rc3', label: 'Timber frame wall Rc 3 (SLS 120, wood fiber)', variantOf: 'timber_frame_wall' });
$PARAMS.preset('rc5', { DEPTH: 235, INSULATION: 'woodwool', SHEATHING: 'woodfiber16', LINING: 'plasterboard12.5' },
    { component: 'timber_frame_wall_rc5', label: 'Timber frame wall Rc 5 (SLS 235, wood fiber)', variantOf: 'timber_frame_wall' });
$PARAMS.preset('rc8', { DEPTH: 235, INSULATION: 'woodwool', SHEATHING: 'woodfiber100', LINING: 'plasterboard12.5' },
    { component: 'timber_frame_wall_rc8', label: 'Timber frame wall Rc 8 (SLS 235, wood fiber 100 outside)', variantOf: 'timber_frame_wall' });

//// PARAM DYNAMICS ////

// a wall with a sloped top (a gable, or eaves of two heights) has no double top plate: it would run
// straight across the slope
SLOPED = $ROOF_HEIGHT > 0 || EAVES_END !== $HEIGHT;
$PARAMS.TOP_CONNECT.enableIf(!SLOPED);
$PARAMS.EAVES_END_HEIGHT.visibleIf(!$EAVES_SAME);

///// CALCULATED PARAMS ////

// with a ridge: from the eaves at the start, over the ridge, to the eaves at the end; without one a
// single slope between two eaves heights
ridge = { height: $ROOF_HEIGHT, center: $ROOF_RIDGE_CENTER/100, ...(SLOPED ? { endHeight: EAVES_END } : {}) };
TOP_DOUBLE = $TOP_CONNECT && !SLOPED;                   // only on a wall that is level at the top
FRAME_HEIGHT = $HEIGHT - TOP_DOUBLE*STUD_THICKNESS;     // make.wall's height; the double top plate goes on top

//// WALL FRAME ////

// Interactive dim lines
line([0,0,0],[$WIDTH,0,0])
    .hide()
    .dim( { offset: 600 })
        .bindParam('WIDTH');

// the eaves heights where the wall has eaves: a ridge at its start or its end (at 0 or 100 %, a
// single slope) stands there instead, as high as the whole wall
RIDGE_AT_START = $ROOF_HEIGHT > 0 && $ROOF_RIDGE_CENTER <= 0;
RIDGE_AT_END = $ROOF_HEIGHT > 0 && $ROOF_RIDGE_CENTER >= 100;

if(!RIDGE_AT_END)
{
    line([$WIDTH,0,0],[$WIDTH,0,EAVES_END])
        .hide()
        .dim( { offset: 600 })
        .bindParam($EAVES_SAME ? 'HEIGHT' : 'EAVES_END_HEIGHT');
}

if((!$EAVES_SAME || RIDGE_AT_END) && !RIDGE_AT_START)
{
    line([0,0,0],[0,0,$HEIGHT])
        .hide()
        .dim( { offset: -600 })
        .bindParam('HEIGHT');
}

wall = modeler.make.wall(
                $WIDTH,
                FRAME_HEIGHT,
                $DEPTH,
                STUD_THICKNESS,
                GRID,
                $OPENINGS,
                ridge
);

wall.openingDiagrams.hide();
wall.diagram.hide();
if($INSULATION == 'none'){ wall.insulation.hide () };

// the openings as the wall made them, by their extent: merged when close together, snapped to the
// bottom plate when low (sill under 3 stud thicknesses), fitted to the studs. The boards are cut there
openingBoxes = wall.openingDiagrams.all().map(o => o.bbox());

// make extra connecting top-plate
topDouble = null;
if(TOP_DOUBLE)
{
    topDouble = boxbetween([0,-$DEPTH/2,0],[$WIDTH,$DEPTH/2, STUD_THICKNESS])
            .move(0,0,$HEIGHT-STUD_THICKNESS)
            .color('green')
            .name('topdouble');
    wall.plates.add(topDouble);
}

// every member of the frame, and the ones lying flat and standing up
horizontals = collection(wall.plates, wall.openingFramesHorizontals);
headers = collection(wall.openingHeaders);  // over the openings: timber on edge, flush with the outside (a double one with both sides)
verticals = collection(wall.studs, wall.cripplesTop, wall.cripplesBottom, wall.openingFramesVerticals, wall.openingKingStuds, wall.openingJackStuds);
frame = collection(horizontals, headers, verticals);

//// LAYERS ////
// Panels over the whole wall, the shape of its elevation (with its gable or slope, if any),
// without the opening. Outside is -y, inside +y.

/** A panel of the wall's elevation, `thickness` thick, from y = `at` towards `side` (-1 out, 1 in) */
function panel(thickness, at, side)
{
    // sloped: the outline make.wall made
    const outline = SLOPED
        ? wall.diagram.first().vertices().toArray().map(v => [v.x, at, v.z])
        : [[0, at, 0], [$WIDTH, at, 0], [$WIDTH, at, $HEIGHT], [0, at, $HEIGHT]];
    const p = modeler.polygon(outline).extrude(thickness, [0, side, 0]);
    openingBoxes.forEach(b => p.subtract(boxbetween([b.minX(), at - 1000, b.minZ()], [b.maxX(), at + 1000, b.maxZ()]).tmp()));
    return p;
}

sheathingSpec = SHEATHINGS[$SHEATHING];
membraneSpec = MEMBRANES[$MEMBRANE];
liningSpec = LININGS[$LINING];

sheathing = sheathingSpec ? panel(sheathingSpec.thickness, -$DEPTH/2, -1).name('sheathing') : null;
membrane = membraneSpec ? panel(membraneSpec.thickness, $DEPTH/2, 1).name('membrane').opacity(0.5) : null;
lining = liningSpec ? panel(liningSpec.thickness, $DEPTH/2 + (membraneSpec?.thickness ?? 0), 1).name('lining') : null;

//// SCREWS ////
// Drawn as a circle on the face each goes in at and a line along its length (make.fasten); only
// shown with FASTENERS, as they make the model busy. Shown or not, they are counted in the parts.

screws = [
    make.fasten(horizontals, verticals, { ...SCREWS.frame, show: $FASTENERS }),
    // a header: through the king studs into its ends, and the flat plate on it down into it
    ...(headers.length ? [
        make.fasten(headers, collection(wall.openingKingStuds, wall.studs), { ...SCREWS.frame, label: 'header between the king studs', show: $FASTENERS }),
        make.fasten(wall.openingFramesHorizontals, headers, { ...SCREWS.header, show: $FASTENERS }),
    ] : []),
    topDouble ? make.fasten(topDouble, wall.plates.filter(p => p !== topDouble), { ...SCREWS.double, show: $FASTENERS }) : null,
    // the boards on the studs (as many as the wall is large) and on the plates (as long as it is)
    ...[[sheathing, { ...SCREWS.sheathing, ...(sheathingSpec?.screw ?? {}) }], [lining, SCREWS.lining]].filter(([board]) => board).flatMap(([board, spec]) => [
        make.fasten(board, verticals, { ...spec, show: $FASTENERS }),
        make.fasten(board, collection(horizontals, headers), { ...spec, per: 'length', show: $FASTENERS }),
    ]),
].filter(Boolean);

//// CAM PIPELINE ////

function docPipeline()
{
    dimLevels = [
        { axis :'y', at: 0.1, minDistance: 3, offset: 100, showLine: false }, // cutline slightly above stud
        { axis :'x', at: 0.05, minDistance: 3, offset: 200, showLine: false }
    ];

    // through each opening: up along its side, and across at half its height
    openingBoxes.forEach(b =>
    {
        dimLevels.push( { axis: 'x', at: b.minX()+STUD_THICKNESS, align: false, offset: 0, minDistance: STUD_THICKNESS+2, showLine: false })
        dimLevels.push( { axis: 'y', at: (b.minZ()+b.maxZ())/2, align: false, offset: 0, minDistance:STUD_THICKNESS+2, showLine: false })
    });

    // A sloped wall: a level up the wall measures to the top of the drawing, so above the slope it
    // gives the air up to the ridge and a plate cut at an angle as a size; one across an opening
    // runs on into the slope where the wall is lower than it. Its sizes as lines of their own
    // instead: the eaves at the start (the end has its own, above), the whole wall to its top,
    // and each opening its width, its height and its sill. The level along the bottom stays
    if(SLOPED)
    {
        dimLevels = dimLevels.slice(0, 1);
        const top = Math.round(wall.bbox().maxZ());
        // the eaves at the start, when the params do not draw them there (see WALL FRAME)
        if($EAVES_SAME && !RIDGE_AT_START && !RIDGE_AT_END){ line([0,0,0],[0,0,$HEIGHT]).hide().dim({ offset: -600 }); }
        line([0,0,0],[0,0,top]).hide().dim({ offset: -1100 });
        openingBoxes.forEach(b =>
        {
            const x = (b.minX() + b.maxX())/2;
            line([b.minX(),0,(b.minZ() + b.maxZ())/2],[b.maxX(),0,(b.minZ() + b.maxZ())/2]).hide().dim({ offset: 0 });
            line([x,0,b.minZ()],[x,0,b.maxZ()]).hide().dim({ offset: 0 });
            if(b.minZ() > 3*STUD_THICKNESS){ line([x,0,0],[x,0,b.minZ()]).hide().dim({ offset: 0 }); }
        });
    }
    // every part of the wall once, lettered, the letters on the parts: the plan has the list,
    // and the elevation the letters of what it draws (made here: it reads the make database).
    // A part in more than one size (the studs and cripples under a slope) is one line, with its
    // sizes, and so are the left and right studs of the openings
    wall.openingKingStuds.forEach(s => s.name('openingKingStud'));
    wall.openingJackStuds.forEach(s => s.name('openingJackStud'));
    wall.plates.filter(s => /^topPlate(Left|Right)$/.test(s.name() ?? '')).forEach(s => s.name('topPlate'));
    parts = make.parts();
    parts.list({ collapse: 1 });

    // the frame with its double top plate, which is not one of the wall's own shapes
    layout = collection(...[wall, topDouble].filter(Boolean)).elevation('front')
            .moveTo(0,0,0) // center on origin
            // align at x-axis: by the height it has (with a gable or slope above the eaves), so
            // the levels through the openings cut them at their own height
            .move($WIDTH/2, wall.bbox().maxZ()/2)
            .autoDim({ levels: dimLevels, });

    wall.insulation.hide();
    iso = wall.iso([1,-1,1], { dims: false, labels: false });

    return { layout, iso }
}

//// SPEC DOC ////

spec = doc
    .create('spec')
    .pipeline(docPipeline)
    .page('main')
    .size('A4')
    .padding('1cm')
    .titleblock(
      { title: 'Framed wall', designer: 'traditional',
          description: 'A timber frame wall: studs, plates, insulation and boards.',
          designLicense: 'public', manualLicense: 'CC-BY-NC' })
    .view('elevation')
    .autoScale()
    .shapes('layout')
    .pivot('topleft')
    .position(0.0,1.0)
    .width(0.7) // the isometry is to its right
    .height(0.62)
    .table('parts list', { title: 'Parts' })
    .position(0.05, 0)
    .pivot(0,0)
    .width(0.7)
    .height(0.36)
    .view('iso')
    .shapes('iso')
    .width(0.25)
    .height(0.4)
    .pivot('topright')
    .position(1,1)


//// PRODUCTS ////
// What the parts are, as products of the make database (MAKE_DATABASE). A model using this wall
// has them as its parts (make.parts()); $component('timberwall').parts() reads them as published.
// The wall draws all of its layers and screws; the work on each product comes from its recipe in
// the make database (fetch, cut, position, ...), and what depends on its use is added below (WORK).

// finger-jointed only where longer than SLS comes. A wall of another size has a stud every GRID
// (as many as it is long) and two or three plates (as many as it has elements): `per`
// (short pieces cut at an angle under a slope measure a little thicker than they are)
verticals.product(['SLS', 'SLS-FINGERJOINTED'], { label: 'studs and plates', per: 'length', ...(SLOPED ? { tolerance: 8 } : {}) });
horizontals.product(['SLS', 'SLS-FINGERJOINTED'], { label: 'studs and plates', per: 'element' });
if(headers.length) { headers.product(['SLS', 'SLS-FINGERJOINTED'], { label: 'headers', per: 'element' }); }
if(INSULATION_PRODUCTS[$INSULATION])
{
    // by a group, a mat of 240 fills a cavity of 235
    wall.insulation.product(INSULATION_PRODUCTS[$INSULATION], { tolerance: 5, label: 'insulation between the studs' });
}
if(sheathing) { sheathing.product(sheathingSpec.product, { label: 'sheathing', recipe: sheathingSpec.recipe }); }
if(membrane) { membrane.product(membraneSpec.product, { label: 'vapor control membrane' }); }
if(lining)
{
    lining.product(liningSpec.product, { label: 'lining' });
    lining.material(lining.material()?.name ?? 'plasterboard', { color: '#4a4a4a', texture: false });   // plain dark grey
}

// Tape: the seams of the outside boards (lying, in rows) taped in the workshop, and the edges
// of the element sealed on site
wallAreaM2 = ((SLOPED ? wall.diagram.first().area() : $WIDTH*$HEIGHT) - openingBoxes.reduce((sum, b) => sum + (b.maxX() - b.minX())*(b.maxZ() - b.minZ()), 0)) * 1e-6;
if(sheathing)
{
    const [boardLength, boardHeight] = sheathingSpec.board;
    const rows = Math.ceil(Math.max($HEIGHT, EAVES_END) / boardHeight);
    const seams = sheathingSpec.taped === false ? 0 : (rows - 1) * $WIDTH + rows * (Math.ceil($WIDTH / boardLength) - 1) * boardHeight;
    const edges = 2 * $WIDTH + $HEIGHT + EAVES_END;
    make.add(TAPE, { length: (seams + edges) / 1000 }, { label: seams ? 'board seams and element edges' : 'element edges' });
    if(seams) { make.add('tape', { length: seams / 1000 }, { label: 'board seams' }); }
    make.add('seal_joints', { length: edges / 1000 }, { label: 'element edges' });
}

//// WORK ////
// What the recipes of the products do not say, because it depends on how they are used here

// the stud positions marked out on the plates
make.add('mark_out', { length: wall.plates.reduce((sum, plate) => sum + plate.bbox().maxSize(), 0) / 1000 }, { label: 'stud positions on the plates', per: 'length' });
// the ESB boards filled at their joints, as the make database had it for timber_frame_wall_esb (to check)
if($SHEATHING === 'esb15') { make.add('fill_joints', { area: wallAreaM2 }, { label: 'ESB joints' }); }
// the work on the element as a whole: squared, handled and mounted as one (once per element,
// whatever its size), finished on site
make.add('square_up', { pcs: 1 }, { label: 'element', per: 'element' });
make.add('handle', { pcs: 1 }, { label: 'element', per: 'element' });
make.add('install_wall', { pcs: 1 }, { label: 'element', per: 'element' });
make.add('finish_on_site', { area: wallAreaM2 }, { label: 'element' });

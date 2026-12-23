// artcrate
// Crate that can be customized to exactly fit your artworks for perfect shipping

$PARAMS.define('WIDTH', 'number', { label: "Width", units: "cm", order: 0, default: 50, minimum: 30, maximum: 70, multipleOf: 1 });
$PARAMS.define('DEPTH', 'number', { label: "Depth", units: "cm", order: 0, default: 100, minimum: 20, maximum: 300, multipleOf: 1 });
$PARAMS.define('HEIGHT', 'number', { label: "Height", units: "cm", order: 0, default: 50, minimum: 20, maximum: 100, multipleOf: 1 });
$PARAMS.define('BOARD_THICKNESS', 'number', { label: "Board Thickness", units: "mm", order: 0, default: 8, minimum: 5, maximum: 18, multipleOf: 1 });
$PARAMS.define('LAT_WIDTH', 'number', { label: "Lat Width", units: "mm", order: 0, default: 36, minimum: 30, maximum: 50, multipleOf: 1 });
$PARAMS.define('LAT_HEIGHT', 'number', { label: "Lat Height", units: "mm", order: 0, default: 18, minimum: 18, maximum: 30, multipleOf: 1 });

// Archiyou 0.5
// given size parameters for size of inside

units('mm');

const WIDTH = $WIDTH*10; // to mm
const DEPTH = $DEPTH*10;
const HEIGHT = $HEIGHT*10;

const LAT_WIDTH = $LAT_WIDTH;
const LAT_HEIGHT = $LAT_HEIGHT;
const PLATE_THICKNESS = $BOARD_THICKNESS;

const DEPTH_OUTSIDE = DEPTH + 2 * (LAT_HEIGHT+PLATE_THICKNESS)
const HEIGHT_OUTSIDE = HEIGHT + LAT_HEIGHT + PLATE_THICKNESS

const BOARD_STOCK_WIDTH = 1220;
const BOARD_STOCK_HEIGHT = 2440;

layer('bottom').color('blue');


bottomPlate = boxbetween([0,0,0],[WIDTH, DEPTH_OUTSIDE, PLATE_THICKNESS])
            .moveZ(LAT_HEIGHT);

bottomLatLeft = boxbetween([0,0,0], [LAT_WIDTH, DEPTH_OUTSIDE, LAT_HEIGHT]);
bottomLatRight = boxbetween([WIDTH,0,0], [WIDTH-LAT_WIDTH, DEPTH_OUTSIDE, LAT_HEIGHT]);
bottom = layer('bottom').shapes();

line([WIDTH/2,0,-500], [WIDTH/2,0,500]).color('yellow').hide();

const BOTTOM_INSIDE_Z = LAT_HEIGHT + PLATE_THICKNESS;

layer('sidefront').color('purple');
sideFrontPlate = boxbetween([0,0,0], [WIDTH, PLATE_THICKNESS, HEIGHT])
    .move(0,LAT_HEIGHT,BOTTOM_INSIDE_Z)
sideFrontLatLeft = boxbetween([0,0,0], [LAT_WIDTH, LAT_HEIGHT, HEIGHT])
    .move(0,0,BOTTOM_INSIDE_Z);
sideFrontLatRight = sideFrontLatLeft.copy().mirror([WIDTH/2]);

sideFrontLatBottom = boxbetween([LAT_WIDTH,0,0],[WIDTH-LAT_WIDTH, LAT_HEIGHT, LAT_WIDTH])
    .move(0,0,BOTTOM_INSIDE_Z);
sideFrontLatTop = sideFrontLatBottom.copy().mirror([0,0,HEIGHT/2+BOTTOM_INSIDE_Z]);

sideFront = layer('sidefront').shapes();


layer('sideback');
sideBack = sideFront.copy().mirror([0,DEPTH_OUTSIDE/2,0]);


layer('sideleft').color('green');
sideLeftPlate = boxbetween([0,0,0],
    [-PLATE_THICKNESS, DEPTH_OUTSIDE, HEIGHT_OUTSIDE])
sideLeftLat = boxbetween([0,0,0],
    [-LAT_HEIGHT, DEPTH_OUTSIDE, LAT_WIDTH])
    .move(-PLATE_THICKNESS,0,HEIGHT_OUTSIDE-LAT_WIDTH);
sideLeft = layerShapes();

layer('sideright').color('orange');
sideRight = sideLeft.copy().mirror([WIDTH/2])

layer('lit')

const SIDE_OFFSET = PLATE_THICKNESS+LAT_HEIGHT;
lit = boxbetween([-SIDE_OFFSET,0,0],
                [ WIDTH+SIDE_OFFSET, DEPTH_OUTSIDE, PLATE_THICKNESS])
        .moveZ(HEIGHT_OUTSIDE).color('red')
        .hide();

//// NAMES ////

bottomPlate.name('bottom board');
[bottomLatLeft, bottomLatRight].forEach(l => l.name('bottom lath'));
// the back and the right are copies: in the same order as what they were copied from
sideFrontNames = ['end board', 'upright', 'upright', 'lath', 'lath'];
[sideFront, sideBack].forEach(s => s.toArray().forEach((part, i) => part.name(sideFrontNames[i])));
[sideLeft, sideRight].forEach(s => s.toArray().forEach((part, i) => part.name(i === 0 ? 'side board' : 'side lath')));
lit.name('lid');

crate = all();



//// INTERACTIVE ANNOTATIONS ////

contentBox = boxbetween(
        sideFrontPlate.select('V||backbottomleft'),
        sideFrontPlate.select('V||backtopleft').copy().move(WIDTH, DEPTH)
    ).hide();

contentBox.select('E||frontbottom')
    .dimension({ offset: -200 })
    .param('WIDTH', (v) => v/10);

contentBox.select('E||leftbottom')
    .dimension({ offset: -200 })
    .param('DEPTH', (v) => v/10);

contentBox.select('E||frontright')
    .dimension({ offset: 200 })
    .param('HEIGHT', (v) => v/10);



//// CALCULATIONS AND TABLES ////

PLATE_COST = 20;
WOOD_COST_PER_M = 4;
woodLength =
        2 * bottomLatLeft.bbox().depth() +
        4 * HEIGHT +
        4 * sideFrontLatBottom.bbox().width() +
        2 * sideLeftLat.bbox().depth();

// estimation of number of plates used
numPlatesUsed = Math.ceil(box(WIDTH, DEPTH, HEIGHT).hide().area()*1.1 / (BOARD_STOCK_WIDTH * BOARD_STOCK_HEIGHT));

materialCostEst = roundTo(numPlatesUsed*PLATE_COST+woodLength/1000*WOOD_COST_PER_M,2);
calc.metric('material cost EST', materialCostEst, { 'unit': 'EUR' })

calc.table('materials',
    [
        ['wood',`${LAT_WIDTH}x${LAT_HEIGHT}`, 'length', woodLength/1000, 'm', roundTo(woodLength/1000*WOOD_COST_PER_M,2)],
        ['multiplex','1220x2440', 'pieces', numPlatesUsed, 'pieces', numPlatesUsed*PLATE_COST],
        ['','', '', '', 'TOTAL', materialCostEst]
    ],
    ['material','dimensions in mm', 'quantity', 'amount', 'unit', '~ cost EUR']);


//// SPEC DOCUMENT ////

// The page every design has: the plan with its elevations folded out around it, an isometry with
// the letters of the parts, the list of those parts, and a title block saying what it is
$pipeline('spec', () =>
{
    // closed, with its lid; in the model that is hidden, to see inside
    const lid = lit.copy().show();
    const solids = collection(...crate.toArray().filter(s => s !== lit && s.isSolid?.()), lid);
    parts = make.parts(solids);
    parts.list(); // the table 'parts list', and the letters on the parts

    // the same crate taken apart: the bottom stays, the sides and the lid move away from it
    const APART = 250;
    const apart = [[bottom, [0, 0, 0]], [sideFront, [0, -APART, 0]], [sideBack, [0, APART, 0]], [sideLeft, [-APART, 0, 0]], [sideRight, [APART, 0, 0]]]
        .map(([side, by]) => side.copy().move(...by));
    const exploded = collection(...apart, lid.copy().moveZ(APART)).solids();

    // one of each part from its largest side, standing in a row with its sizes
    let x = 0;
    const flat = collection(...[
        [bottomPlate, 'top'],
        [sideFrontPlate, 'front'],
        [sideLeftPlate, 'right', 90],
        [lit.copy().tmp().show(), 'top'],
    ].flatMap(([part, side, turn = 0]) =>
    {
        const drawing = part.elevation(side, { dims: false, labels: false }).rotateZ(turn);
        const box = drawing.bbox();
        const [width, height] = [box.width(), box.depth()];
        drawing.move(x - box.minX(), -box.minY());
        const sizes = [line([x, 0, 0], [x + width, 0, 0]).hide(), line([x, 0, 0], [x, height, 0]).hide()];
        sizes[0].dim({ offsetVec: [0, -1, 0] });
        sizes[1].dim({ offsetVec: [-1, 0, 0], offset: 75 });
        x += width + 250;
        return [drawing, ...sizes];
    }));

    return {
        views: make.foldoutView(solids, { views: ['front', 'right'] }),
        iso: solids.iso([-1,-1,1], { dims: false }),
        exploded: exploded.iso([-1,-1,1], { dims: false }),
        flat,
    };
});

docs.create('spec')
    .pipeline('spec')
    .page('spec')
    .size('A4')
    .orientation('landscape')
    .padding('1cm')
    .titleblock({
        title: 'Art crate',
        description: 'A shipping crate made to fit one artwork: boards on a frame of laths.',
        designer: 'Wim Janssen',
    })
    .view('views')
    .shapes('views')
    .pivot('topleft')
    .position(0, 1)
    .width(0.58)
    .height(0.56)
    .view('iso')
    .shapes('iso')
    .pivot('topright')
    .position(1, 1)
    .width(0.4)
    .height(0.56)
    .table('parts list', { title: 'Parts' })
    .pivot('bottomleft')
    .position(0, 0.04)
    .width(0.74)
    .height(0.38)
    .text('In memory of Pieter Kemink (1952-2024)', { size: '2.8mm' })
    .pivot('bottomleft')
    .position(0, 0)
    .page('boards')
    .size('A4')
    .orientation('landscape')
    .padding('1cm')
    .titleblock({ title: 'Art crate', designer: 'Wim Janssen' })
    .view('exploded')
    .shapes('exploded')
    .pivot('topright')
    .position(1, 1)
    .width(0.4)
    .height(0.6)
    .view('flat')
    .shapes('flat')
    .pivot('topleft')
    .position(0, 1)
    .width(0.56)
    .height(0.6)
    .table('materials', { title: 'Materials' })
    .pivot('bottomleft')
    .position(0, 0)
    .width(0.74)
    .height(0.3);

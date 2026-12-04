// ur_floor
// Timber storey floor of SLS joists (38 mm wide) with a deck of boards, as a component:
// the floor lies with its left, front and bottom corner at the origin, the joists span along x (WIDTH)

$PARAMS.define('WIDTH', 'number', { label: 'Width (span)', units: 'mm', order: 0, default: 5000, minimum: 1000, maximum: 7000, multipleOf: 1 });
$PARAMS.define('DEPTH', 'number', { label: 'Depth', units: 'mm', order: 1, default: 2400, minimum: 500, maximum: 12000, multipleOf: 1 });
$PARAMS.define('BEAM_CTC', 'options', { label: 'Joist distance (CTC)', units: 'mm', order: 2, default: '400', options: ['300', '400', '600'] });
$PARAMS.define('BEAM_AUTO', 'boolean', { label: 'Joist section auto', order: 3, default: true });
$PARAMS.define('BEAM_HEIGHT', 'options', { label: 'Joist height (SLS 38x..)', units: 'mm', order: 4, default: '235', options: ['89', '120', '140', '184', '235', '285'] });
$PARAMS.define('JOIST_HEADER', 'boolean', { label: 'With joist header', order: 5, default: true });
$PARAMS.define('HIDE_BOARDS', 'boolean', { label: 'Hide boards', order: 6, default: false });

// PARAMS
WIDTH = $WIDTH;
DEPTH = $DEPTH;
BEAM_CTC = Number($BEAM_CTC);

// the component it is: an element of a storey floor, published per m2, as wide and deep as its params say
make.component('upper_floor', { unit: 'm2', size: { length: Math.max(WIDTH, DEPTH), height: Math.min(WIDTH, DEPTH) } });

// PARAMS BEHAVIOUR
// Joist height is chosen by hand only when not auto
$PARAMS.BEAM_HEIGHT.enableIf(!$BEAM_AUTO);

// MATERIAL SETTINGS
/*
    SLS (Scandinavian/Canadian standard sizes, planed, rounded edges): always 38 mm wide,
    heights 89, 120, 140, 184, 235 and 285 mm, graded C24.
    C24 properties: NEN-EN 338 (fm,k 24 N/mm2, E0,mean 11 kN/mm2, mean density 420 kg/m3)
    beam formulas: https://engineering.purdue.edu/~ce474/Docs/DA6-BeamFormulas.pdf
    inertia formulas: https://www.structuralbasics.com/moment-of-inertia-formulas/
*/
SLS_WIDTH = 38;
SLS_HEIGHTS = [89, 120, 140, 184, 235, 285];

WOOD_DENSITY = 420; // C24 in kg/m3
BOARD_DENSITY = 600; // ESB / OSB in kg/m3
BOARD_THICKNESS = 18;
DECK_BOARD = { product: 'esb-18-tg4-675x2580', size: [675, 2580] }; // tongue and groove, on top and underneath

WOOD_ELASTIC_MODULUS = 11; // kN/mm2 = 11000 MPa (C24)
WOOD_BENDING_STRENGTH = 24; // fm,k in N/mm2 (C24)
WOOD_KMOD = 0.8; // medium-term load, service class 1 (heated inside)
WOOD_SAFETY_FACTOR = 1.3; // gamma M, solid timber

LOADS_FINISH_PER_M2 = 500; // N/m2: floor and ceiling finishes (example)
LOADS_VARIABLE_PER_M2 = 1750; // N/m2: residential floors, NEN-EN 1991-1-1 NB category A
LOADS_PERMANENT_SAFETY_FACTOR = 1.35;
LOADS_VARIABLE_SAFETY_FACTOR = 1.5;
DEFLECTION_LIMIT = 250; // span / 250 under G + Q

// CALCULATION JOIST SECTION
SPAN = WIDTH - $JOIST_HEADER*SLS_WIDTH*2; // with joist headers the joists are a bit shorter

// the checks of a joist of height h: line loads (N/m), moment, bending stress and deflection
function joistChecks(h, span, ctc)
{
    const I = SLS_WIDTH*Math.pow(h, 3)/12; // mm4
    const gj = Math.round(SLS_WIDTH*h*WOOD_DENSITY*1e-6)*10; // N/m
    const gb = Math.round(BOARD_THICKNESS*ctc*BOARD_DENSITY*1e-6)*10; // N/m
    const gf = Math.round(LOADS_FINISH_PER_M2*ctc/1000); // N/m
    const G = gj + gb + gf;
    const Q = LOADS_VARIABLE_PER_M2*ctc/1000;
    const F = G + Q;
    const Fd = LOADS_PERMANENT_SAFETY_FACTOR*G + LOADS_VARIABLE_SAFETY_FACTOR*Q;
    const Md = Fd*Math.pow(span/1000, 2)/8; // Nm
    const sigma = 6*Md*1e3/(SLS_WIDTH*h*h); // N/mm2
    const fmd = WOOD_KMOD*WOOD_BENDING_STRENGTH/WOOD_SAFETY_FACTOR; // N/mm2
    const defl = 5*F*Math.pow(span, 4)/(384*WOOD_ELASTIC_MODULUS*1e6*I); // mm
    return { h, I, gj, gb, gf, G, Q, F, Fd, Md, sigma, fmd, defl,
                ok: sigma <= fmd && defl <= span/DEFLECTION_LIMIT };
}

// auto: the lowest SLS joist that holds, else the highest with a warning
BEAM_WIDTH = SLS_WIDTH;
BEAM_HEIGHT = $BEAM_AUTO
    ? (SLS_HEIGHTS.find(h => joistChecks(h, SPAN, BEAM_CTC).ok) ?? SLS_HEIGHTS[SLS_HEIGHTS.length-1])
    : Number($BEAM_HEIGHT);
check = joistChecks(BEAM_HEIGHT, SPAN, BEAM_CTC);
if(!check.ok)
{
    print(`WARNING: joists 38x${BEAM_HEIGHT} at ${BEAM_CTC} mm do not hold over ${SPAN} mm: support the span or lower the CTC`);
}

// INTERACTIVE DIMENSIONS //
// off: their dimension lines also show up in the drawings of the doc pipeline
/*
line([0,0,0],[WIDTH,0,0])
    .hide()
    .dim({ offset: 600 })
    .bindParam('WIDTH');

line([0,0,0],[0,DEPTH,0])
    .hide()
    .dim({ offset: 600 })
    .bindParam('DEPTH');
*/

//// MODEL ////

layer('joists').color('red');

beamStartX = $JOIST_HEADER*BEAM_WIDTH;

// joists every CTC from the front, and one at the back if there is room for it
numBeams = Math.floor((DEPTH-BEAM_WIDTH)/BEAM_CTC) + 1;
beamYs = Array.from({ length: numBeams }, (n, i) => i*BEAM_CTC);
if((DEPTH-BEAM_WIDTH) - beamYs[beamYs.length-1] >= BEAM_WIDTH)
{
    beamYs.push(DEPTH-BEAM_WIDTH);
}
numBeams = beamYs.length;

joists = collection(beamYs.map((y, i) =>
    boxbetween([beamStartX, y, 0], [beamStartX + SPAN, y + BEAM_WIDTH, BEAM_HEIGHT])
        .name('joist' + i)
));

if($JOIST_HEADER)
{
    joistHeaderLeft = boxbetween([0,0,0], [BEAM_WIDTH, DEPTH, BEAM_HEIGHT])
                    .color('blue');
    joistHeaderRight = joistHeaderLeft.copy()
                    .moveX(WIDTH-BEAM_WIDTH)
                    .name('joistHeaderRight')
                    .color('blue');
}

layer('boards').color('yellow');

boards = boxbetween([0,0,BEAM_HEIGHT], [WIDTH, DEPTH, BEAM_HEIGHT+BOARD_THICKNESS])
                .name('boards');

if($HIDE_BOARDS){ boards.hide() };

// insulation between the joists, as deep as they are: in layers of batts, at most 240 thick
layer('insulation').color('#f2b8c6');
INSULATION_LAYERS = Math.ceil(BEAM_HEIGHT/240);
insulation = collection(beamYs.slice(1)
    .map((y, i) => [beamYs[i] + BEAM_WIDTH, y])
    .filter(([y0, y1]) => y1 - y0 > 1)
    .flatMap(([y0, y1], i) => Array.from({ length: INSULATION_LAYERS }, (n, l) =>
        boxbetween([beamStartX, y0, l*BEAM_HEIGHT/INSULATION_LAYERS], [beamStartX + SPAN, y1, (l + 1)*BEAM_HEIGHT/INSULATION_LAYERS])
            .name(`insulation${i}_${l}`))));

// the frame for the drawings: the deck would cover the joists
frame = layer('joists').shapes();

//// TABLES ////
baseCalculationColumns = ['part', 'property', 'symbol', 'value', 'unit']
baseCalculationRows = [
    ['joist', 'height', 'hj', hj = BEAM_HEIGHT, 'mm'],
    ['joist', 'width', 'wj', wj = BEAM_WIDTH, 'mm'],
    ['joist', 'span', 'l', SPAN, 'mm'],
    ['joist', 'distance ctc', 'ctc', BEAM_CTC, 'mm'],
    ['joist', 'density', 'dj', WOOD_DENSITY, 'kg/m3'  ],
    ['joist', 'moment of inertia', 'I = wj * hj^3 / 12 ', I = Math.round(check.I), 'mm4'  ],
    ['joist', 'joist mass per m floorspan',
        `mj = wj*hj*10^-6*1m*dj
=${BEAM_HEIGHT}mm*${BEAM_WIDTH}mm*10^-6*1m*${WOOD_DENSITY}kg/m3`,
        mj = Math.round(BEAM_HEIGHT*BEAM_WIDTH*WOOD_DENSITY * 1e-6), 'kg/m'],
    ['joist', 'joist weight per m floorspan', 'gj ~= mj * 10',
            gj = check.gj, 'N/m'],
    ['boards', 'thickness', 'hb', BOARD_THICKNESS, 'mm'],
    ['boards', 'width', 'wb', BEAM_CTC, 'mm'],
    ['boards', 'density', 'ρb', BOARD_DENSITY, 'kg/m3'  ],
    ['boards', 'board mass per m floorspan',
        `mb = hb*wb*db
=${BOARD_THICKNESS}mm*${BEAM_CTC}mm*10^-6*1m*${BOARD_DENSITY}`,
        mb = Math.round(BOARD_THICKNESS*BEAM_CTC*BOARD_DENSITY * 1e-6), 'kg/m'],
    ['boards', 'board weight per m floorspan',
        `gb ~= mb * 10`,
        gb = check.gb, 'N/m'],
]

calc.table('part properties', baseCalculationRows, baseCalculationColumns)


// joists and joist headers
totalMass = roundTo(layer('joists').shapes().volume()*1e-9*WOOD_DENSITY
                + boards.volume()*1e-9*BOARD_DENSITY,
                2)
// Linear load on 1m of support
totalLiveLoad = (DEPTH*SPAN*1e-6)*LOADS_VARIABLE_PER_M2; // in N
totalDeadLoad = totalMass*10; // in N (kg ~ N * 10)
supportLineLoad = Math.round((totalLiveLoad + totalDeadLoad)*0.5 / (DEPTH/1000)); // N / m

loadColumns = ['load', 'calculation', 'value', 'unit', 'notes']
loadRows = [
    ['LOADS', '', '', '', ''],
    ['extra floor weight finish per m', `gf = G fl * ctc = ${LOADS_FINISH_PER_M2} N/m2 * ${BEAM_CTC/1000} m`, gf = check.gf, 'N/m', 'floor or ceiling finishes (example)'],
    ['total dead weight per m span', `G = gj + gb + gf = ${gj} + ${gb} + ${gf}`, G = check.G, 'N/m', ''],
    ['live load', `Q = ${LOADS_VARIABLE_PER_M2} N/m2 * ctc = ${LOADS_VARIABLE_PER_M2} N/m2 * ${BEAM_CTC/1000}m`,
        Q = check.Q, 'N/m', `${LOADS_VARIABLE_PER_M2} N/m2: residential floor (NEN-EN 1991-1-1 NB). Check local one.`],
    ['LOAD COMBINATIONS', '', '', '', ''],
    ['Please use load combinations and factors of your local building code', '','', '',''],
    ['characteristic', `F = G + Q = ${G} + ${Q}`, F = check.F, 'N/m', 'for the deflection'],
    ['design', `Fd = ${LOADS_PERMANENT_SAFETY_FACTOR}*G + ${LOADS_VARIABLE_SAFETY_FACTOR}*Q`, Fd = roundTo(check.Fd,0), 'N/m', 'for the strength'],
    ['CONSTRUCTION UNDER LOAD', '', '', '', ''],
    ['max joist moment under design load (center)', `M max = 1/8*(Fd*span^2)
= 1/8*(${Fd} N/m * ${SPAN/1000}m^2)`,
                Mmax = roundTo(check.Md,0), 'Nm', 'See basic beam formulas under uniformly distributed load'],
    [ 'max joist bending stress', `sigma max = 6*M max/ wj*hj^2
= 6 * ${Mmax} Nm * 10^3 / ${wj}mm * ${hj}mm^2`,
            Tm = roundTo(check.sigma,2), 'MPa', 'MPa = 1x10^3kN/m2 (1Pa = 1 N/m2)'],
    [ 'design bending strength', `fm,d = kmod * fm,k / gamma M = ${WOOD_KMOD} * ${WOOD_BENDING_STRENGTH} / ${WOOD_SAFETY_FACTOR}`,
        fmd = roundTo(check.fmd,2), 'MPa', 'C24, medium-term load, service class 1'],
    [ 'joist stress versus strength', 'sigma perc = sigma max / fm,d', tensionPerc = Math.round(Tm/fmd*100), '%', 'at most 100%'],
    [ 'joist max deflection (at center)', `delta max = 5/384 * F * span^4 / E * I = 5/384 * ${F} N/m * ${SPAN/1000} m^4 / ${WOOD_ELASTIC_MODULUS*1e6} N/mm2 * ${I}`,
            defl = roundTo(check.defl,2), 'mm', `at most span/${DEFLECTION_LIMIT} = ${roundTo(SPAN/DEFLECTION_LIMIT,1)} mm`
    ],
    [ 'floor total mass', '', totalMass, 'kg', `joists and boards (${BOARD_THICKNESS}mm)`],
    [ 'support load 1m', '', supportLineLoad, 'N/m', ''],
]

calc.table('loads and calculations', loadRows, loadColumns)

// Parts

section = `${BEAM_WIDTH}x${BEAM_HEIGHT}`;

partRows = [
    [ 'joist','C24 SLS timber',section, SPAN, numBeams]
];

if($JOIST_HEADER)
{
    partRows.push(
        ['joist header', 'C24 SLS timber', section, DEPTH, 2]
    )
}
partRows.push(
    ['boards', 'ESB/OSB', `${BOARD_THICKNESS}mm`, '', `~${roundTo(WIDTH*DEPTH*1e-6,1)} m2`]
)


calc.table('parts', partRows,
[ 'part', 'material', 'section', 'length', 'quantity'])



//// METRICS ////

calc.metric('Beam height', BEAM_HEIGHT, { icon: 'selection', unit: 'mm' } )
calc.metric('Beam width', BEAM_WIDTH, { icon: 'selection', unit: 'mm' })
calc.metric('Joist max deflection', defl, { icon: 'ruler', unit: 'mm' })
calc.metric('Total mass', Math.round(totalMass), { icon: 'weight', unit: 'kg' })
calc.metricsToTable();

//// DOC PIPELINE ///

DRAWING_SCALES = [1/20, 1/25, 1/50, 1/100]; // the largest that fits the page

function docPipeline()
{
    const iso = frame.iso();
    const top = frame.elevation('top');
    const plan = top.bbox();
    const x0 = plan.min().x;
    const y0 = plan.min().y;

    // overall sizes
    plan.left().dim({ offset: 900 });
    plan.back().dim({ offset: 300 });
    // joist and header sections along the span, joist and gap sizes along the depth
    top.autoDim({ levels: [{ axis: 'x', at: 0.9, offset: 300 },
                           { axis: 'y', at: 0.01, offset: 300 }
                    ] })

    // center lines of the joists, a bit past the frame
    const centerLines = collection(beamYs.map((y, i) =>
        line([x0 - 150, y0 + y + BEAM_WIDTH/2], [x0 + WIDTH + 150, y0 + y + BEAM_WIDTH/2])
            .dashed()
            .color('grey')
            .name('centerLine' + i)
    ));
    // center to center of the joists
    const ctcLines = collection(beamYs.slice(1).map((y, i) =>
        line([x0, y0 + beamYs[i] + BEAM_WIDTH/2], [x0, y0 + y + BEAM_WIDTH/2])
    ));
    ctcLines.forEach(l => l.dim({ offset: -500 }));
    /*
    // what the parts are, on the center lines in the field (a leader makes the drawing too wide for 1:20)
    //centerLines.at(Math.min(1, centerLines.length-1))
        .label(`joists SLS ${BEAM_WIDTH}x${BEAM_HEIGHT} C24, ctc ${BEAM_CTC}, l = ${SPAN}`);
    if($JOIST_HEADER && centerLines.length > 2)
    {
        centerLines.at(-2)
            .label(`joist headers left and right SLS ${BEAM_WIDTH}x${BEAM_HEIGHT} C24, l = ${DEPTH}`);
    }
    */
    top.add(centerLines, ctcLines);

    return { iso, top }
}

// docPipeline(); // DEBUG

doc
    .create('plan')
    .pipeline(docPipeline)
    .page('spec')
    .size('A4')
    .titleblock({ title: 'Timber Floor', designer: 'Archiyou' } )
    .view('top', { caption: 'Top view' })
    .autoScale()
    .shapes('top')
    .pivot('topleft')
    .position(0, 1)
    .width(1)
    .height(0.8)
    /*.view('iso', { caption: 'Isometric' })
    .shapes('iso')
    .pivot(0,0)
    .position(0, 0)
    .width(0.3)
    .height(0.35) */
    .text('Parts', { size: '6mm' })
    .pivot(0,1)
    .position(0, 0.18)
    .table('parts', { fontsize: 7 })
    .pivot(0,1)
    .position(0, 0.12)
    .width(0.35)
    .height(0.2)


//// PRODUCTS ////
// What the parts are, as products of the make database (MAKE_DATABASE). A model using this floor
// has them as its parts (make.parts()); a model that takes this component reads them as published.
// The work on each product comes from its recipe in the make database (fetch, cut, position, ...);
// what depends on its use here is added below (WORK).

// finger-jointed only where longer than SLS comes
layer('joists').shapes().product(['SLS', 'SLS-FINGERJOINTED'], { label: 'joists and joist headers' });
boards.product(DECK_BOARD.product, { label: 'deck' });
// a batt of 240 fills a bay of 235, two of 140 one of 285
insulation.product('WOODFIBER-FLEX', { tolerance: 10, label: 'insulation between the joists' });

// What the model does not show: the boards on the underside (the ceiling), laid as the deck; the
// tape on the deck's board joints and around the element; the screws
deck = boardLayer(WIDTH, DEPTH, DECK_BOARD.size);
make.add(DECK_BOARD.product, { pcs: deck.pcs, area: deck.area, cut_length: deck.cut_length }, { label: 'ceiling' });
PERIMETER = 2*(WIDTH + DEPTH)/1000;
make.add('tape-universal-60', { length: deck.seams + PERIMETER }, { label: 'deck board joints, and around the element' });
make.add('tape', { length: deck.seams }, { label: 'deck board joints' });
make.add('seal_joints', { length: PERIMETER }, { label: 'around the element' });
make.add('screw-galvanized-6x100', { pcs: 3*2*numBeams }, { label: '3 per joist end' });
make.add('screw-galvanized-4.5x50', { pcs: Math.ceil(2*12*deck.area) }, { label: 'deck and ceiling: 12 per m2' });

//// WORK ////
// What the recipes of the products do not say, because it depends on how they are used here: the
// joist positions marked out on the headers, and the work on the element as a whole (squared,
// handled and installed as one, once per element, whatever its size), finished on site
make.add('mark_out', { length: 2*DEPTH/1000 }, { label: 'joist positions on the headers' });
make.add('square_up', { pcs: 1 }, { label: 'element', per: 'element' });
make.add('handle', { pcs: 1 }, { label: 'element', per: 'element' });
make.add('install_upper_floor', { pcs: 1 }, { label: 'element', per: 'element' });
make.add('finish_on_site', { area: WIDTH*DEPTH*1e-6 }, { label: 'element' });

/** A layer of boards (size: [width, length] in mm) over the floor, laid in rows across the joists
 *  as the deck: how many, their area, what is sawn (the last row ripped, each row cut to length)
 *  and the length of the joints between them (m) */
function boardLayer(width, depth, [boardWidth, boardLength])
{
    const rows = Math.ceil(depth/boardWidth);
    const perRow = Math.ceil(width/boardLength);
    const ripped = (depth % boardWidth) ? width : 0;
    const crossCut = (width % boardLength) ? rows*boardWidth : 0;
    return { pcs: rows*perRow, area: width*depth*1e-6, cut_length: (ripped + crossCut)/1000,
             seams: ((rows - 1)*width + rows*(perRow - 1)*boardWidth)/1000 };
}

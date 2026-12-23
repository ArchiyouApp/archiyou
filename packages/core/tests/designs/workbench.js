// Workbench by Waldmiller and Howell

$PARAMS.define('LENGTH', 'number', { label: "Length", units: "mm", order: 0, default: 1000, minimum: 600, maximum: 2440, multipleOf: 1 });
$PARAMS.define('DEPTH', 'number', { label: "Depth", units: "mm", order: 0, default: 610, minimum: 400, maximum: 1220, multipleOf: 1 });
$PARAMS.define('HEIGHT', 'number', { label: "Height", units: "mm", order: 0, default: 840, minimum: 500, maximum: 1000, multipleOf: 1 });
$PARAMS.define('BEAM_WIDTH', 'number', { label: "Beam Width", units: "mm", order: 0, default: 89, minimum: 30, maximum: 140, multipleOf: 1 });
$PARAMS.define('BEAM_THICKNESS', 'number', { label: "Beam Thickness", units: "mm", order: 0, default: 38, minimum: 22, maximum: 50, multipleOf: 1 });
$PARAMS.define('BOARD_THICKNESS', 'number', { label: "Board thickness", units: "mm", order: 0, default: 18, minimum: 10, maximum: 22, multipleOf: 1 });

// Archiyou 0.5
/*
    Parametric worktable
    Original design by Bob Waldmiller and Russ Erb
    of Experimental Aircraft Association
    see: https://www.eaa.org/eaa/aircraft-building/builderresources/while-youre-building/building-articles/tools-and-workshop/worktables

*/

//// PARAMS ////

LENGTH = $LENGTH; // 60 inch in original
DEPTH = $DEPTH; // 24 inch in original
HEIGHT = $HEIGHT; // with table top plate - 33 inch in original

BEAM_WIDTH = $BEAM_WIDTH; // originally for 2x4" beam
BEAM_THICKNESS = $BEAM_THICKNESS;
BOARD_THICKNESS = $BOARD_THICKNESS;

SHELF_HEIGHT = 300;  // includes plate thickness

//// SETTINGS ////

TABELTOP_BEAM_SPACING_TARGET = 381; // original 15 inch spacing

//// MODEL ////

layer('top').color('green');

tableTopLatBeamFront = boxbetween([0,0,0],[LENGTH, BEAM_THICKNESS, BEAM_WIDTH])
                        .name('top length');
tableTopLatBeamBack = tableTopLatBeamFront.copy().moveY(DEPTH-1*BEAM_THICKNESS).name('top length')
tableTopLatBeamLeft = boxbetween([0,BEAM_THICKNESS,0],[BEAM_THICKNESS, DEPTH-1*BEAM_THICKNESS, BEAM_WIDTH])
                        .name('top depth');
tableTopLatBeamRight = tableTopLatBeamLeft.copy().move(LENGTH-BEAM_THICKNESS).name('top depth')

tableTopNumBetweenBeams = Math.round((LENGTH-2*BEAM_THICKNESS)/TABELTOP_BEAM_SPACING_TARGET);
tableTopBetweenBeamsSpacing = (LENGTH-2*BEAM_THICKNESS)/tableTopNumBetweenBeams;
tableTopBetweenBeams = collection().name('top laterals');

new Array(tableTopNumBetweenBeams - 1).fill().forEach((n,i) =>
    tableTopBetweenBeams.add(tableTopLatBeamLeft.copy().move((tableTopBetweenBeamsSpacing)*(i+1)+BEAM_THICKNESS/2)))


tabletop = layer('top')
            .shapes()
            .moveZ(HEIGHT-BOARD_THICKNESS-BEAM_WIDTH)

layer('legs').color('red');

legMain = boxbetween([0,0,0], [BEAM_WIDTH, BEAM_THICKNESS, HEIGHT-BOARD_THICKNESS])
            .move(BEAM_THICKNESS, BEAM_THICKNESS)
            .name('leg long')
legMid = boxbetween([BEAM_THICKNESS, 0, SHELF_HEIGHT-BOARD_THICKNESS],
                    [BEAM_THICKNESS+BEAM_WIDTH, BEAM_THICKNESS, HEIGHT-BOARD_THICKNESS-BEAM_WIDTH])
            .name('leg mid')
legBottom = boxbetween([BEAM_THICKNESS, 0, 0],
                         [BEAM_THICKNESS+BEAM_WIDTH, BEAM_THICKNESS, SHELF_HEIGHT-BOARD_THICKNESS-BEAM_WIDTH])
                        .name('leg bottom');

legLeftFront = collection(legMain,legMid,legBottom);
legRightFront = legLeftFront.copy().move(LENGTH-BEAM_WIDTH-BEAM_THICKNESS*2)
legLeftBack = legLeftFront.copy().mirrorY((DEPTH)/2).color('red'); // BUG: Color not from layer
legRightBack = legLeftBack.copy().move(LENGTH-BEAM_WIDTH-BEAM_THICKNESS*2).color('red'); // BUG: Clone after mirror

layer('laterals').color('purple');

lateralLengthFront = boxbetween( legBottom.select('V||topleftfront'),
            legBottom.select('V||topleftfront').copy().tmp().move(LENGTH-BEAM_THICKNESS*2, BEAM_THICKNESS, BEAM_WIDTH))
            .name('along length')

lateralLengthBack = lateralLengthFront.copy().moveY(DEPTH-BEAM_THICKNESS).name('along length')

lateralDepthLeft = boxbetween(
                    [0, 0, 0],
                    [BEAM_THICKNESS, DEPTH - 2*BEAM_THICKNESS, BEAM_WIDTH]
                    ).move(BEAM_WIDTH+BEAM_THICKNESS, BEAM_THICKNESS, SHELF_HEIGHT-BOARD_THICKNESS-BEAM_WIDTH)
                    .name('along depth')

lateralDepthRight = lateralDepthLeft.copy().move(LENGTH - 2*BEAM_WIDTH - 3*BEAM_THICKNESS).name('along depth')

allBeams = all(); // Keep that for later

layer('boards').color('blue');

tableTopBoard = boxbetween([0,0,0],[LENGTH, DEPTH, BOARD_THICKNESS])
                    .moveZ(HEIGHT-BOARD_THICKNESS)
                    .name('board top')

bottomBoard = boxbetween(
                    lateralDepthLeft.select('V||frontlefttop').copy().tmp().moveY(-BEAM_THICKNESS),
                    lateralDepthRight.select('V||backrighttop').copy().tmp().moveY(BEAM_THICKNESS).moveZ(BOARD_THICKNESS))
                    .name('board bottom');


//// METRICS ////

// Basic material cost calculation for consumers
SLS_WOOD_EUR_PER_M3 = 500; // high estimate based on prices in EUR for consumers
BOARD_EUR_PER_M3 = 20*10; // again high estimate

calc.metric('material cost est', Math.round(allBeams.volume()*1e-9*SLS_WOOD_EUR_PER_M3
                            + layer('boards').shapes().volume()*1e-9*BOARD_EUR_PER_M3),
                            { icon: 'currency-eur', unit : 'EUR' } );

//// SPEC DOCUMENT ////

// The page every design has: the plan with its elevations folded out around it, an isometry with
// the letters of the parts, the list of those parts, and a title block saying what it is
$pipeline('spec', () =>
{
    const solids = all().onlyVisible().solids();
    parts = make.parts(solids);
    parts.list(); // the table 'parts list', and the letters on the parts

    // one of each part from its largest side, standing in a row with its sizes
    let x = 0;
    const flat = collection(...[
        [tabletop, 'top'],
        [layer('laterals').shapes().solids(), 'top'],
        [legLeftFront, 'front'],
    ].flatMap(([part, side, turn = 0]) =>
    {
        const drawing = part.elevation(side, { dims: false, labels: false }).rotateZ(turn);
        const box = drawing.bbox();
        const [width, height] = [box.width(), box.depth()];
        drawing.move(x - box.minX(), -box.minY());
        const sizes = [line([x, 0, 0], [x + width, 0, 0]).hide(), line([x, 0, 0], [x, height, 0]).hide()];
        sizes[0].dim({ offsetVec: [0, -1, 0] });
        sizes[1].dim({ offsetVec: [-1, 0, 0], offset: 120 });
        x += width + 400;
        return [drawing, ...sizes];
    }));

    return {
        views: make.foldoutView(solids, { views: ['front', 'right'] }),
        iso: solids.iso([-1,-1,1], { dims: false }),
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
        title: 'Workbench',
        description: 'A strong bench of 2x4s and two boards, after the EAA worktables.',
        designer: 'Waldmiller & Erb', designLicense: 'CC0', manualLicense: 'CC0',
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
    .position(0, 0)
    .width(0.74)
    .height(0.41)
    .page('frames')
    .size('A4')
    .orientation('landscape')
    .padding('1cm')
    .titleblock({ title: 'Workbench', designer: 'Waldmiller & Erb', designLicense: 'CC0', manualLicense: 'CC0' })
    .view('flat')
    .shapes('flat')
    .pivot('topleft')
    .position(0, 1)
    .width(1)
    .height(0.6);

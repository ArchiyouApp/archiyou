// gardenchair
// KAK triangular garden chair

$PARAMS.define('WIDTH', 'number', { label: "Width", units: "mm", order: 0, default: 525, minimum: 400, maximum: 1200, multipleOf: 1 });
$PARAMS.define('BEAM_WIDTH', 'number', { label: "Beam Width", order: 0, default: 90, minimum: 60, maximum: 120, multipleOf: 1 });
$PARAMS.define('BEAM_THICKNESS', 'number', { label: "Beam Thickness", units: "mm", order: 0, default: 13, minimum: 13, maximum: 40, multipleOf: 1 });

// Archiyou 0.3

//// SETTINGS ////

WIDTH = $WIDTH

BEAM_WIDTH = $BEAM_WIDTH;
BEAM_THICKNESS = $BEAM_THICKNESS;

BASE_DEPTH = 690; // depth of chair from base, without last support beam
BASE_HEIGHT = 350;

SEATING_ANGLE = 3;
SEATING_ANGLE_BACK = 18;
SEATING_DEPTH = 500;
SEATING_DEPTH_OVERHANG = 150;
SEATING_BACK_LENGTH = 450;

SEAT_PLANK_OVERHANG = BEAM_THICKNESS;
SEAT_PLANK_SPACING = 5;
BACK_SIZE = 300

BEAM_DEPTH_FROM_FLOOR = 15;
FRONT_BEAM_START_FROM_SEAT_BOTTOM = BEAM_THICKNESS;

layer('diagram').color('blue');

// Seating angles

diagramBaseLine = polyline(
        [0,0,BASE_HEIGHT],
        [0,0,0],
        [0,BASE_DEPTH,0]
)
diagramBaseFrontLine = diagramBaseLine.edges()[0];
diagramBaseBottomLine = diagramBaseLine.edges()[1];

diagramSeatLines = sketch('right')
                        .moveTo(0,BASE_HEIGHT)
                        .lineTo(`${SEATING_DEPTH-SEATING_DEPTH_OVERHANG}<-${SEATING_ANGLE}`)
                        .lineTo(`${SEATING_BACK_LENGTH}<<${90-SEATING_ANGLE_BACK}`)
                        .end();

diagramSeatBaseLine = diagramSeatLines.edges()[0];
diagramBackLine = diagramSeatLines.edges()[1];

diagramBackSupportLine = line(
                                diagramBackLine.middle(),
                                diagramBaseLine.edges().at(1).end()
                        );

diagramSeatLine = diagramSeatBaseLine.copy()
        .extendTo(diagramBackSupportLine.color('red'))
        .extend(SEATING_DEPTH_OVERHANG, 'start')
        .color('yellow') // full extended line

layer('diagram').shapes().hide(); // hide diagram

layer('side').color('green');

sideBackSupportCutoffLine =  diagramBackSupportLine
                                .copy()
                                .move(
                                        diagramBackSupportLine
                                                .direction()
                                                .normalize()
                                                .copy()
                                                .scale(BEAM_WIDTH)
                                                .rotateX(90)
                                ).extend(100, 'end').hide()

sideSeatingBeam = diagramSeatLine.copy().extend(300, 'end')
                .extrude(BEAM_WIDTH, diagramSeatLine.direction().rotateX(-90))
                .cutoffBy(sideBackSupportCutoffLine)

// Curve x planar-Mesh intersection returns nothing for a zero-volume shape,
// so intersect the beam's boundary edges directly and take the lowest hit
sideSeatingBeamBottomHit = sideSeatingBeam.edges().toArray()
                        .map(e => diagramBaseFrontLine.intersections(e))
                        .filter(hits => hits)
                        .flatMap(hits => hits.toArray().map(v => v.hide())) // Vertices where they cross
                        .sort((a,b) => a.z - b.z)[0]

sideSeatingCutoffLine = line(
                        sideSeatingBeam.select('E||front').center(),
                        sideSeatingBeamBottomHit).hide()

sideSeatingBeam.cutoffBy(sideSeatingCutoffLine);
        //.extrude(BEAM_THICKNESS) // wait for extrusion

sideSeatingBeamLongitudinalBeamStart = sideSeatingBeam.select('E||back').select('V||top').tmp()

sideBackBeam = diagramBackLine.copy().extendTo(
                        sideSeatingBeam.select('E||bottom')
                )
                .extrude(BEAM_WIDTH, diagramBackLine.direction().rotateX(-90))
                .cutoffBy(sideSeatingBeam.select('E||bottom'))

sideBackCutoffLine = line(
                        sideBackBeam.select('E||top').middle().copy().moveZ(50),
                        sideBackBeam.select('E||top').middle().copy().moveZ(-1000))
                        .hide();

sideBackBeam.cutoffBy(sideBackCutoffLine);
sideBackSupportBeam = diagramBackSupportLine
                        .copy().extend(400, 'start')
                        .extend(400, 'end')
                        .extrude(BEAM_WIDTH, diagramBackSupportLine.direction().normalize().rotateX(90))
                        .cutoffBy(diagramBackLine)
                        .cutoff('z',0)

// up to the underside of the seat planks, which slopes down to the back
sideLegFrontBack = BASE_HEIGHT - BEAM_WIDTH*Math.tan(toRad(SEATING_ANGLE));
sideLegFront = polyline(
                        [0, 0, 0],
                        [0, BEAM_WIDTH, 0],
                        [0, BEAM_WIDTH, sideLegFrontBack],
                        [0, 0, BASE_HEIGHT],
                        [0, 0, 0]
                ).tmp().toFace()

sideBeamDepth = planebetween(
                        [0,0,BEAM_DEPTH_FROM_FLOOR],
                        [0,1000,BEAM_DEPTH_FROM_FLOOR+BEAM_WIDTH] // whatever size - will be cut of
                )
                .cutoffBy(
                                diagramBackSupportLine
                                .copy().move(
                                        diagramBackSupportLine
                                                .direction()
                                                .normalize()
                                                .scaled(BEAM_WIDTH)
                                                .rotateX(90)
                                ).extend(100, 'end').hide()
                        )

// extrude all parts now
sideSeatingBeam = sideSeatingBeam.hide().extrude(BEAM_THICKNESS, [1,0,0]) // update refs here too
sideBackBeam = sideBackBeam.hide().extrude(BEAM_THICKNESS, [1,0,0])
sideBackSupportBeam = sideBackSupportBeam.hide().extrude(BEAM_THICKNESS, [-1,0,0])
sideBeamDepth = sideBeamDepth.extrude(BEAM_THICKNESS, [1,0,0]);
sideLegFront = sideLegFront.extrude(BEAM_THICKNESS, [-1,0,0]).addToScene();

// intersection() is non-replacing: sideSeatingBeam stays as it is and the shared volume
// comes back as a new Mesh
sideSeatingBeamPadding = sideSeatingBeam.intersection(sideBackBeam) // pad seat beam
sideSeatingBeamPadding.moveX(-BEAM_THICKNESS)
sideBackBeam.moveX(-BEAM_THICKNESS*2);

side = collection(sideSeatingBeam,sideBackBeam,
                sideBackSupportBeam, sideBeamDepth, sideLegFront);

//// LONGITUDINAL BEAMS

layer('longitudinal').color('red')

longBeamFrontStart = sideSeatingCutoffLine.end()
                        .copy().tmp()
                        .moveZ(-FRONT_BEAM_START_FROM_SEAT_BOTTOM-BEAM_WIDTH)

longBeamFront = planebetween(
        longBeamFrontStart,
        longBeamFrontStart.copy().move(0, BEAM_THICKNESS, BEAM_WIDTH)
).extrude(WIDTH-2*BEAM_THICKNESS, [-1,0,0])

// moved a little sideways: it has to cut all the way through the side of the leg
sideLegFront.subtract(longBeamFront.copy().tmp().moveX(1));

longBeamBack = planebetween(
        sideSeatingBeamLongitudinalBeamStart,
        sideSeatingBeamLongitudinalBeamStart
                .copy().move(-WIDTH+2*BEAM_THICKNESS, 0, BEAM_WIDTH)
).rotateX(
        diagramBackSupportLine.direction().angle([0,-1,0])-90+180,
        sideSeatingBeamLongitudinalBeamStart
).extrude(-BEAM_THICKNESS)


sideBackSupportBeam.subtract(longBeamBack.copy().tmp().moveX(1));

//// SEAT ////
layer('seat').color('blue');

totalSeatDepth = SEAT_PLANK_OVERHANG
                        + SEATING_DEPTH;
plankWithSpacing = BEAM_WIDTH+SEAT_PLANK_SPACING;

seatNumPlanks = Math.floor(totalSeatDepth/(plankWithSpacing));
seatPlanks = collection()
new Array(seatNumPlanks).fill()
        .forEach((v,i) => {
                /* WARNING: Using variable without let/const makes it global,
                        so in ShapeCollection the reference is overwritten
                        Was causing bugs in some cases
                */
                // plank = box(WIDTH,BEAM_WIDTH,BEAM_THICKNESS) resulted in bugs
                seatPlanks.add(
                                box(WIDTH,BEAM_WIDTH,BEAM_THICKNESS)
                                .moveY(i*plankWithSpacing)
                        )

        })

mp = point(seatPlanks.bbox().maxX(),seatPlanks.bbox().minY(), seatPlanks.bbox().minZ())
mv = diagramSeatLine
        .copy().tmp()
        .copy().extend(SEAT_PLANK_OVERHANG, 'start')
        .start().toVector().subtract(mp);

seatPlanks
        .move(mv)
       .rotateX(-SEATING_ANGLE, diagramSeatLine.start())
        .moveX(BEAM_THICKNESS)

//// BACK REST ////
backPlanks = collection();
backNumPlanks = Math.ceil(BACK_SIZE/plankWithSpacing)
new Array(backNumPlanks).fill()
        .forEach((v,i) => {
                let plank = box(WIDTH,BEAM_WIDTH,BEAM_THICKNESS)
                        .moveY(i*plankWithSpacing)
                backPlanks.add(plank);
        })

mp = point(backPlanks.bbox().maxX(),backPlanks.bbox().maxY(), backPlanks.bbox().minZ())
diagramBackLineExt = diagramBackLine
        .copy()
        .extend(SEAT_PLANK_OVERHANG, 'end')
        .hide();
mv = diagramBackLineExt.end().toVector().subtract(mp)

backPlanks
        .move(mv)
        .rotateX(90-SEATING_ANGLE-SEATING_ANGLE_BACK, diagramBackLineExt.end())
        .moveX(BEAM_THICKNESS)

//// ASSEMBLY ////

layer('assembly').color('green')

sideRight = side.copy().mirrorX((-WIDTH+2*BEAM_THICKNESS)/2)
        .color('green'); // color not automatically added (BUG)

//// NAMES ////

sideNames = ['seat beam', 'back beam', 'back support', 'depth beam', 'front leg'];
[side, sideRight].forEach(s => s.toArray().forEach((beam, i) => beam.name(sideNames[i])));
sideSeatingBeamPadding.name('seat beam connector');
sideSeatingBeamPadding.copy().mirrorX((-WIDTH+2*BEAM_THICKNESS)/2).name('seat beam connector');
longBeamFront.name('front beam');
longBeamBack.name('back beam across');
seatPlanks.forEach(p => p.name('seat plank'));
backPlanks.forEach(p => p.name('back plank'));

chair = all().onlyVisible().solids();

//// SPEC DOCUMENT ////

// The page every design has: the plan with its elevations folded out around it, an isometry with
// the letters of the parts, the list of those parts, and a title block saying what it is
$pipeline('spec', () =>
{
    const solids = chair;
    parts = make.parts(solids);
    parts.list(); // the table 'parts list', and the letters on the parts

    // one of each part from its largest side, standing in a row with its sizes
    const supportEnds = [diagramBackSupportLine.start(), diagramBackSupportLine.end()];
    const supportAngle = toDeg(Math.atan(Math.abs((supportEnds[1].y - supportEnds[0].y) / (supportEnds[1].z - supportEnds[0].z))));
    let x = 0;
    const flat = collection(...[
        [sideSeatingBeam, 'right', 90 + SEATING_ANGLE],
        [sideBackBeam, 'right', SEATING_ANGLE + SEATING_ANGLE_BACK],
        [sideBackSupportBeam, 'right', -supportAngle],
        [sideBeamDepth, 'right', 90],
        [sideLegFront, 'right'],
        [longBeamFront, 'front', 90],
        [sideSeatingBeamPadding, 'right', 90 + SEATING_ANGLE],
        [seatPlanks.first().copy().tmp().rotateX(SEATING_ANGLE), 'top', 90],
    ].flatMap(([part, side, turn = 0]) =>
    {
        const drawing = part.elevation(side, { dims: false, labels: false }).rotateZ(turn);
        const box = drawing.bbox();
        const [width, height] = [box.width(), box.depth()];
        drawing.move(x - box.minX(), -box.minY());
        const sizes = [line([x, 0, 0], [x + width, 0, 0]).hide(), line([x, 0, 0], [x, height, 0]).hide()];
        sizes[0].dim({ offsetVec: [0, -1, 0] });
        sizes[1].dim({ offsetVec: [-1, 0, 0], offset: 45 });
        x += width + 150;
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
        title: 'Garden chair',
        description: 'A low chair of one size of plank, its sides built from triangles. By KAK.',
        designer: 'KAK', designLicense: 'unknown',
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
    .page('parts')
    .size('A4')
    .orientation('landscape')
    .padding('1cm')
    .titleblock({ title: 'Garden chair', designer: 'KAK', designLicense: 'unknown' })
    .view('flat')
    .shapes('flat')
    .pivot('topleft')
    .position(0, 1)
    .width(1)
    .height(0.65);

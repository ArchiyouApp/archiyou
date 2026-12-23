// kakpinchedstool
// Stool by KAK

$PARAMS.define('HEIGHT', 'number', { label: "Height", units: "mm", order: 0, default: 480, minimum: 300, maximum: 1000, multipleOf: 1 });
$PARAMS.define('DEPTH', 'number', { label: "Depth", units: "mm", order: 0, default: 270, minimum: 200, maximum: 500, multipleOf: 1 });
$PARAMS.define('LEG_WIDTH', 'number', { label: "Leg width", units: "mm", order: 0, default: 45, minimum: 40, maximum: 100, multipleOf: 1 });
$PARAMS.define('LEG_THICKNESS', 'number', { label: "Leg thickness", units: "mm", order: 0, default: 13, minimum: 10, maximum: 25, multipleOf: 1 });

// Archiyou 0.3

STOOL_HEIGHT = $HEIGHT;
BEAM_THICKNESS = $LEG_THICKNESS;
BEAM_WIDTH = $LEG_WIDTH;  // Leg size

STOOL_DEPTH = $DEPTH; // mostly 3*90, but let's make this independant
SEAT_PLANK_SIZE = BEAM_WIDTH*2;
SEAT_FILLET = BEAM_THICKNESS*2;

INSET = 60;  // inset leg from edge top
OUTSET = 6; // outset leg from edge bottom

// Calculated

STOOL_HEIGHT_WITHOUT_SEAT = STOOL_HEIGHT-BEAM_THICKNESS;
BEAM_THICKNESS_HALF = BEAM_THICKNESS/2;

layer('diagram').color('blue');

STOOL_DEPTH_DIAG = STOOL_DEPTH * Math.sqrt(2);

// Interactive dimension lines
line(
    [-STOOL_DEPTH_DIAG/2, 0,0],
    [-STOOL_DEPTH_DIAG/2, 0,STOOL_HEIGHT]
).hide().dimension({ offset: -40 }).bindParam('HEIGHT')


diagramOutline = planebetween(
                    [-STOOL_DEPTH_DIAG/2,0],[STOOL_DEPTH_DIAG/2,STOOL_HEIGHT_WITHOUT_SEAT])
    .rotateX(90, [0,0,0])
    .hide()
    .toMesh()
    .edges();

diagLineLeft = diagramOutline.select('E||left'); // bug in side selector
diagLineLeftTop = diagLineLeft.select('V||top'); // bug in side selector
diagLineLeftBottom = diagLineLeft.select('V||bottom');  // bug in side selector
diagLineCenterBottom = line(diagLineLeftBottom,diagLineLeftBottom.copy().move(STOOL_DEPTH_DIAG))
                            .copy().moveZ(STOOL_HEIGHT/2-BEAM_WIDTH);

diagLineCenterTop = diagLineCenterBottom.copy().moveZ(BEAM_WIDTH)


layer('leg').color('green');

legLineDirect = line(diagLineLeftBottom.copy().move(-OUTSET), diagLineLeftTop.copy().move(INSET)).hide();
legLineBendPoint = diagLineCenterBottom.intersection(legLineDirect).hide(); // two open Curves cross in a Vertex

legLine = polyline([
                    diagLineLeftBottom.copy().tmp().move(-OUTSET).moveY(-BEAM_THICKNESS_HALF),
                    legLineBendPoint,
                    diagLineLeftTop.copy().tmp().move(INSET)
                    ]).hide()

// The leg bends at the middle horizontals: below it leans inwards, so two legs meet at the floor.
// An upper and a lower part, each a face between two points of the line, made into one
legParts = legLine.edges().toArray().map(e =>
{
    const [a, b] = [e.start(), e.end()];
    return polyline(
            [a.x, a.y, a.z],
            [b.x, b.y, b.z],
            [b.x, b.y + BEAM_THICKNESS, b.z],
            [a.x, a.y + BEAM_THICKNESS, a.z],
            [a.x, a.y, a.z]
        ).tmp().toFace()
        .extrude(BEAM_WIDTH, [1,0,0])
        .tmp();
})

leg = legParts[0].union(legParts[1])
        .cutoff('x',-STOOL_DEPTH_DIAG/2)
        .moveY(BEAM_THICKNESS_HALF); // center on diagram

// make sure legs don't overlap when LEG_WIDTH is large
if(leg.bbox().maxX() > -1.5*BEAM_THICKNESS){ leg.cutoff('x', -1.5*BEAM_THICKNESS); }
leg.addToScene().color('green').name('leg');

layer('horizontals').color('red');

legLineCutTop = diagLineCenterTop.intersection(legLineDirect).hide(); // two open Curves cross in a Vertex

horizontalMiddle = polyline(
    legLineBendPoint,
    point(-legLineBendPoint.x, legLineBendPoint.y, legLineBendPoint.z), // Point has no mirrorX()
    point(-legLineCutTop.x, legLineCutTop.y, legLineCutTop.z),
    legLineCutTop
).tmp().toFace()
    .extrude(BEAM_THICKNESS)
    .moveY(BEAM_THICKNESS_HALF) // center on diagram
    .addToScene();

horizontalMiddleCrossed = horizontalMiddle.copy().rotateZ(90);

// Middle horizontal cross slits
horizontalMiddle.subtract(
        box(BEAM_THICKNESS,100,BEAM_WIDTH).moveZ(legLineCutTop.z).hide());
horizontalMiddleCrossed.subtract(
    box(BEAM_THICKNESS,100,BEAM_WIDTH).moveZ(legLineBendPoint.z).rotateZ(90).hide());

// Seat horizontals
horizontalSideEdge = line(legLineBendPoint,legLineCutTop)
                        .align(legLine.end(), 'righttop', 'center');

horizontalSeat = horizontalSideEdge.copy().loft(horizontalSideEdge.copy().mirrorX(0))
                    .extrude(BEAM_THICKNESS)
                    .moveY(-BEAM_THICKNESS_HALF)

horizontalSeatCrossed = horizontalSeat.copy().rotateZ(90);

// Cross laps: both from the middle of the uncut beam
seatBeamMiddle = horizontalSeat.bbox().center().z;
horizontalSeat.subtract(
        box(BEAM_THICKNESS,100,BEAM_WIDTH).moveZ(seatBeamMiddle + BEAM_WIDTH/2)
        .hide());
horizontalSeatCrossed.subtract(
    box(BEAM_THICKNESS,100,BEAM_WIDTH).rotateZ(90).moveZ(seatBeamMiddle - BEAM_WIDTH/2)
    .hide());


// Assemble the parts into stool
layer('assembly').color('green')
legsLeft = collection(leg, leg.copy().mirrorX(0)) // NOTE: still bug with clone - no big improvement anyway
legsRight = legsLeft.copy().rotateZ(180, [0,0,0]);
legsLeftRight = collection(legsLeft, legsRight).color('green');
legsFrontBack = legsLeftRight.copy().rotateZ(90, [0,0,0]).color('green');

layer('seat').color('blue')
/*
    We take a different approach as original KAK design
    - Make leg width (BEAM_WIDTH) leading
    - Set seat plank size BEAM_WIDTH*2
    - make seat size independent - cut of planks at ends if needed
    - TODO: make seat plank size an input too?
*/

seatNumPlanks = Math.ceil(STOOL_DEPTH/SEAT_PLANK_SIZE);
seatPlankCuttedSize = SEAT_PLANK_SIZE - Math.abs(STOOL_DEPTH-seatNumPlanks*SEAT_PLANK_SIZE)/2;

seatPlanks = collection();

curPlankStart = 0;

new Array(seatNumPlanks).fill(null).forEach((n,i,arr) =>
{
    // Need to define new variable here, otherwise it becomes global
    let curPlankSize = (i === 0 || i === (arr.length - 1)) ?
                        seatPlankCuttedSize : SEAT_PLANK_SIZE

    curPlankStart += curPlankSize/2; // move current plank

    seatPlanks.add(
                box(curPlankSize, STOOL_DEPTH, BEAM_THICKNESS)
                  .moveX(curPlankStart))

    curPlankStart += curPlankSize/2; // set cursor for next plank

})

// Fillet first and last plank
// TODO: the mesh kernel has no fillet() on solids yet - left out for now

filletSize = (SEAT_FILLET >= seatPlankCuttedSize)
    ? seatPlankCuttedSize-1 : SEAT_FILLET;

// Rotate seat into place
seatPlanks.moveTo([0,0,STOOL_HEIGHT-BEAM_THICKNESS/2])
    .rotateZ(45)
    ;



//// NAMES ////

[...legsLeftRight.toArray(), ...legsFrontBack.toArray()].forEach(l => l.name('leg'));
[horizontalMiddle, horizontalMiddleCrossed].forEach(h => h.name('horizontal middle'));
[horizontalSeat, horizontalSeatCrossed].forEach(h => h.name('horizontal seat'));
seatPlanks.forEach(p => p.name('seat plank'));

layer('diagram').shapes().hide();

stool = all().onlyVisible().solids();

//// METRICS ////

WOOD_COST_EUR_PER_M3 = 2500; // consumer pricing for small timber
//calc.metric('wood volume', Math.round(stool.volume()/1e6), { 'unit' : 'dm3'});
calc.metric('material cost EST', Math.round(stool.volume()/1e9*WOOD_COST_EUR_PER_M3), { unit: 'EUR' });

//// SPEC DOCUMENT ////

// The page every design has: the plan with its elevations folded out around it, an isometry with
// the letters of the parts, the list of those parts, and a title block saying what it is
$pipeline('spec', () =>
{
    const solids = stool;
    parts = make.parts(solids);
    parts.list(); // the table 'parts list', and the letters on the parts
    // featureAngle: the bend in the legs is only a few degrees

    // one of each part from its largest side, standing in a row with its sizes
    let x = 0;
    const flat = collection(...[
        [leg, 'left'],
        [horizontalMiddle, 'front', 90],
        [horizontalMiddleCrossed, 'right', 90],
        [horizontalSeat, 'front', 90],
        [horizontalSeatCrossed, 'right', 90],
        [seatPlanks.first().copy().tmp().rotateZ(-45), 'top'],
        [seatPlanks.at(Math.min(1, seatPlanks.length - 1)).copy().tmp().rotateZ(-45), 'top'],
    ].flatMap(([part, side, turn = 0]) =>
    {
        const drawing = part.elevation(side, { dims: false, labels: false, featureAngle: 1 }).rotateZ(turn);
        const box = drawing.bbox();
        const [width, height] = [box.width(), box.depth()];
        drawing.move(x - box.minX(), -box.minY());
        const sizes = [line([x, 0, 0], [x + width, 0, 0]).hide(), line([x, 0, 0], [x, height, 0]).hide()];
        sizes[0].dim({ offsetVec: [0, -1, 0] });
        sizes[1].dim({ offsetVec: [-1, 0, 0], offset: 36 });
        x += width + 120;
        return [drawing, ...sizes];
    }));

    return {
        views: make.foldoutView(solids, { views: ['front', 'right'], featureAngle: 1 }),
        iso: solids.iso([-1,-1,1], { dims: false, featureAngle: 1 }),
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
        title: 'Pinched stool',
        description: 'Pairs of legs clamp a cross of beams and meet at the floor. By KAK.',
        designer: 'KAK',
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
    .titleblock({ title: 'Pinched stool', designer: 'KAK' })
    .view('flat')
    .shapes('flat')
    .pivot('topleft')
    .position(0, 1)
    .width(1)
    .height(0.65);

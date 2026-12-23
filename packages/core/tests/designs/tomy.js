/*
  tomy
   A experimental stool made of 4 variable rectangular beams inspired by stereotomy
   Currently only rectangular beams
 */

$PARAMS.define('HEIGHT', 'number', { label: "Height", units: "mm", order: 0, default: 600, minimum: 300, maximum: 1200, multipleOf: 1 });
$PARAMS.define('BEAM_WIDTH', 'number', { label: "Beam size", units: "mm", order: 0, default: 100, minimum: 40, maximum: 150, multipleOf: 1 });
$PARAMS.define('LEG_OFFSET', 'number', { label: "Leg offset", units: "mm", order: 0, default: 60, minimum: 20, maximum: 180, multipleOf: 1 });


HEIGHT =  $HEIGHT;
BEAM_WIDTH = $BEAM_WIDTH;
BEAM_THICKNESS = BEAM_WIDTH;  // only rectangular beam sections 

LEGS_DIAGONAL_OFFSET =  $LEG_OFFSET; // offset along 45 diagonal


//// MODEL ////

layer('legs').color('green');

legTopPlane = rect(BEAM_WIDTH,BEAM_THICKNESS)
    .move(-BEAM_WIDTH/2,-BEAM_THICKNESS/2)
    .moveZ(HEIGHT)

legBottomPlane = legTopPlane.hide()
                    .copy().move(-LEGS_DIAGONAL_OFFSET, -LEGS_DIAGONAL_OFFSET)
                    .moveToZ(0)
                  

leg = legBottomPlane.copy().loft(legTopPlane.hide()).show()

// Leg touch cutoff 
legVec = legTopPlane.center().toVector().subtract(legBottomPlane.center()).setY(0);
legAngleXZ = legVec.angle([0,0,1]) // angle from Z-axis
legTopSize = BEAM_WIDTH / Math.cos(toRad(legAngleXZ));

// We make the beams touch the amount that remains of the top after cutting
legTouchSize = legTopSize / (1+Math.tan(toRad(legAngleXZ)));
legTouchCutOffset = Math.tan(toRad(legAngleXZ))*legTouchSize;

leg.move(legTouchCutOffset,legTouchCutOffset)
    .cutoff('x', 0)
    .cutoff('y', 0)

// Other 3 legs
legFrontRight = leg.copy().mirrorY(0);
legBackRight = legFrontRight.copy().mirrorX(0);
legBackLeft = leg.copy().mirrorX(0);
[leg, legFrontRight, legBackRight, legBackLeft].forEach(l => l.name('leg'));
[leg, legFrontRight, legBackRight, legBackLeft].forEach(l => l.name('leg'));
[leg, legFrontRight, legBackRight, legBackLeft].forEach(l => l.name('leg'));
[leg, legFrontRight, legBackRight, legBackLeft].forEach(l => l.name('leg'));

model = all().onlyVisible().solids();

//// CUTS ////

// All legs come from one beam without changing the saw. With the beam on its front face the ends
// are cut at an angle to its length (miter) and to the table (bevel): nearly the same
miterAngle = roundTo(toDeg(Math.atan(LEGS_DIAGONAL_OFFSET / Math.hypot(LEGS_DIAGONAL_OFFSET, HEIGHT))), 1);
bevelAngle = roundTo(toDeg(Math.atan(LEGS_DIAGONAL_OFFSET / HEIGHT)), 1);
legLength = leg.obbox().maxSize();

//// METRICS ////

calc.metric('top width', Math.round((BEAM_WIDTH - legTouchCutOffset)*2), { unit: 'mm' });
calc.metric('top depth', Math.round((BEAM_THICKNESS - legTouchCutOffset)*2), { unit: 'mm' });

//// SPEC DOCUMENT ////

// The page every design has: the plan with its elevations folded out around it, an isometry with
// the letters of the parts, the list of those parts, and a title block saying what it is
$pipeline('spec', () =>
{
    const solids = model;
    parts = make.parts(solids);
    parts.list(); // the table 'parts list', and the letters on the parts

    // one of each part from its largest side, standing in a row with its sizes
    let x = 0;
    const flat = collection(...[
        [leg.copy().tmp().rotateX(bevelAngle), 'front', miterAngle],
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
        title: 'Tomy',
        description: 'An experimental stool of four leaning beams, inspired by stereotomy.',
        designer: 'Archiyou',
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
    .page('leg')
    .size('A4')
    .orientation('landscape')
    .padding('1cm')
    .titleblock({ title: 'Tomy', designer: 'Archiyou' })
    .view('flat')
    .shapes('flat')
    .pivot('topleft')
    .position(0, 1)
    .width(1)
    .height(0.62)
    .textarea(`All legs come from one beam of ${BEAM_WIDTH}x${BEAM_THICKNESS} mm and around ${Math.ceil(legLength*4.2/100)*100} mm, without changing the saw.
Lay the beam on a miter saw and set the miter to ${miterAngle} and the bevel to ${bevelAngle} degrees.
Cut the end, mark the length and feed the beam on without turning it: every cut is parallel to the one before.
Then cut the two inner faces, where the legs touch.`, { size: '3.5mm' })
    .pivot('bottomleft')
    .position(0, 0)
    .width(0.7)
    .height(0.3);

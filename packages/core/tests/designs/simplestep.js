// simplestep
// A simple step for in the kitchen or outside

$PARAMS.define('HEIGHT', 'number', { label: "Height", units: "cm", order: 0, default: 60, minimum: 40, maximum: 90, multipleOf: 1 });
$PARAMS.define('WIDTH', 'number', { label: "Width", units: "cm", order: 0, default: 50, minimum: 40, maximum: 100, multipleOf: 1 });
$PARAMS.define('BEAM_WIDTH', 'number', { label: "Beam Width", units: "mm", order: 0, default: 50, minimum: 36, maximum: 100, multipleOf: 1 });
$PARAMS.define('BEAM_THICKNESS', 'number', { label: "Beam Thickness", units: "mm", order: 0, default: 25, minimum: 18, maximum: 50, multipleOf: 1 });
$PARAMS.define('WITH_TREADS', 'boolean', { label: "With threads", order: 0, default: true });

// Archiyou 0.5

BEAM_WIDTH = $BEAM_WIDTH;
BEAM_THICKNESS = $BEAM_THICKNESS;
HEIGHT = $HEIGHT*10; // from cm to mm
WIDTH = $WIDTH*10;

STEP_RATIO = 1; // riser to thread ratio
MAX_RISE = 200;


// Design options

THREAD_OVERHANG = BEAM_WIDTH/4;
THREAD_PLANK_SPACING = 5;
THREAD_LATERALS = true;
WITH_THREADS = $WITH_TREADS; 

// Calculated params
numSteps = Math.ceil(HEIGHT / MAX_RISE);
rise = HEIGHT / numSteps;
thread = rise * STEP_RATIO;
depth = numSteps*thread;

layer('diagram').color('blue');

stepProfileSketch = sketch('front');
new Array(numSteps)
    .fill(null)
    .forEach((s,i) => {
        stepProfileSketch
            .lineTo(`+0`, `+${rise}`)
            .lineTo(`+${thread}`, '+0')
    })
stepProfile = stepProfileSketch.end();
diagonal = line([0,0,0],[depth,0,HEIGHT])

// BEAM_WIDTH off the ground
groundOffset = BEAM_WIDTH;
layer().shapes().moveZ(groundOffset);
diagonalExt = diagonal.copy().extendTo(line([-1000,0,0],[1000,0,0]).hide()).hide() // extendTo() takes Curves, not planes

/*
    A side is two layers of beams, each BEAM_THICKNESS thick:
    - outside: the diagonal, the post and the risers, which stand on the diagonal
    - inside: the thread beams, against the diagonal, the post and a riser
    The width of the steps between the outside layers is WIDTH.
*/
layer('side').color('red');

totalHeight = HEIGHT + groundOffset;
postBack = depth + BEAM_WIDTH; // x of the back of the post

beamVertical = boxbetween(
                    [depth, -BEAM_THICKNESS, 0],
                    [postBack, 0, totalHeight])
                    .name('post');

beamDiagonal = diagonalExt.copy()
                    .extrude(BEAM_WIDTH, [HEIGHT, 0, -depth]) // below the line through the steps
                    .extrude(BEAM_THICKNESS, [0,-1,0])
                    .cutoffBy(beamVertical)
                    .cutoff('z', 0)
                    .name('diagonal');

beamRisers = collection();
beamThreads = collection();
beamThreadLaterals = collection();

new Array(numSteps)
    .fill(null)
    .forEach((s,i) =>
    {
        const x = i * thread;
        const top = groundOffset + (i + 1) * rise;

        beamRisers.add(
            boxbetween([x, -BEAM_THICKNESS, top - rise], [x + BEAM_WIDTH, 0, top])
                .cutoffBy(beamDiagonal)
                .name('riser'));

        beamThreads.add(
            boxbetween([x, 0, top - BEAM_WIDTH], [postBack, BEAM_THICKNESS, top])
                .name('tread beam'));

        // in front of the risers, from side to side
        if(THREAD_LATERALS)
        {
            beamThreadLaterals.add(
                boxbetween(
                    [x - BEAM_THICKNESS, -BEAM_THICKNESS, top - BEAM_WIDTH],
                    [x, WIDTH + BEAM_THICKNESS, top])
                    .name('lateral front'));
        }
    });

// makes an L with the post, up to the lateral on top
beamVerticalCrossed = boxbetween(
                        [postBack, -BEAM_THICKNESS, 0],
                        [postBack + BEAM_THICKNESS, BEAM_WIDTH - BEAM_THICKNESS, totalHeight - BEAM_WIDTH])
                        .name('post back');

rightSide = collection(beamDiagonal, beamVertical, beamRisers, beamThreads, beamVerticalCrossed);
leftSide = rightSide.copy().mirrorY(WIDTH/2);

// laterals

layer('laterals').color('red');

beamLateralTop = boxbetween(
                    [postBack, -BEAM_THICKNESS, totalHeight - BEAM_WIDTH],
                    [postBack + BEAM_THICKNESS, WIDTH + BEAM_THICKNESS, totalHeight])
                    .name('lateral top');

firstThreadTop = beamThreads.first().bbox().maxZ();

// between the thread beams
beamLateralBottomFront = boxbetween(
                    [postBack - 2*BEAM_THICKNESS, BEAM_THICKNESS, firstThreadTop - BEAM_WIDTH],
                    [postBack - BEAM_THICKNESS, WIDTH - BEAM_THICKNESS, firstThreadTop])
                    .name('lateral bottom front');

// between the posts at the back
beamLateralBottomBack = boxbetween(
                    [postBack, BEAM_WIDTH - BEAM_THICKNESS, firstThreadTop - BEAM_WIDTH],
                    [postBack + BEAM_THICKNESS, WIDTH - (BEAM_WIDTH - BEAM_THICKNESS), firstThreadTop])
                    .name('lateral bottom back');

// two struts against the lateral on top, standing on the lowest thread beams
beamDiagonalRight = make.fitRectStrut(BEAM_WIDTH, [WIDTH/2, totalHeight - firstThreadTop])
    .extrude(BEAM_THICKNESS, [0,0,1])
    .rotateX(90, [0,0,0])
    .rotateZ(90, [0,0,0])
beamDiagonalRight
    .move(
        postBack - beamDiagonalRight.bbox().maxX(),
        -beamDiagonalRight.bbox().minY(),
        firstThreadTop - beamDiagonalRight.bbox().minZ())
    .name('back strut');

beamDiagonalLeft = beamDiagonalRight.copy().mirrorY(WIDTH/2).name('back strut');


layer('threads').color('green')

if(WITH_THREADS)
{
    // planks from the front of the lateral, with an overhang
    const plankSpacing = BEAM_WIDTH + THREAD_PLANK_SPACING;
    const planks = (step, num) => new Array(num).fill(null).forEach((p,i) =>
    {
        const x = step*thread - BEAM_THICKNESS - THREAD_OVERHANG + i*plankSpacing;
        const z = groundOffset + (step + 1)*rise;
        boxbetween([x, -BEAM_THICKNESS, z], [x + BEAM_WIDTH, WIDTH + BEAM_THICKNESS, z + BEAM_THICKNESS])
            .name('tread plank');
    });

    numThreadPlanks = Math.floor((thread + BEAM_THICKNESS) / plankSpacing);
    new Array(numSteps - 1).fill(null).forEach((s,i) => planks(i, numThreadPlanks));

    // the top step goes on to the back
    numTopThreadPlanks = Math.ceil((thread + BEAM_THICKNESS + BEAM_WIDTH + BEAM_THICKNESS) / plankSpacing);
    planks(numSteps - 1, numTopThreadPlanks);
}

layer('diagram').shapes().hide();

model = all().onlyVisible().solids();

//// CALC::METRICS

WOOD_COST_EUR_PER_M3 = 1000; // consumer pricing for small timber
calc.metric('cost EST', Math.round(model.volume()*1e-9*WOOD_COST_EUR_PER_M3), { icon: 'currency-eur'} )
calc.metric('depth', depth, { icon: 'diameter'} )

//// SPEC DOCUMENT ////

// The page every design has: the plan with its elevations folded out around it, an isometry with
// the letters of the parts, the list of those parts, and a title block saying what it is
$pipeline('spec', () =>
{
    const solids = model;
    parts = make.parts(solids);
    parts.list(); // the table 'parts list', and the letters on the parts

    return {
        views: make.foldoutView(solids, { views: ['front', 'right'] }),
        iso: solids.iso([-1,-1,1], { dims: false }),
    };
});

docs.create('spec')
    .pipeline('spec')
    .page('spec')
    .size('A4')
    .orientation('landscape')
    .padding('1cm')
    .titleblock({
        title: 'Simple step',
        description: 'A step for kitchen or garden: two sides of screwed beams, planks as treads.',
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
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
    .height(0.41);

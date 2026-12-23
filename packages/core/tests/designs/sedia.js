// sedia
// The famous Sedia chair by Enzo Mari

$PARAMS.define('WIDTH_NUM_BOARDS', 'number', { label: "Width in number of boards", order: 0, default: 4, minimum: 4, maximum: 10, multipleOf: 1 });

// Archiyou 0.17

//// MATERIAL SETTINGS ////

BEAM_SMALL = 25;
BEAM_MID = 50;
BEAM_LARGE = 100;

//// PARAMS ////

SEAT_WIDTH_BOARDS = $WIDTH_NUM_BOARDS;

SEAT_WIDTH = SEAT_WIDTH_BOARDS*BEAM_LARGE;
SEAT_DEPTH = 495;
SEAT_START_HEIGHT = 240; // from ground to bottom seat
SEAT_ANGLE_OFFET = 20;

BACK_ANGLE_OFFSET = 40;
BACK_LENGTH = 610; // from bottom of seat


//// SEAT ////

layer('seat').color('red');
seatFrontTop = boxbetween(
                [0,0,0],
                [SEAT_WIDTH+BEAM_SMALL*4, BEAM_SMALL, BEAM_LARGE])
                .moveZ(SEAT_START_HEIGHT+BEAM_LARGE)
seatFrontBottom = seatFrontTop.copy().move(0,0,-BEAM_LARGE)
                
seatBackTop = seatFrontTop.copy().move(0,SEAT_DEPTH, -SEAT_ANGLE_OFFET)
                
seatBackBottom = seatFrontBottom.copy().move(0,SEAT_DEPTH, -SEAT_ANGLE_OFFET)

seatFrontTop.moveZ(SEAT_ANGLE_OFFET);
seatFrontBottom.moveZ(SEAT_ANGLE_OFFET);
        
seatSideLeftBottom = boxbetween(
                        [0,BEAM_SMALL,0],
                        [0+BEAM_SMALL,SEAT_DEPTH,BEAM_LARGE]
                        )
                .move(BEAM_SMALL, 0, SEAT_START_HEIGHT)

seatSideLeftTop = seatSideLeftBottom.copy().move(0,0,BEAM_LARGE)

seatSideRightBottom = seatSideLeftBottom.copy().mirrorX((SEAT_WIDTH+BEAM_SMALL*4)/2);
seatSideRightTop = seatSideLeftTop.copy().mirrorX((SEAT_WIDTH+BEAM_SMALL*4)/2);


// The boards lie on the front and back base: over the back edge of both, up to the front of the chair
seatBoardLeftLine = line(
                        seatBackTop.select('V||leftbacktop'),
                        seatFrontTop.select('V||leftbacktop'))
                        .extend(BEAM_SMALL, 'end').hide();
                        

seatBoardLeft = seatBoardLeftLine
                    .extrude(BEAM_LARGE, [1,0,0])
                    .extrude(BEAM_SMALL)
                    .move(BEAM_SMALL*2)
boards = seatBoardLeft.array([SEAT_WIDTH_BOARDS,1,1],[BEAM_LARGE,0,0])

/* NOTE: In later versions the seating is slightly recessed
        So the front end of the base plank is aligned with the sides and legs
        This is easier for assembly
*/
/*
seatFrontTop.moveZ(-SEAT_ANGLE_OFFET);
seatFrontBottom.moveZ(-SEAT_ANGLE_OFFET);
seatBackTop.moveZ(-SEAT_ANGLE_OFFET);
seatBackBottom.moveZ(-SEAT_ANGLE_OFFET);
boards.moveZ(-SEAT_ANGLE_OFFET);
*/

//// LEGS ////

layer('legs').color('blue');

legFrontLeft = boxbetween([0,0,0],[-BEAM_SMALL, BEAM_MID,SEAT_START_HEIGHT+2*BEAM_LARGE ])
                .move(BEAM_SMALL,BEAM_SMALL)
                .name('leg front')      

legFrontRight = legFrontLeft.copy().move(seatFrontTop.bbox().width()-BEAM_SMALL)     
                        .name('leg front');
                        
legBackLeft = legFrontLeft.copy().move(0,SEAT_DEPTH-BEAM_MID*1.5)
                .name('leg back');
legBackRight = legBackLeft.copy().move(seatFrontTop.bbox().width()-BEAM_SMALL)
                        .name('leg back');

//// BACK ////

layer('back').color('green');

backLineBase = line(
                legBackLeft.select('V||toprightfront').copy().tmp().move(0,-BACK_ANGLE_OFFSET,-BEAM_LARGE*2),
                legBackLeft.select('V||toprightfront')
                )
                .hide();

backLine = line(
                backLineBase.start(),
                backLineBase.start().copy().tmp().move(backLineBase.direction().normalized().scale(BACK_LENGTH))
                )
                .hide();

// in front of the back leg: it leans against the top of the leg
backSideLeft = backLine.extrude(BEAM_SMALL, [-1,0,0]).extrude(BEAM_MID)
backSideRight = backSideLeft.copy().mirrorX(seatFrontTop.bbox().width()/2);

backHorizontalLine = line(
                backSideLeft.select('V||topleftfront'),
                backSideRight.select('V||toprightfront')
                ).hide()

backHorizontalTop = backHorizontalLine.extrude(BEAM_LARGE, backLine.direction().reverse())
                        .extrude(-BEAM_SMALL) // against the front of the diagonals

backHorizontalBottom = backHorizontalTop.copy().move(
                                backLine.direction().reversed().normalized().scaled(BEAM_LARGE)
                        )

//// ORGANIZE FOR PART LIST ////

seat = collection(
        seatFrontTop.name('base front'),
        seatFrontBottom.name('base front'),
        seatBackTop.name('base back'),
        seatBackBottom.name('base back'),
        seatSideLeftBottom.name('base left'),
        seatSideLeftTop.name('base left'),
        seatSideRightBottom.name('base right'),
        seatSideRightTop.name('base right'),
        boards.name('boards').forEach(s => s.name('seat board'))
        ).name('seat')

legs = collection(legBackLeft, legBackRight, legFrontLeft, legFrontRight)
        .name('legs');

back = collection(
        backSideLeft.name('back rest diagonal'),
        backSideRight.name('back rest diagonal'),
        backHorizontalTop.name('back rest plank'),
        backHorizontalBottom.name('back rest plank')
).name('back')

chair = collection(seat, legs, back)

//// METRICS ////

WOOD_DENSITY_KG_PER_M3 = 320;
WOOD_COST_EUR_PER_M3 = 2500; // consumer pricing for small timber
volumeM3 = chair.volume()*1e-9;
calc.metric('weight', Math.round(volumeM3*WOOD_DENSITY_KG_PER_M3) , { icon: 'weight-kilogram', unit: 'kg'});
calc.metric('material cost (EST)', Math.round(volumeM3*WOOD_COST_EUR_PER_M3), { icon: 'euro', unit: 'EUR'} )

//// SPEC DOCUMENT ////

// The page every design has: the plan with its elevations folded out around it, an isometry with
// the letters of the parts, the list of those parts, and a title block saying what it is
$pipeline('spec', () =>
{
    const solids = chair;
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
        title: 'Sedia',
        description: 'From Autoprogettazione (1974): pine boards, cut to length and nailed.',
        designer: 'Enzo Mari', designLicense: 'unknown',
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

// Archiyou 0.15
// maritavolo
// The classical table of Enzo Mari

$PARAMS.define('DEPTH', 'number', { label: "Depth", units: "cm", order: 0, default: 80, minimum: 40, maximum: 120, multipleOf: 1 });
$PARAMS.define('LENGTH', 'number', { label: "Length", units: "cm", order: 0, default: 200, minimum: 150, maximum: 220, multipleOf: 1 });
$PARAMS.define('HEIGHT', 'number', { label: "Height", units: "cm", order: 0, default: 70, minimum: 50, maximum: 120, multipleOf: 1 });
$PARAMS.define('BEAM_WIDTH', 'number', { label: "Beam Width", units: "mm", order: 0, default: 50, minimum: 40, maximum: 80, multipleOf: 1 });
$PARAMS.define('BEAM_THICKNESS', 'number', { label: "Beam Thickness", units: "mm", order: 0, default: 25, minimum: 15, maximum: 40, multipleOf: 1 });

units('mm');


TABLE_HEIGHT = $HEIGHT*10;
TABLE_WIDTH = $DEPTH*10; // from cm to mm
TABLE_DEPTH = $LENGTH*10; // from front view => is table LENGTH in params
TABLE_OVERHANG = 350;

STRUT_HEIGHT = $BEAM_THICKNESS;
STRUT_WIDTH = $BEAM_WIDTH;

//// CALCULATED PARAMS ////

spineHeight = TABLE_HEIGHT/2 - STRUT_WIDTH;
spineWidth = TABLE_DEPTH - TABLE_OVERHANG*2;

// INTERACTIVE DIMENSIONS
/*
line([0,0,0],[TABLE_WIDTH,0,0])
    .moveY(-TABLE_OVERHANG)
    .tmp().dim().param('DEPTH', (v) => v/10); // need to remap to cm

line([0,0,0],[0,TABLE_DEPTH,0])
  .move(TABLE_WIDTH+200, -TABLE_OVERHANG)
  .moveZ(TABLE_HEIGHT)
  .tmp()
  .dim().param('LENGTH', (v) => v/10);

line([0,0,0],[0,0,TABLE_HEIGHT])
  .move(TABLE_WIDTH+200, -TABLE_OVERHANG)
  .tmp()
  .dim().param('HEIGHT', (v) => v/10);

*/


//// MAIN ////

layer('sideFront').color('red');

sidePostLeft = boxbetween([0,0,0],[STRUT_WIDTH,STRUT_HEIGHT,TABLE_HEIGHT]).name('leg');
sidePostRight = sidePostLeft.copy().mirrorX(TABLE_WIDTH/2).name('leg');
sideHorMid = boxbetween([0,0,0], [TABLE_WIDTH, STRUT_HEIGHT, STRUT_WIDTH])
                .move(0,-STRUT_HEIGHT, TABLE_HEIGHT/2-STRUT_WIDTH) // horizontal is aligned from top to middle of height
                .name('horizontal');

sideHorMidIn = sideHorMid.copy().move(0, STRUT_HEIGHT*2).name('horizontal')

sideHorTop = sideHorMid.copy().move(0,0,TABLE_HEIGHT/2).name('horizontal')
sideHorTopIn = sideHorMidIn.copy().move(0,0,TABLE_HEIGHT/2).name('horizontal');

sideCenterLine = line(
                    [TABLE_WIDTH/2],
                    [TABLE_WIDTH/2, 0, TABLE_HEIGHT]
                    ).dashed().hide();

diagStrutLeft = make.fitRectStrut(STRUT_WIDTH,
                    [sideHorMid.select('V||leftbackbottom').distance(sideCenterLine)-STRUT_WIDTH*2,
                                 sideHorMid.distance(sideHorTop)+STRUT_WIDTH*2]
                                ).rotateX(90)
                                    .align(sideHorMid, 'leftbackbottom', 'leftbackbottom').move(STRUT_WIDTH)
                                    .extrude(-STRUT_HEIGHT)
                                    .name('diagonal');


diagStrutLeft.copy().mirrorX(sideCenterLine.center().x)
            .name('diagonal')

sideFront = all().onlyVisible().color('red').name('sideFront');

layer('sideBack').color('red');

sideBack =  sideFront
            .copy()
            .name('back')
            .move(0,spineWidth+STRUT_HEIGHT)
            .name('sideBack')
            .color('red');

//// SPINE ////
// NOTE: spine is first positioned on flat XY plane


layer('spine').color('green');

trussesInsideRect = rectbetween(
    [0,0,0], [spineWidth, spineHeight-STRUT_HEIGHT] // slightly lower due to montage rotat
    ).hide();

verticalStrutsMid = collection().name('trussVerticalsMid');

new Array(4).fill(null)
                        .forEach( (v,i, arr) =>
                        {
                            const segmSize = trussesInsideRect.bbox().width()/4;
                            sx1 = i*segmSize + ((i > 0) ? STRUT_HEIGHT : 0);
                            sx2 = sx1+segmSize - ((i > 0) ? STRUT_HEIGHT : 0)

                            const r = rectbetween(
                                [sx1, 0],
                                [sx2, trussesInsideRect.bbox().depth()]).tmp();
                            let d = make.fitRectStrut(
                                STRUT_HEIGHT,
                                [r.bbox().width(), r.bbox().depth()]
                                ).moveTo(r.center())

                            if(i % 2 == 1)
                            {
                                d = d.hide().copy().mirror([1,0,0], d.center());
                            }
                            d.extrude(STRUT_WIDTH, [0,0,1])
                              .name('truss diagonal');

                            if (i < arr.length - 1 )
                            {
                                let v =
                                    boxbetween(
                                    [sx2, 0,0],
                                    [sx2+STRUT_HEIGHT, trussesInsideRect.bbox().depth(), STRUT_WIDTH])
                                    .name('truss vertical')
                            }

                        });




spineStrutLeft = boxbetween([-STRUT_HEIGHT,-STRUT_WIDTH, 0],
                            [0,spineHeight+STRUT_WIDTH,STRUT_WIDTH]
                            ).name('truss vertical')

spineStrutRight = spineStrutLeft.copy().mirrorX(spineWidth/2).name('truss vertical')

spineHorFrontTop = boxbetween(
                        [-STRUT_HEIGHT*2,0, STRUT_WIDTH],
                        [spineWidth+STRUT_WIDTH,STRUT_WIDTH, STRUT_WIDTH+STRUT_HEIGHT])
                        .name('truss beam');

spineHorFrontBottom = spineHorFrontTop.copy().mirrorZ(STRUT_WIDTH/2).name('truss beam')
spineHorBackTop = spineHorFrontTop.copy().mirrorY(spineHeight/2).moveY(-STRUT_HEIGHT)
                        .name('truss beam')
spineHorBackBottom = spineHorBackTop.copy().mirrorZ(STRUT_WIDTH/2)
                        .name('truss beam')


// cleanup and group spine
spine = layer('spine').shapes();

spine.rotateX(90).rotateZ(90);

spine.align(sideFront, 'topfrontcenter', 'topfrontcenter')
        .name('spine')


//// TABLE TOP ////

layer('tabletop').color('green');

topNumPlanks = Math.ceil(TABLE_WIDTH/STRUT_WIDTH);
topPlank = box(STRUT_WIDTH, TABLE_DEPTH, STRUT_HEIGHT);
topPlanks = topPlank.row(topNumPlanks, 0);
topPlanks.align(spine, 'bottomcenter', 'topcenter').name('top')

//// COMBINE MODEL ///////

table = collection(sideFront, sideBack, spine, topPlanks);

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
        [sideBack, 'front'],
        [spine, 'left'],
    ].flatMap(([part, side, turn = 0]) =>
    {
        const drawing = part.elevation(side, { dims: false, labels: false }).rotateZ(turn);
        const box = drawing.bbox();
        const [width, height] = [box.width(), box.depth()];
        drawing.move(x - box.minX(), -box.minY());
        const sizes = [line([x, 0, 0], [x + width, 0, 0]).hide(), line([x, 0, 0], [x, height, 0]).hide()];
        sizes[0].dim({ offsetVec: [0, -1, 0] });
        sizes[1].dim({ offsetVec: [-1, 0, 0], offset: 150 });
        x += width + 500;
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
        title: 'Tavolo',
        description: 'A table from Autoprogettazione (1974): a spine of trusses between two legs.',
        designer: 'Enzo Mari', designLicense: 'CC-BY-NC', manualLicense: 'CC-BY-NC',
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
    .titleblock({ title: 'Tavolo', designer: 'Enzo Mari', designLicense: 'CC-BY-NC', manualLicense: 'CC-BY-NC' })
    .view('flat')
    .shapes('flat')
    .pivot('topleft')
    .position(0, 1)
    .width(1)
    .height(0.6);

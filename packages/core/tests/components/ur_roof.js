/*
  Roof

  We take it that wall plate has priority over the sloped front wall
  So the front wall is between the two side walls

  SPAN is the space between the side walls, inside to inside: the roof is made for that, however
  thick the walls are (WALL_DEPTH). The contours on the ground show it, with the walls around it.

  origin of the model: the inside of the left side wall (x), the outside of the front sloped wall (y)
  and the top of the left side wall (z). The left wall is at -WALL_DEPTH to 0, the right one at SPAN
  to SPAN + WALL_DEPTH

  A gable roof has its ridge at RIDGE_PERC of the span from the left (50: symmetric), HEIGHT
  above the top of the left wall. With the ridge off the centre (RIDGE_SLOPES_SAME, as in
  ur_house_sketch) either both slopes have the same angle and the right wall is lower or higher
  than the left one ('angle'), or both walls are as high and the angles differ ('height'). A shed roof has one slope, from the left wall up to HEIGHT at
  the right wall.

  Each slope is built up like the timber wall: purlins and their blocking, rafters on the purlins,
  insulation between the rafters, boarding on the underside of the rafters (between the purlins;
  off for now, see INNER_BOARDING) and sheathing on top of them, a waterproofing membrane on the
  sheathing and a lat on that over every rafter, up the slope (the tiles and what carries them are not modelled).

  At the ridge the two slopes meet in one cut: the rafters, the insulation, the sheathing, the
  waterproofing and the lats of both are made past the ridge and cut along the line from where
  the rafters' undersides cross to where their tops cross (the bisector of the two slopes): plumb
  with the ridge in the centre, at an angle with the ridge off the centre.
*/

//// SETTINGS ////

PURLIN_MAX_LENGTH = 5000; // this is determine the bent positions 
// NOTE: this is not span - its a bent because the purlin stock beam is not long enough
PURLIN_BENT_BLOCKING_INSET = 30; // down along x axis


//// PARAMS ////

$PARAMS.define('SPAN', 'number', { label: 'Span (between the side walls)', group: 'main', units: 'mm', order: 0, default: 5000, min: 1000, max: 9000, step: 1 });
$PARAMS.define('HEIGHT', 'number', { label: 'HEIGHT', group: 'main', order: 1, default: 3000, min: 10, max: 6000, step: 1 });
$PARAMS.define('DEPTH', 'number', { label: 'DEPTH', group: 'main', order: 2, default: 5000, min: 2000, max: 12000, step: 1 });
// overhangs as in ur_house_sketch: one size for all sides, or one per side
$PARAMS.define('OVERHANGS_SAME', 'boolean', { label: 'Overhangs same', group: 'main', order: 3, default: true });
$PARAMS.define('OVERHANG_SIZE', 'number', { label: 'Overhangs size', group: 'main', units: 'mm', order: 4, default: 500, min: 0, max: 1000, step: 1 });
$PARAMS.define('OVERHANG_FRONT', 'number', { label: 'Overhang front', group: 'main', units: 'mm', order: 5, default: 500, min: 0, max: 1000, step: 1 });
$PARAMS.define('OVERHANG_BACK', 'number', { label: 'Overhang back', group: 'main', units: 'mm', order: 6, default: 500, min: 0, max: 1000, step: 1 });
$PARAMS.define('OVERHANG_LEFT', 'number', { label: 'Overhang left', group: 'main', units: 'mm', order: 7, default: 500, min: 0, max: 1000, step: 1 });
$PARAMS.define('OVERHANG_RIGHT', 'number', { label: 'Overhang right', group: 'main', units: 'mm', order: 8, default: 500, min: 0, max: 1000, step: 1 });
$PARAMS.define('ROOF_TYPE', 'options', { label: 'Roof type', group: 'main', order: 9, default: 'gable', options: ['gable', 'shed'] });
$PARAMS.define('RIDGE_PERC', 'number', { label: 'Ridge at % of the span', group: 'main', order: 10, default: 50, min: 5, max: 95, step: 0.01 });
$PARAMS.define('RIDGE_SLOPES_SAME', 'options', { label: 'Ridge slopes same', group: 'main', order: 11, default: 'angle', options: ['angle', 'height'] });
$PARAMS.define('RAFTER_HEIGHT', 'options', { label: 'Rafter depth (SLS 38x..)', group: 'build-up', units: 'mm', order: 12, default: 170, options: [120, 170, 235] });
$PARAMS.define('SHEATHING', 'options', { label: 'Sheathing (on the rafters)', group: 'build-up', order: 13, default: 'woodfiber16', options: ['woodfiber16', 'woodfiber60', 'woodfiber100'] });
$PARAMS.define('INSULATION', 'options', { label: 'Insulation (between the rafters)', group: 'build-up', order: 14, default: 'woodwool', options: ['woodwool', 'none'] });

$PARAMS.define('WALL_DEPTH', 'number', { label: 'Depth of the walls', group: 'main', units: 'mm', order: 15, default: 235, min: 100, max: 500, step: 0.5 });

// the component it is: a roof, published per m2 of its slopes (overhangs included; its size is
// said at the end, when the slopes are made)
make.component('roof', { unit: 'm2' });

// by insulation, as the house configurator offers it (Rc in m2K/W, estimated: wood wool between
// rafters every 400, the board on them): none (a shed, unheated), Rc 3 below the minimum for a new
// home, Rc 6.7 above it (6.3 for a roof) with an insulating board of 60 on deeper rafters, Rc 8
// with one of 100
$PARAMS.preset('none', { RAFTER_HEIGHT: 120, SHEATHING: 'woodfiber16', INSULATION: 'none' }, { component: 'roof_none', label: 'Roof, not insulated (SLS 120)', variantOf: 'roof' });
$PARAMS.preset('rc3', { RAFTER_HEIGHT: 120, SHEATHING: 'woodfiber16', INSULATION: 'woodwool' }, { component: 'roof_rc3', label: 'Roof Rc 3 (SLS 120, wood fiber)', variantOf: 'roof' });
$PARAMS.preset('rc5', { RAFTER_HEIGHT: 235, SHEATHING: 'woodfiber60', INSULATION: 'woodwool' }, { component: 'roof_rc5', label: 'Roof Rc 6.5 (SLS 235, wood fiber 60 on top)', variantOf: 'roof' });
$PARAMS.preset('rc8', { RAFTER_HEIGHT: 235, SHEATHING: 'woodfiber100', INSULATION: 'woodwool' }, { component: 'roof_rc8', label: 'Roof Rc 8 (SLS 235, wood fiber 100 on top)', variantOf: 'roof' });

SPAN = $SPAN; // between the side walls, inside to inside
HEIGHT = $HEIGHT; // height of ridge of front wall from topplate of the left side wall
DEPTH = $DEPTH; // Depth from front wall to back (including wall depth)
ROOF_TYPE = $ROOF_TYPE; // gable or shed
RIDGE_PERC = $RIDGE_PERC; // gable: ridge from left, in % of the span
WALL_DEPTH = $WALL_DEPTH; // of side and front walls
// parallel to the ground, from the outside of the walls: left and right on the x axis (across the span), front and back on y
OVERHANGS_SAME = $OVERHANGS_SAME;
OVERHANG_LEFT = OVERHANGS_SAME ? $OVERHANG_SIZE : $OVERHANG_LEFT;
OVERHANG_RIGHT = OVERHANGS_SAME ? $OVERHANG_SIZE : $OVERHANG_RIGHT;
OVERHANG_FRONT = OVERHANGS_SAME ? $OVERHANG_SIZE : $OVERHANG_FRONT;
OVERHANG_BACK = OVERHANGS_SAME ? $OVERHANG_SIZE : $OVERHANG_BACK;

PURLIN_SECTION_WIDTH = 100; // TODO: standard sizes
PURLIN_SECTION_HEIGHT = 200;
PURLIN_CTC_MAX =  1500;  // distance between centerlines of purlines

RAFTER_SECTION_WIDTH = 38;
RAFTER_SECTION_HEIGHT = Number($RAFTER_HEIGHT);
RAFTER_KEEP_ZOFFSET = 40;
RAFTER_DISTANCE = 400;

INSULATION_COLOR = '#f2b8c6'; // light, to tell it from the dark waterproofing over it
INNER_BOARDING = false; // the boarding on the underside of the rafters: left out for now
BOARDING_INNER_THICKNESS = 12; // on the underside of the rafters, between the purlins
// the sheathing on the rafters: Agepan 16, or an insulating board of 60 or 100 (tongue and
// groove), held by the lats screwed through it into the rafters
SHEATHINGS = {
    woodfiber16: { product: 'woodfiber-sheathing-16-tg4-635x2510', thickness: 18, label: 'sheathing on the rafters (Agepan 16)' },
    woodfiber60: { product: 'woodfiber-sarking-60', thickness: 60, label: 'insulating board on the rafters (60)', insulating: true },
    woodfiber100: { product: 'woodfiber-sarking-100', thickness: 100, label: 'insulating board on the rafters (100)', insulating: true },
};
SHEATHING = SHEATHINGS[$SHEATHING];
BOARDING_OUTER_THICKNESS = SHEATHING.thickness; // sheathing on the rafters
WATERPROOFING_THICKNESS = 2; // membrane on the sheathing
TILE_LAT_SECTION_WIDTH = 48; // across the rafter it lies on
TILE_LAT_SECTION_HEIGHT = 24;
RIDGE_EXTEND = 1000; // a gable slope's rafters and build-up are made this far past the ridge, then cut where the slopes meet

$PARAMS.RIDGE_PERC.visibleIf(ROOF_TYPE === 'gable');
$PARAMS.RIDGE_SLOPES_SAME.visibleIf(ROOF_TYPE === 'gable');
$PARAMS.OVERHANG_SIZE.visibleIf(OVERHANGS_SAME);
$PARAMS.OVERHANG_FRONT.visibleIf(!OVERHANGS_SAME);
$PARAMS.OVERHANG_BACK.visibleIf(!OVERHANGS_SAME);
$PARAMS.OVERHANG_LEFT.visibleIf(!OVERHANGS_SAME);
$PARAMS.OVERHANG_RIGHT.visibleIf(!OVERHANGS_SAME);


//// CALCULATED PROPERTIES ////

// from the inside of the left wall: the ridge, or the inside of a shed's high wall
RIDGE_X = (ROOF_TYPE === 'shed') ? SPAN : SPAN * RIDGE_PERC/100;
// how far the right slope of a gable rises from the top of its own wall, and how high that wall is
// against the left one: with the same angle the longer slope rises more, from a lower wall
HEIGHT_RIGHT = (ROOF_TYPE === 'gable' && $RIDGE_SLOPES_SAME === 'angle')
    ? HEIGHT * (SPAN - RIDGE_X)/RIDGE_X
    : HEIGHT;
RIGHT_WALL_Z = HEIGHT - HEIGHT_RIGHT;
// longer than anything in the roof: for helper lines and boxes that only have to reach far enough
REACH = 3*(SPAN + RIDGE_EXTEND + Math.max(HEIGHT, HEIGHT_RIGHT));

//// MAIN ////

layer('context').color('red').dashed();

// on the ground: the span between the side walls, the walls left and right outside it, and the
// front and back wall between those
placeContour = rectBetween([0,0,0],[SPAN,DEPTH,0])
placeContourWallLeft = rectBetween([-WALL_DEPTH,0,0],[0, DEPTH, 0])
placeContourWallRight = rectBetween([SPAN,0,0],[SPAN+WALL_DEPTH, DEPTH, 0])
placeContourWallFront = rectBetween([0,0,0],[SPAN,WALL_DEPTH, 0])
placeContourWallBack = placeContourWallFront.copy().moveY(DEPTH-WALL_DEPTH)
// the span with its size, from wall to wall
line([0,0,0],[SPAN,0,0]).hide().dim({ offset: OVERHANG_FRONT + 500 }).bindParam('SPAN');

// One slope, rising along x from the left wall: `run` from the inner face of that wall (x = 0) to
// the ridge (gable) or to the inner face of the high wall (shed). The right slope of a gable is
// made the same way, from the top of its own wall, and mirrored and put on its height. `height` is
// its rise from that wall, `otherHeight` the other slope's.
function slope(run, height, overhangLow, overhangHigh, top, layers, sharedRidge = null, otherRun = run, otherHeight = height, pastRidge = 0)
{
    const shed = (top === 'wall');

    layer(layers.diagram).color('blue');

    // Where to lay it on: from the inside of the low wall to the ridge, or to the inside of the high wall
    const frontBottomRoofLineSlope = line([0,0,0],[run, 0, height]);
    const topLine = line([frontBottomRoofLineSlope.end().x,0,height],[frontBottomRoofLineSlope.end().x,0,0])
                  .extend(1000, 'start')
                  .tmp();
    // where the rafters end: at the ridge, or past the high wall by the overhang
    const centerline = shed ? line([run + WALL_DEPTH + overhangHigh,0,-REACH],[run + WALL_DEPTH + overhangHigh,0,REACH]).tmp() : topLine;

    // First purlin on the wall, flush with its inside
    const purlinWallLeftSection = rectBetween(
      [0,0,0],
      [-PURLIN_SECTION_WIDTH, 0, PURLIN_SECTION_HEIGHT]
    )

    const purlinLineTop = frontBottomRoofLineSlope
      .copy()
      .align(purlinWallLeftSection, 'leftbottom', 'leftfronttop') // TODO: align with start/end
      .extendTo(topLine)

    // fill in purlinLineTop with purlines using PURLIN_CTC_MAX
    const numMidPurlins = Math.round(purlinLineTop.length()/PURLIN_CTC_MAX) - 1;
    const purlinMidOffset = purlinLineTop.length()/(numMidPurlins + 1);

    const purlinsMidSections = collection(new Array(Math.max(0, numMidPurlins)).fill().map((n, p) =>
        purlinWallLeftSection.copy()
          .move(purlinLineTop
          .direction()
          .normalize()
          .scale(purlinMidOffset*(p+1)))
          .name('purlinMidLeftSection' + (p+1))
    ));

    // top purlin: AKA the ridge, or the one on the inside of the high wall. The right slope of a
    // gable has none of its own (the left slope's is shared), but its blocks end at it.
    // The ridge purlin is centred on the ridge and lies like the other purlins: its lower top
    // corner on the purlin line, so the rafters are notched as deep over it as over the others.
    // The purlin line is the roof line moved a purlin's width to the outside and its depth up:
    // at the ridge purlin's corner, half a purlin's width before the ridge, that is the ridge's
    // height + the purlin's depth + half its width up the slope. With the ridge off the centre the
    // slopes' lines differ: the shallower slope's sets it, the rafters of that slope run on over it
    const slopeOf = (r, h) => h/r; // of the roof line, from the inside of the wall to the ridge
    const ridgeTopZ = height + PURLIN_SECTION_HEIGHT + PURLIN_SECTION_WIDTH/2 * Math.min(slopeOf(run, height), slopeOf(otherRun, otherHeight));
    const ridgeSection = (top !== 'wall')
        ? purlinWallLeftSection
                .copy()
                .align(
                  [purlinLineTop.end().x, 0, ridgeTopZ],
                  'frontcentertop',
                  'center'
                )
        : purlinWallLeftSection.copy().move(purlinLineTop.end().x - purlinLineTop.start().x, 0, purlinLineTop.end().z - purlinLineTop.start().z);

    // Rafters diagram

    // Rafter bottom is purlinLineTop with "keep" (=cut) z offset
    const rafterBottomLineLeft = purlinLineTop
          .copy()
          .moveZ(-RAFTER_KEEP_ZOFFSET)
          .extendTo(
            line([-WALL_DEPTH,0,-REACH],[-WALL_DEPTH,0,REACH]).tmp()) // extend to outer wall line
           .extendTo(
            line([-WALL_DEPTH - overhangLow,0,-REACH],[-WALL_DEPTH - overhangLow,0,REACH]).tmp()
           )
    if(shed){ rafterBottomLineLeft.extendTo(centerline); }
    const slopeLength = rafterBottomLineLeft.length(); // overhangs included; before connect() makes it the section

    // A gable slope's rafters run on past the ridge and are cut where the slopes meet, once both are made
    const rafterEnd = pastRidge ? line([run + pastRidge,0,-REACH],[run + pastRidge,0,REACH]).tmp() : centerline;
    if(pastRidge){ rafterBottomLineLeft.extendTo(rafterEnd); }

    const rafterTopLineLeft = rafterBottomLineLeft.copy()
        .offset(-RAFTER_SECTION_HEIGHT)
        .extendTo(rafterEnd)
        .color('red');

    // the lines of the rafters' bottom and top (x and z), before connect() takes them
    const [rafterBottom, rafterTop] = [rafterBottomLineLeft, rafterTopLineLeft]
        .map(l => [l.start(), l.end()].map(p => [p.x, p.z]));

    const rafterLongSection = rafterBottomLineLeft
                        .connect(rafterTopLineLeft)
                        .close() 

    const purlinSections = collection(
      purlinWallLeftSection, purlinsMidSections, (top === 'none') ? collection() : ridgeSection)

    //// 3D MODEL ////

    layer(layers.purlins).color('green');

    const totalPurlinLength = DEPTH + OVERHANG_FRONT + OVERHANG_BACK;

    // Based on the purlinLength we place bent lines and split the purlins there
    // There is also added blocking that is placed on a bent along the roofline (with maybe a offset)

    const numPurlinParts = (Math.ceil(totalPurlinLength / PURLIN_MAX_LENGTH))
    const purlinPartLength = totalPurlinLength / numPurlinParts;

    // First the bent lines
    const purlinBentLines = collection(
      new Array(numPurlinParts - 1).fill()
                  .map((n,i) => line([0,0,0],[SPAN,0,0]).moveY((i+1)*purlinPartLength-OVERHANG_FRONT)
                        .name('purlinBentLine' + i)    
                      )
    ).name('purlinBentLines').dashed();

    // one purlin (consisting of multiple parts)
    const purlinBeamPartsFirst = purlinSections.first()
                      .copy()
                      .extrude(purlinPartLength)
                      .name('purlin')
                      .row(numPurlinParts, 0, [0,1,0])
                      .tmp();

    const purlinBeams = purlinSections.copy().map((ps,i) => 
                purlinBeamPartsFirst.copy()
                    .align(ps.center(), 'front', 'front')
                    .addToScene()
                    .moveY(-OVERHANG_FRONT)
                )

    // the right slope of a gable has no ridge purlin of its own: the left slope's, mirrored into
    // this slope's coordinates, so its blocks and rafters are cut for the real one
    const sharedRidgeSection = (top === 'none') ? sharedRidge.copy().mirrorX(SPAN/2).moveZ(height - otherHeight).tmp() : null;
    const sharedRidgeBeam = sharedRidgeSection
        ? purlinBeamPartsFirst.copy().align(sharedRidgeSection.center(), 'front', 'front').moveY(-OVERHANG_FRONT).tmp()
        : collection();

    // Blocking under the purlins: a strip as deep as a purlin on the slope, from the inside of
    // the low wall to the ridge (or to the inside of the high wall), with the purlins taken out of
    // it. So it runs on under every purlin and carries it, instead of stopping at its sides
    const blocksTo = run;
    const ridgePurlin = shed ? null : (sharedRidgeSection ?? ridgeSection).bbox();

    // what the strip is cut with: every purlin in it, over its full length and a millimetre
    // higher and lower than it is: a purlin's corners lie exactly on the faces of the strip, and
    // a boolean with a corner on a face gives nothing. At the ridge the strip stops at the
    // ridge purlin's side above its underside, so no chip of it is left over the purlin
    const purlinCutters = collection([
        ...[...purlinSections.toArray(), ...(sharedRidgeSection ? [sharedRidgeSection] : [])]
            .map(ps => ps.bbox())
            .filter(b => b.maxX() > 1 && b.minX() < blocksTo - 1)
            .map(b => rectBetween([b.minX(), -OVERHANG_FRONT, b.minZ() - 1], [b.maxX(), -OVERHANG_FRONT, b.maxZ() + 1])
                        .extrude(totalPurlinLength)),
        ...(ridgePurlin
            ? [boxBetween([ridgePurlin.minX(), -OVERHANG_FRONT, ridgePurlin.minZ()], [blocksTo + 1, DEPTH + OVERHANG_BACK, ridgePurlin.maxZ() + REACH])]
            : [])
    ]).tmp();

    // the underside of the rafters, plumb over x: the top of the blocking, so the rafters' full
    // depth is left for the insulation
    const [[rbx0, rbz0], [rbx1, rbz1]] = rafterBottom;
    const zRafterBottom = (x) => rbz0 + (x - rbx0) * (rbz1 - rbz0)/(rbx1 - rbx0);

    const blocks = (bottomLine) =>
    {
        const [b0, b1] = [bottomLine.start(), bottomLine.end()];
        const zAt = (x) => b0.z + (x - b0.x) * (b1.z - b0.z)/(b1.x - b0.x);
        return polyline([0,0,zAt(0)], [blocksTo,0,zAt(blocksTo)], [blocksTo,0,zRafterBottom(blocksTo)], [0,0,zRafterBottom(0)])
                .close()
                .extrude(PURLIN_SECTION_WIDTH, [0,1,0])
                .subtract(purlinCutters);
    }

    // The pieces of a strip, named after where they are on the slope: the one at the eaves wall,
    // the ones between the purlins, and the one at the ridge (or the high wall of a shed). So
    // pieces of another size have another name in the part list (it drops numbers from a name).
    // Not after the slope: pieces of both slopes the same size are one part, and the list would
    // name it after the end their names share.
    // A short slope, without a purlin between the wall and the ridge, leaves one block: a solid, no collection
    const nameBlocks = (strip, what) =>
    {
        const pieces = (typeof strip.forEach === 'function' ? strip : collection(strip));
        const sorted = pieces.toArray().sort((a, b) => a.bbox().minX() - b.bbox().minX());
        sorted.forEach((s, i) => s.name(what + ((sorted.length === 1) ? ''
            : (i === 0) ? 'AtEaves' : (i === sorted.length - 1) ? (shed ? 'AtHighWall' : 'AtRidge') : 'BetweenPurlins')));
        return pieces;
    }
    const purlinsBlocksFront = nameBlocks(blocks(frontBottomRoofLineSlope), 'blocking')
                          .color('brown')

    const purlinsBlocksBack = purlinsBlocksFront.copy().mirrorY(DEPTH/2);

    // at the bents a little lower down the slope
    const frontBottomRoofLineSlopeInset = frontBottomRoofLineSlope
                          .copy()
                          .offset(PURLIN_BENT_BLOCKING_INSET)
                          .tmp()

    // one at each bent line, centred on the joint of the purlins (row() would space them by the
    // gap between them, not by their pitch, and move each further one a block's width off)
    const purlinBentBlocks = purlinBentLines.toArray().map((l, i) =>
        nameBlocks(blocks(frontBottomRoofLineSlopeInset), 'blockingBent')
            .color('red')
            .moveY(l.center().y - PURLIN_SECTION_WIDTH/2));

    layer(layers.rafters).color('#1b5e20') // dark green: the purlins are green

    const numRafterBeamsDepth = Math.floor((
      DEPTH-2*RAFTER_SECTION_WIDTH)/(RAFTER_DISTANCE+RAFTER_SECTION_WIDTH)) + 1 // without the overhangs front and back

    const rafterBeams = rafterLongSection
                    .copy()
                    .extrude(RAFTER_SECTION_WIDTH, [0,1,0])
                    .name('rafter')
                    .moveY(-RAFTER_SECTION_WIDTH) // align to front of purlin
                    .subtract(purlinBeams)
                    .subtract(sharedRidgeBeam.copy().tmp()) // the right slope's rafters rest on the left slope's ridge purlin too
                    .row(numRafterBeamsDepth, RAFTER_DISTANCE, [0,1,0]) // distance to 

    // last front rafter/facia
    const rafterFacadeFront = rafterBeams.first();
    const rafterFaciaFront = rafterFacadeFront.copy().moveY(-OVERHANG_FRONT+RAFTER_SECTION_WIDTH);
    rafterBeams.add(rafterFaciaFront);

    // last back rafter aligned with purlin
    const rafterFacadeBack = rafterFacadeFront.copy().mirrorY(DEPTH/2);
    rafterBeams.add(rafterFacadeBack).name('rafterBackFacade')
    // at the back overhang, which may differ from the front one
    rafterBeams.add(rafterFaciaFront.copy().mirrorY(DEPTH/2).moveY(OVERHANG_BACK - OVERHANG_FRONT)).name('rafterBackFacia');

    // An overhang shorter than two rafters has no room for the facia next to the rafter at the
    // facade: the facia, at the front of the roof, is the only one there. Without an overhang the
    // facade rafter would lie in front of the roof, where nothing cuts it at the ridge
    [[OVERHANG_FRONT, rafterFacadeFront], [OVERHANG_BACK, rafterFacadeBack]]
        .filter(([overhang]) => overhang < 2*RAFTER_SECTION_WIDTH)
        .forEach(([, facade]) => { rafterBeams.remove(facade); facade.removeFromScene(); });

    // past the ridge the rafters' lines are construction: the diagram shows the rafter as it is
    // cut where the slopes meet (drawn there)
    if(pastRidge){ [rafterBottomLineLeft, rafterTopLineLeft, rafterLongSection].forEach(c => c.hide()); }

    //// BUILD-UP ////

    const lineZ = ([[x0, z0], [x1, z1]]) => (x) => z0 + (x - x0) * (z1 - z0) / (x1 - x0);
    const [zBottom, zTop] = [rafterBottom, rafterTop].map(lineZ);
    const [[topX0, topZ0], [topX1, topZ1]] = rafterTop;
    const topLength = Math.hypot(topX1 - topX0, topZ1 - topZ0);
    const cosA = (topX1 - topX0)/topLength; // of the slope
    const sinA = (topZ1 - topZ0)/topLength;
    // a layer of thickness d0..d1 square to the slope on the rafters' top, from where the rafters'
    // top is at xa to where it is at xb: its ends square to the roof line too, not plumb (offset
    // along the slope's normal, which points up and back over the eave)
    const onTop = (x, d) => [x - d*sinA, 0, zTop(x) + d*cosA];
    const sheet = (xa, xb, d0, d1) => polyline(onTop(xa, d0), onTop(xb, d0), onTop(xb, d1), onTop(xa, d1))
        .close();

    // What the purlins and the blocks take out of the insulation and the inner boarding: boxes
    // around the purlins and the full blocking strips, a millimetre longer than they are, so no
    // face of a cutter lies in a face of what it cuts. The boxes for the boarding reach up to
    // the rafters: a purlin's top can be lower than the rafters where it does not notch them (the
    // ridge purlin with the ridge off the centre), and no boarding goes over a purlin
    const purlinBoxes = (above) => [...purlinSections.toArray(), ...(sharedRidgeSection ? [sharedRidgeSection] : [])]
        .map(ps => ps.bbox())
        .map(b => boxBetween([b.minX(), -OVERHANG_FRONT - 1, b.minZ() - 1], [b.maxX(), DEPTH + OVERHANG_BACK + 1, b.maxZ() + above]));
    const strip = (bottomLine, y) =>
    {
        const [b0, b1] = [bottomLine.start(), bottomLine.end()];
        const zAt = (x) => b0.z + (x - b0.x) * (b1.z - b0.z)/(b1.x - b0.x);
        return polyline([0,0,zAt(0) - 1], [blocksTo + 1,0,zAt(blocksTo + 1) - 1], [blocksTo + 1,0,zRafterBottom(blocksTo + 1) + 1], [0,0,zRafterBottom(0) + 1])
                .close()
                .extrude(PURLIN_SECTION_WIDTH + 2, [0,1,0])
                .moveY(y - 1);
    }
    const blockStrips = !INNER_BOARDING ? [] : [
        strip(frontBottomRoofLineSlope, 0),
        strip(frontBottomRoofLineSlope, DEPTH - PURLIN_SECTION_WIDTH),
        ...purlinBentLines.toArray().map(l => strip(frontBottomRoofLineSlopeInset, l.center().y - PURLIN_SECTION_WIDTH/2))
    ];
    // (the blocking is under the rafters, so it leaves the insulation whole)
    const insulationCutters = collection(purlinBoxes(0)).tmp();
    const boardingCutters = INNER_BOARDING ? collection([...purlinBoxes(REACH), ...blockStrips]).tmp() : null;

    // Insulation between the rafters, the depth of the rafters, from the outer face of the low
    // wall to the ridge (or to the outer face of the high wall; or as far as the rafters go past
    // the ridge); not in the overhangs. Over the wall it stops at the wall's top: on a steep slope
    // the rafters' underside is lower there
    layer(layers.insulation).color(INSULATION_COLOR);

    const belowWallTop = boxBetween([-WALL_DEPTH - 1, -OVERHANG_FRONT - 1, -REACH], [0, DEPTH + OVERHANG_BACK + 1, 0]).tmp();

    const insulationFrom = -WALL_DEPTH;
    const insulationTo = shed ? run + WALL_DEPTH : run + pastRidge;
    const insulationSection = polyline([insulationFrom,0,zBottom(insulationFrom)], [insulationTo,0,zBottom(insulationTo)], [insulationTo,0,zTop(insulationTo)], [insulationFrom,0,zTop(insulationFrom)])
                                .close()
                                .tmp();
    const rafterBboxes = rafterBeams.toArray().map(r => r.bbox()).sort((a, b) => a.minY() - b.minY());
    const insulation = collection(
        rafterBboxes.slice(1)
            .map((b, i) => [Math.max(rafterBboxes[i].maxY(), 0), Math.min(b.minY(), DEPTH)])
            .filter(([y0, y1]) => y1 - y0 > 1)
            .map(([y0, y1]) => insulationSection.copy().addToScene().extrude(y1 - y0, [0,1,0]).moveY(y0).name('insulation'))
    ).subtract(insulationCutters).subtract(belowWallTop);

    // Boarding on the underside of the rafters: the ceiling, between the inner faces of the walls
    // and between the purlins and the blocks
    if(INNER_BOARDING){ layer(layers.boardingInner).color('wheat'); }

    const boardingInner = !INNER_BOARDING ? null : polyline(
            [0,0,zBottom(0) - BOARDING_INNER_THICKNESS/cosA], [blocksTo,0,zBottom(blocksTo) - BOARDING_INNER_THICKNESS/cosA],
            [blocksTo,0,zBottom(blocksTo)], [0,0,zBottom(0)])
        .close()
        .extrude(DEPTH, [0,1,0])
        .subtract(boardingCutters)
        .name('boardingInner');

    // Sheathing and waterproofing on the rafters, over the whole slope with its overhangs; a gable
    // slope's are made past the ridge and cut at the roof's top, where the two slopes meet
    const sheetX1 = shed ? run + WALL_DEPTH + overhangHigh : run + RIDGE_EXTEND;
    const sheetLength = DEPTH + OVERHANG_FRONT + OVERHANG_BACK;

    layer(layers.boardingOuter).color('yellow');
    const boardingOuter = sheet(topX0, sheetX1, 0, BOARDING_OUTER_THICKNESS)
                            .extrude(sheetLength, [0,1,0])
                            .moveY(-OVERHANG_FRONT)
                            .name('boardingOuter');

    layer(layers.waterproofing).color('#333');
    const waterproofing = sheet(topX0, sheetX1, BOARDING_OUTER_THICKNESS, BOARDING_OUTER_THICKNESS + WATERPROOFING_THICKNESS)
                            .extrude(sheetLength, [0,1,0])
                            .moveY(-OVERHANG_FRONT)
                            .name('waterproofing');

    // Lats on the waterproofing, one on every rafter and up along it: from the eave to past the
    // ridge (cut at the roof's top, like the sheathing) or to the end of the rafters
    layer(layers.tileLats).color('orange');
    const latD0 = BOARDING_OUTER_THICKNESS + WATERPROOFING_THICKNESS;
    const latProfile = sheet(topX0, sheetX1, latD0, latD0 + TILE_LAT_SECTION_HEIGHT).tmp();
    // (a rafter closer to the one before than a lat is wide, as the facia rafter without an
    // overhang, gets no lat of its own)
    const rafterYs = [...new Set(rafterBboxes.map(b => Math.round((b.minY() + b.maxY())/2)))]
        .sort((a, b) => a - b)
        .reduce((ys, y) => (ys.length && y - ys[ys.length - 1] < TILE_LAT_SECTION_WIDTH) ? ys : [...ys, y], []);
    const lats = collection(rafterYs.map(y =>
        latProfile.copy().addToScene()
            .extrude(TILE_LAT_SECTION_WIDTH, [0,1,0])
            .moveY(y - TILE_LAT_SECTION_WIDTH/2)
            .name('tileLat')
    ));

    // the slope's area, overhangs included; for the other slope of a gable: the ridge purlin's
    // section and the lines of the rafters' bottom and top (x and z, in this slope's own
    // coordinates); the parts of the build-up, to cut at the top
    return {
        areaM2: slopeLength * totalPurlinLength * 1e-6, ridgeSection, rafterBottom, rafterTop,
        insulation, boardingInner, boardingOuter, waterproofing, lats
    };
}

// the layers of a slope: one of each per slope, since layer() of a name in use does not go back to it
const slopeLayers = (side) => Object.fromEntries(
    ['diagram', 'purlins', 'rafters', 'insulation', ...(INNER_BOARDING ? ['boardingInner'] : []), 'boardingOuter', 'waterproofing', 'tileLats']
        .map(l => [l, l + side]));
const LEFT_LAYERS = slopeLayers('Left');
const RIGHT_LAYERS = slopeLayers('Right');

const left = (ROOF_TYPE === 'shed')
    ? slope(SPAN, HEIGHT, OVERHANG_LEFT, OVERHANG_RIGHT, 'wall', LEFT_LAYERS)
    : slope(RIDGE_X, HEIGHT, OVERHANG_LEFT, 0, 'ridge', LEFT_LAYERS, null, SPAN - RIDGE_X, HEIGHT_RIGHT, RIDGE_EXTEND);

// the right slope of a gable: made as a left one from the right wall to the ridge, then mirrored;
// the ridge purlin is the left slope's
const right = (ROOF_TYPE === 'shed') ? null
    : slope(SPAN - RIDGE_X, HEIGHT_RIGHT, OVERHANG_RIGHT, 0, 'none', RIGHT_LAYERS, left.ridgeSection, RIDGE_X, HEIGHT, RIDGE_EXTEND);
if(right)
{
    collection(Object.values(RIGHT_LAYERS).map(l => layer(l).shapes())).mirrorX(SPAN/2).moveZ(RIGHT_WALL_Z);
}

// the right slope's lines, mirrored and raised like its shapes
const inWorld = (slopeSide, points) => points.map(([x, z]) => slopeSide === right ? [SPAN - x, z + RIGHT_WALL_Z] : [x, z]);

// Where the slopes of a gable meet: both are made past the ridge and cut along one line, from
// where the undersides of their rafters cross to where their tops cross. Every layer on the
// rafters meets on that line too (it halves the angle between the slopes), so the rafters, the
// insulation, the sheathing, the waterproofing and the lats of both slopes fit together on it
if(right)
{
    // where two lines (x and z, in each slope's own coordinates) cross, in the world
    const cross = (a, b) =>
    {
        const [[ax0, az0], [ax1, az1]] = inWorld(left, a);
        const [[bx0, bz0], [bx1, bz1]] = inWorld(right, b);
        const [adx, adz, bdx, bdz] = [ax1 - ax0, az1 - az0, bx1 - bx0, bz1 - bz0];
        const t = ((bx0 - ax0)*bdz - (bz0 - az0)*bdx) / (adx*bdz - adz*bdx);
        return [ax0 + adx*t, az0 + adz*t];
    }
    const [bx, bz] = cross(left.rafterBottom, right.rafterBottom);
    const [tx, tz] = cross(left.rafterTop, right.rafterTop);
    const length = Math.hypot(tx - bx, tz - bz);
    const [ux, uz] = [(tx - bx)/length, (tz - bz)/length]; // along the cut, up
    const [nx, nz] = (uz > 0) ? [uz, -ux] : [-uz, ux];    // square to it, to the right slope
    const far = REACH;
    const [y0, y1] = [-OVERHANG_FRONT - 10, DEPTH + OVERHANG_BACK + 10];
    // everything on one side of the cut: towards the right slope (side 1) or the left (-1)
    const beyond = (side) =>
    {
        const [ax, az] = [bx - ux*far, bz - uz*far];
        const [cx, cz] = [tx + ux*far, tz + uz*far];
        return polyline([ax, y0, az], [cx, y0, cz], [cx + side*nx*far, y0, cz + side*nz*far], [ax + side*nx*far, y0, az + side*nz*far])
                .close()
                .extrude(y1 - y0, [0,1,0])
                .tmp();
    }
    const partsOf = (slopeSide, slopeLayers) => collection(layer(slopeLayers.rafters).shapes(),
        slopeSide.insulation, slopeSide.boardingOuter, slopeSide.waterproofing, slopeSide.lats);
    partsOf(left, LEFT_LAYERS).subtract(beyond(1));
    partsOf(right, RIGHT_LAYERS).subtract(beyond(-1));

    // With the ridge off the centre the rafters of one slope reach over the ridge purlin: what is
    // under the other slope's rafters (its blocking and inner boarding) stops at their underside.
    // What a slope's rafters fill there: the wedge between the cut and their underside
    const rafterWedge = (slopeSide) =>
    {
        const [[ex, ez], [rx, rz]] = inWorld(slopeSide, slopeSide.rafterBottom); // eave end, ridge end
        const d = Math.hypot(ex - rx, ez - rz);
        return polyline([bx, y0, bz], [bx + ux*far, y0, bz + uz*far], [bx + (ex - rx)/d*far, y0, bz + (ez - rz)/d*far])
                .close()
                .extrude(y1 - y0, [0,1,0])
                .tmp();
    }
    const underRafters = (slopeSide, slopeLayers) => collection(...(slopeSide.boardingInner ? [slopeSide.boardingInner] : []),
        ...layer(slopeLayers.purlins).shapes().toArray().filter(s => !/^purlin\d*$/.test(s.name() ?? '')));
    underRafters(left, LEFT_LAYERS).subtract(rafterWedge(right));
    underRafters(right, RIGHT_LAYERS).subtract(rafterWedge(left));

    // the diagram of each slope: its rafter as it is cut, from the eave to the cut
    [[left, LEFT_LAYERS], [right, RIGHT_LAYERS]].forEach(([slopeSide, slopeLayers]) =>
    {
        const [[ebx, ebz]] = inWorld(slopeSide, slopeSide.rafterBottom);
        const [[etx, etz]] = inWorld(slopeSide, slopeSide.rafterTop);
        layer(slopeLayers.diagram).add( // layer() of a name in use does not go back to it, add() does
            polyline([ebx, 0, ebz], [bx, 0, bz], [tx, 0, tz], [etx, 0, etz]).close().name('rafterSection'));
    });
}

//// DOCS 

// isolate rafter, blocking and purlins

$pipeline('spec', function()
{
    const ridgeLine = line([0,layer('purlinsLeft')?.shapes().bbox().minY(),0], 
                           [0,layer('purlinsLeft')?.shapes().bbox().maxY(),0])
      .move(layer('raftersLeft')?.shapes().first().bbox().maxX()).dashed()
  
    const mainConstruction =  collection(
      layer('context')?.shapes(),
      layer('purlinsLeft')?.shapes(),
      layer('purlinsRight')?.shapes(),
      layer('raftersLeft')?.shapes(),
      layer('raftersRight')?.shapes(),
      ridgeLine
    )
    // every part of the roof once, lettered, the letters on the parts: the page has the list,
    // and the drawings the letters of what they draw (made here: it reads the make database).
    // Of the whole roof, its build-up too: the screws added to it are for all of it, and a list
    // of only some of its parts would count only their share of them
    const buildUp = [LEFT_LAYERS, ...(right ? [RIGHT_LAYERS] : [])]
        .flatMap(l => Object.entries(l).filter(([key]) => !['diagram', 'purlins', 'rafters'].includes(key)).map(([, name]) => layer(name)?.shapes()))
        .filter(Boolean);
    parts = make.parts(mainConstruction, ...buildUp);
    // a part in more sizes (the rafters of two slopes, the insulation between them) one line, with
    // its sizes: so the list of the whole roof fits under the drawings
    parts.list({ collapse: 1 });

    iso = mainConstruction.iso();

    const roofLayout = mainConstruction.elevation('top')
                          // along the depth not the rafters' own width (38) and what is left
                          // between them and the blocks: the numbers would lie on top of each other
                          .autoDim( { x: 0.3, offset: 500, minDistance: 60 }, { y : 0.2, offset: 1000 });
  
  return { iso, roofLayout }
})/*.show();*/

docs.create('spec')
    .pipeline('spec')
    .page('spec')
    .titleblock({ title: 'Roof', designer: 'URBUILD'})
    .view('iso')
    .shapes('iso')
    .width(0.48)
    .height(0.66)
    .autoScale()
    .caption('Main construction with purlins and rafters')
    .view('top')
    .shapes('roofLayout')
    .width(0.5)
    .height(0.68) // the titleblock is below it
    .pivot(1,1)
    .position(1,1)
    .autoScale()
    .caption()
    .contentAlign('right')
    // the parts of the roof, at the bottom of the page (left of the titleblock)
    .table('parts list', { title: 'Parts' })
    .pivot(0,0)
    .position(0,0)
    .width(0.6)
    .height(0.3)


//// ORGANIZE

//// PRODUCTS ////
// What the parts are, as products of the make database (MAKE_DATABASE). A model using this roof
// has them as its parts (make.parts()); a model that takes this component reads them as published.
// The work on each product comes from its recipe in the make database (fetch, cut, position, fit
// the insulation, lay the membrane, ...); what depends on its use here is added below (WORK).
// By id, from the sections above, and taken whatever their drawn size (fit: false): cut at an
// angle where the slopes meet, their bounding boxes are wider than their section

const slopesLayers = right ? [LEFT_LAYERS, RIGHT_LAYERS] : [LEFT_LAYERS];
const ofLayer = (key) => collection(...slopesLayers.map(l => layer(l[key]).shapes())).solids();
rafters = ofLayer('rafters');
purlins = ofLayer('purlins');
rafters.product(`sls-${RAFTER_SECTION_WIDTH}x${RAFTER_SECTION_HEIGHT}`, { fit: false, label: 'rafters' });
purlins.product(`douglas-${PURLIN_SECTION_WIDTH}x${PURLIN_SECTION_HEIGHT}`, { fit: false, label: 'purlins and their blocks' });
// a batt a little thicker than the rafters fills the space between them (180 for 170, 240 for 235);
// not insulated, it is not there (hidden: not built)
if($INSULATION === 'none') { ofLayer('insulation').hide(); }
else { ofLayer('insulation').product({ 120: 'woodfiber-flex-120', 170: 'woodfiber-flex-180', 235: 'woodfiber-flex-240' }[RAFTER_SECTION_HEIGHT], { fit: false, label: 'insulation between the rafters' }); }
ofLayer('boardingOuter').product(SHEATHING.product, { fit: false, label: SHEATHING.label });
ofLayer('waterproofing').product('breather-roof-1500x50000', { fit: false, label: 'membrane on the sheathing' });
ofLayer('tileLats').product('batten-treated-21x48', { fit: false, label: 'lats on the membrane' });

// the roof: its slopes with their overhangs, and the panels it is made in: a slope between two
// bents (its purlins at most PURLIN_MAX_LENGTH long)
ROOF_LENGTH = DEPTH + OVERHANG_FRONT + OVERHANG_BACK;
roofAreaM2 = left.areaM2 + (right ? right.areaM2 : 0);
ROOF_PANELS = slopesLayers.length * Math.ceil(ROOF_LENGTH / PURLIN_MAX_LENGTH);
make.component('roof', { unit: 'm2', size: { length: roofAreaM2*1e6 / ROOF_LENGTH, height: ROOF_LENGTH } });

// What the model does not show: the screws (the rafters on the purlins, the sheathing, the lats)
const alongSlope = (shape) => { const b = shape.bbox(); return Math.hypot(b.width(), b.height()) / 1000; };
latsLength = ofLayer('tileLats').toArray().reduce((sum, lat) => sum + alongSlope(lat), 0);
// a deeper rafter on its purlin takes a longer screw; through an insulating board the lats take one
// through it into the rafters (lat 21 + board 100 + 79 in the rafter), and hold the board
make.add(RAFTER_SECTION_HEIGHT > 170 ? 'screw-stainless-6x140' : 'screw-stainless-6x100', { pcs: 3*2*rafters.toArray().length }, { label: '3 per rafter end' });
if(!SHEATHING.insulating) { make.add('screw-stainless-4.5x50', { pcs: Math.ceil(12*roofAreaM2) }, { label: 'sheathing: 12 per m2' }); }
make.add(SHEATHING.insulating ? 'screw-stainless-8x200' : 'screw-stainless-5x80', { pcs: Math.ceil(latsLength/0.3) }, { label: 'lats: every 300 mm' });

//// WORK ////
// What the recipes of the products do not say, because it depends on how they are used here: the
// rafter positions marked out on the purlins, and the work on each panel as a whole (squared,
// handled and installed as one: as many as the roof is large), finished on site
purlinsLength = purlins.toArray().filter(p => /^purlin\d*$/.test(p.name() ?? '')).reduce((sum, p) => sum + p.bbox().maxSize(), 0) / 1000;
make.add('mark_out', { length: purlinsLength }, { label: 'rafter positions on the purlins' });
make.add('square_up', { pcs: ROOF_PANELS }, { label: 'panels' });
make.add('handle', { pcs: ROOF_PANELS }, { label: 'panels' });
make.add('install_roof', { pcs: ROOF_PANELS }, { label: 'panels' });
make.add('finish_on_site', { area: roofAreaM2 }, { label: 'roof' });

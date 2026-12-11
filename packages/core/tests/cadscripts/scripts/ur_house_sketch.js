// urhousesketch
// Sketch design for URHOUSE

$PARAMS.define('WIDTH', 'number', { label: "Width", units: "mm", order: 0, default: 5000, minimum: 2000, maximum: 10000, multipleOf: 10 });
$PARAMS.define('HEIGHT', 'number', { label: "Height", units: "mm", order: 0, default: 6500, minimum: 2000, maximum: 10000, multipleOf: 10 });
// DEPTH up to 12 m: the mesh kernel's booleans fail more and more on longer walls (the roof no longer cut out of them)
$PARAMS.define('DEPTH', 'number', { label: "Depth", units: "mm", order: 0, default: 6050, minimum: 2000, maximum: 12000, multipleOf: 10 });
//$PARAMS.define('MAIN_FACADE', 'options', { label: "Main Facade side", order: 1, default: "Front", options: ["Front","Left","Right","Back"] });


$PARAMS.define('ROOF_TYPE', 'options', { label: "Roof Type", group: 'roof', default: "gable", options: ["gable","shed"] });
$PARAMS.define('ROOF_ANGLE', 'number', { label: "Roof Angle", group: 'roof', default: 45, minimum: 10, maximum: 60, multipleOf: 1 });
$PARAMS.define('ROOF_RIDGE_AT_PERC', 'number', { label: "Ridge at perc", group: 'roof', default: 40, minimum: 20, maximum: 80, multipleOf: 1 });
$PARAMS.define('ROOF_RIDGE_SLOPES_SAME', 'options', { label: "Ride slopes same", group: 'roof', default: "angle", options: ["angle","height"] });

$PARAMS.define('OVERHANGS_SAME', 'boolean', { label: "Overhangs same", group: 'roof', default: false });
$PARAMS.define('OVERHANG_SIZE', 'number', { label: "Overhangs Size", group: 'roof', units: "mm", default: 500, minimum: 0, maximum: 2000, multipleOf: 10 });
$PARAMS.define('OVERHANG_FRONT', 'number', { label: "Overhang Front", group: 'roof', units: "mm", default: 500, minimum: 0, maximum: 2000, multipleOf: 10 });
$PARAMS.define('OVERHANG_LEFT', 'number', { label: "Overhang Left", group: 'roof', units: "mm", default: 1000, minimum: 0, maximum: 2000, multipleOf: 10 });
$PARAMS.define('OVERHANG_RIGHT', 'number', { label: "Overhang Right", group: 'roof', units: "mm", default: 1000, minimum: 0, maximum: 2000, multipleOf: 10 });
$PARAMS.define('OVERHANG_BACK', 'number', { label: "Overhang Back", group: 'roof', units: "mm", default: 1000, minimum: 0, maximum: 2000, multipleOf: 10 });
//$PARAMS.define('GENERATE_OPENINGS', 'boolean', { label: "Openings", order: 0, default: true });


//$PARAMS.define('ENERGY_CALC', 'boolean', { label: "Energy calculation", group: 'energy', default: false });
//$PARAMS.define('ENERGY_AZIMUTH', 'number', { label: "azimuth", group:'energy', units: "deg", default: 0, minimum: 0, maximum: 360, multipleOf: 1 });

//// OPENINGS ////

$PARAMS.define('OPENINGS_AUTO_MODE', 'boolean', { default: true, label: 'automatic openings', 'group' : 'openings' });

$PARAMS.defineObject('Opening', {
    name:   'text',
    wall:   ['front','right','back','left'],
    left:   { type:'number', label:'From corner', min:0,   max:12000, step:1, default:1000, units:'mm' },
    sill:   { type:'number', label:'Sill',        min:0,   max:12000,  step:1, default:900,  units:'mm' },
    width:  { type:'number', label:'Width',       min:300, max:3000,  step:1, default:1200, units:'mm' },
    height: { type:'number', label:'Height',      min:300, max:3000,  step:1, default:1300, units:'mm' },
});

$PARAMS.define('OPENINGS', 'list', {
    of:    'Opening',
    label: 'Openings',
    group: 'openings',
    default: [],
});

// what the client takes from the builder; the client does the rest (see SCENARIO_PHASES)
$PARAMS.define('SCENARIO', 'options', { label: "Scenario", group: 'build scenario', default: "Full Service", options: ["Full Service", "DIY Casco Afbouw", "DIY Bouwpakket", "DIY Full"] });
// how well the walls and the roof are insulated (see INSULATION_LEVELS)
$PARAMS.define('INSULATION', 'options', { label: "Insulation", group: 'build-up', default: "Medium (Rc 5/6)", options: ["None", "Light (Rc 3)", "Medium (Rc 5/6)", "Heavy (Rc 8)"] });


//// PARAMS ////

WIDTH = $WIDTH; // outside width of house (excluding overhangs)
HEIGHT = $HEIGHT; // total outside height of house in mm
DEPTH = $DEPTH; // outside depth of house (excluding overhangs)


ROOF_TYPE = $ROOF_TYPE;
ROOF_ANGLE = $ROOF_ANGLE; // angle of left slope

ROOF_RIDGE_AT_PERC = $ROOF_RIDGE_AT_PERC; // from left
ROOF_RIDGE_SLOPES_SAME = $ROOF_RIDGE_SLOPES_SAME; // or height

SCENARIO = $SCENARIO; // what the client takes from the builder: see SCENARIO_PHASES
INSULATION = $INSULATION;

OVERHANGS_SAME = $OVERHANGS_SAME;
OVERHANG_SIZE = $OVERHANG_SIZE; // parallel to ground plane
OVERHANG_FRONT = $OVERHANG_FRONT;
OVERHANG_BACK = $OVERHANG_BACK;
OVERHANG_LEFT = $OVERHANG_LEFT;
OVERHANG_RIGHT = $OVERHANG_RIGHT;

//// PARAM BEHAVIOURS ////
$PARAMS.ROOF_RIDGE_AT_PERC.visibleIf(ROOF_TYPE === 'gable');
$PARAMS.ROOF_RIDGE_SLOPES_SAME.visibleIf(ROOF_TYPE === 'gable');

$PARAMS.OVERHANG_SIZE.visibleIf(OVERHANGS_SAME);
$PARAMS.OVERHANG_FRONT.visibleIf(!OVERHANGS_SAME);
$PARAMS.OVERHANG_BACK.visibleIf(!OVERHANGS_SAME);
$PARAMS.OVERHANG_LEFT.visibleIf(!OVERHANGS_SAME);
$PARAMS.OVERHANG_RIGHT.visibleIf(!OVERHANGS_SAME);

// $PARAMS.ENERGY_AZIMUTH.visibleIf($ENERGY_CALC);

//// INTERACTIVE DIMENSION LINES ////

line([0,0,0],[WIDTH,0,0]).dim({ offset: 1000 }).param('WIDTH');
line([0,0,0],[0,DEPTH,0]).dim({ offset: -1000 }).param('DEPTH');


//// SETTINGS ////
MIN_WALL_HEIGHT = 1000;

// Per insulation level: the preset of the wall and roof components (timberwall, ur_roof), and how
// thick they make the walls and the roof (mm), for the shape of the house and its net floor area.
// Rc (m2K/W, estimated) walls / roof; the minimum for a new home is 4.7 / 6.3 (Bbl):
//   None    not insulated, no lining: a shed, unheated
//   Light   SLS 120 with wood wool: 2.8 / 2.9, a garden room or a studio, not a home
//   Medium  SLS 235 with wood wool, a board of 60 on the rafters: 5.3 / 6.7, a home
//   Heavy   SLS 235 with wood wool and a board of 100 outside: 7.7 / 7.7, room to spare for BENG
// The wall: the frame, its sheathing and its lining. The roof: rafters, board, membrane, lats and
// the tiles on them (36)
INSULATION_LEVELS = {
    'None': { preset: 'none', wall: 140, roof: 200 },
    'Light (Rc 3)': { preset: 'rc3', wall: 150, roof: 200 },
    'Medium (Rc 5/6)': { preset: 'rc5', wall: 265, roof: 355 },
    'Heavy (Rc 8)': { preset: 'rc8', wall: 350, roof: 395 },
};
INSULATION_LEVEL = INSULATION_LEVELS[INSULATION] ?? INSULATION_LEVELS['Medium (Rc 5/6)'];
WALL_THICKNESS = INSULATION_LEVEL.wall;
ROOF_THICKNESS = INSULATION_LEVEL.roof;
ROOF_MINIMUM_HEIGHT = 500;
FLOOR_THICKNESS = 300;

GROUNDFLOOR_HEIGHT = 2700;

FIRST_FLOOR_START = GROUNDFLOOR_HEIGHT + FLOOR_THICKNESS;
STOREY_HEIGHT_MIN = 1500; // minimum
STOREY_HEIGHT = 2400; 


//// CALCULATED ////

groundFloorMin = GROUNDFLOOR_HEIGHT+FLOOR_THICKNESS+STOREY_HEIGHT_MIN;
NUM_FLOORS = (HEIGHT < groundFloorMin) ? 1 : 
                (HEIGHT < groundFloorMin + STOREY_HEIGHT) ? 2 : 3; // NOTE:  STOREY_HEIGHT_MIN not used

//// MODEL ////

layer('diagram').color('blue');

// shed: one side pitch
if(ROOF_TYPE === 'shed')
{
    roofLineOutside = line([0,0,0],[WIDTH,0,Math.tan(toRad(ROOF_ANGLE))*WIDTH])
}
else {

    roofLineRidgePoint = point(
        [WIDTH*ROOF_RIDGE_AT_PERC/100,
        0,
        Math.tan(toRad(ROOF_ANGLE))*WIDTH*ROOF_RIDGE_AT_PERC/100]);

    roofLineOutside = polyline(
            [0,0,0],
            roofLineRidgePoint,
            [WIDTH,0,
                (ROOF_RIDGE_SLOPES_SAME === 'angle')
                ? roofLineRidgePoint.z - (WIDTH*(100-ROOF_RIDGE_AT_PERC)/100) * Math.tan(toRad(ROOF_ANGLE))
                : 0]
            )
}


// We got a roof line. Now position it to achieve total height (if possible)
roofLineOutside.moveZ(-roofLineOutside.bbox().minZ());

// Test if roof already exceeds maximum height
if(roofLineOutside.bbox().maxZ() > (HEIGHT - MIN_WALL_HEIGHT))
{
    print(`Your roof already exceeds given total height of ${HEIGHT} mm (and minimal wall height of ${MIN_WALL_HEIGHT}).
    Please lower roof angle if you want to stay under that height!`);
    // Higher roof line to realize min wall height
    roofLineOutside.moveZ(MIN_WALL_HEIGHT)
}
else {
    // move roof line up to get to maximum height
    roofLineOutside.moveZ(HEIGHT - roofLineOutside.bbox().maxZ());
}

// Make roofLineInside
roofLineOutsideOffsetted = roofLineOutside
                        .copy().offset(-ROOF_THICKNESS, null, [0,-1,0]) // Make sure we set plane normal for offset for shed
                        .hide();

roofLineInsideLeft = roofLineOutsideOffsetted
                        .edges().first()
                        .copy().extendTo(line([0,0,-100000],[0,0,150000]).tmp());


roofLineInsideRightEdgeTmp = roofLineOutsideOffsetted.edges().last().copy().hide();

if(ROOF_TYPE === 'gable')
{
    roofLineInsideRight = roofLineInsideRightEdgeTmp
                                // math solution
                                .copy().extend(
                                    roofLineInsideRightEdgeTmp.direction().scaled(1/roofLineInsideRightEdgeTmp.bbox().width())
                                        .scaled(WIDTH-roofLineInsideRightEdgeTmp.end().x)
                                        .length()
                                    ,
                                    'end'
                                )
}
else {
    // Shed, there is no right, but left needs to be cut
    roofLineInsideLeft = roofLineInsideLeft.cutoff('x', WIDTH).copy();
}

// Make wall lines (if any height available) - to full height of roof for cutting
wallLeftLine = (roofLineOutside.distance([0,0,0]) > 0 )
                    ? line([0,0,0],roofLineOutside.start())
                    : null;
wallRightLine = (roofLineOutside.distance([WIDTH,0,0]) > 0 )
                    ? line([WIDTH,0,0],roofLineOutside.end())
                    : null;


//// ROOF OVERHANGS ////

// NOTE: We don't include overhangs in house width/depth

ROOF_ANGLE_LEFT = ROOF_ANGLE;

ROOF_ANGLE_RIGHT = (ROOF_TYPE === 'gable')
                        ? (ROOF_RIDGE_SLOPES_SAME === 'angle')
                             ? ROOF_ANGLE_LEFT
                             : roofLineInsideRight.direction().angle([1,0,0]) // in degrees
                        : -ROOF_ANGLE_LEFT;

if(OVERHANGS_SAME)
{
    OVERHANG_FRONT = OVERHANG_LEFT = OVERHANG_RIGHT = OVERHANG_BACK = OVERHANG_SIZE;
}

// Special case: if overhang is zero we set facia flush with facade (special details)
roofLineInsideLeftOverhang = (OVERHANG_LEFT === 0)
                                ? roofLineInsideLeft.copy()
                                : roofLineInsideLeft
                                    .copy()
                                    .extend(OVERHANG_LEFT/Math.cos(toRad(ROOF_ANGLE_LEFT)), 'start');

if(ROOF_TYPE === 'gable')
{
    roofLineInsideRightOverhang = (OVERHANG_RIGHT === 0)
                                ? roofLineInsideRight.copy()
                                : roofLineInsideRight
                                    .copy()
                                    .extend(OVERHANG_RIGHT/Math.cos(toRad(ROOF_ANGLE_RIGHT)), 'end')

}
else if(ROOF_TYPE === 'shed')
{
    // no right side, extend left roof line to end
    roofLineInsideRightOverhang = null;
    if(OVERHANG_RIGHT > 0)
    {
        roofLineInsideLeftOverhang.extend(Math.cos(toRad(ROOF_ANGLE_RIGHT))*OVERHANG_RIGHT, 'end')
    }
}

layer('diagram').shapes().hide();


//// ROOF 3D ////

layer('roof').color('red');

roofLineInsideOverhangsSingle = (ROOF_TYPE === 'gable')
                ? polyline(
                        roofLineInsideLeftOverhang.start(),
                        roofLineInsideLeftOverhang.end(),
                        roofLineInsideRightOverhang.end()
                        ).hide()
                : roofLineInsideLeftOverhang.copy().hide(); // hide(), not tmp(): the roof is made from this line, and tmp() would carry over to it

if(ROOF_TYPE === 'gable')
{
    roofLineOutsideOverhangs = roofLineInsideOverhangsSingle
        .copy().offset( ROOF_THICKNESS, null, [0,1,0])
    //.hide()
}
else {
    // offsetted for (Line) Edge is instable - TODO: Fix in Core
    roofLineOutsideOverhangs = roofLineInsideOverhangsSingle
        .copy().move(roofLineInsideOverhangsSingle.direction(true).rotateY(-90).scaled(ROOF_THICKNESS))
}

if(ROOF_TYPE == 'gable')
{
    roofLineOutsideOverhangsVerts = collection();
    // BUG: disordered wire after offset
    // Get Vertices and sort
    // TODO: FIX IN CORE
    roofLineOutsideOverhangs.edges().forEach((e,i) =>
    {
        roofLineOutsideOverhangsVerts.add(e.start(),e.end());
    })
    roofLineOutsideOverhangsVerts =
    roofLineOutsideOverhangsVerts.unique().sort((v1,v2) => v1.x - v2.x)

    roofLineOutsideOverhangs = polyline(roofLineOutsideOverhangsVerts.toArray())
                            .hide();

}

// A side without overhang ends flush with the facade; one with an overhang ends at the overhang.
// Always made: it was only made when the left overhang was 0 or the right one was not, so a left
// overhang without a right one left the roof without its outside line
{
    if(ROOF_TYPE === 'shed')
    {
        roofLineOutsideOverhangsChecked = line(
            OVERHANG_LEFT === 0 ? roofLineOutside.start() : roofLineOutsideOverhangs.start(),
            OVERHANG_RIGHT === 0 ? roofLineOutside.end() : roofLineOutsideOverhangs.end()
        )
    }
    else if(ROOF_TYPE === 'gable')
    {
        roofLineOutsideOverhangsChecked = polyline(
            OVERHANG_LEFT === 0 ? roofLineOutside.start() : roofLineOutsideOverhangs.start(),
            roofLineOutside.vertices()[1],
            OVERHANG_RIGHT === 0 ? roofLineOutside.end() : roofLineOutsideOverhangs.end()
        )
    }
    roofLineOutsideOverhangsChecked.hide();
}

roofSolids = collection(
                roofLineInsideOverhangsSingle // NOTE: 2 Solids if gable, 1 if shed - make into collection always
                .copy().loft(roofLineOutsideOverhangsChecked, true)
                .extrude(DEPTH+OVERHANG_FRONT+OVERHANG_BACK, [0,1,0])
                .moveY(-OVERHANG_FRONT)
                .color('#544412'));

roofSolids
    .forEach(
        s =>
        {
            if(s.bbox().minZ() < ROOF_MINIMUM_HEIGHT)
            {
                print(`A roof overhang is lower than the minimum "${ROOF_MINIMUM_HEIGHT}". Cut off!`)
                s.cutoff('z', ROOF_MINIMUM_HEIGHT)
            }
        });



// Make sure roofs is minimal from ground plane
//roofSolid.cutOff('z', ROOF_MINIMUM_HEIGHT)

//// 3D WALLS ///

// first front/back then sides

layer('walls').color('#f1c232')

frontWallVerts = [wallLeftLine.start(),
                roofLineInsideLeft.start(),
                roofLineInsideLeft.end()]
if(ROOF_TYPE == 'gable')
{
    frontWallVerts.push(roofLineInsideRight.end())
}
frontWallVerts.push(wallRightLine.start().copy())

wallFrontFace = polyline(frontWallVerts)
            .toFace();
wallFront = wallFrontFace
            .extrude(WALL_THICKNESS, [0,1,0])

wallBack = wallFront.copy().moveY(DEPTH-WALL_THICKNESS)
// copy() first: extruding the diagram lines themselves would leave the side walls on the
// 'diagram' layer (a shape stays on its source's layer), while a copy is made on the active
// one - which is what puts the whole house on 'walls'.
wallLeft = wallLeftLine
            .copy()
            .extrude(DEPTH-WALL_THICKNESS*2, [0,1,0])
            .moveY(WALL_THICKNESS)
            .extrude(WALL_THICKNESS, [1,0,0])
            .subtract(roofSolids)

wallRight = ((ROOF_TYPE === 'gable') ? wallRightLine.copy() : line([WIDTH,0,0],roofLineInsideLeft.end()))
            .extrude(DEPTH-WALL_THICKNESS*2, [0,1,0])
            .moveY(WALL_THICKNESS)
            .extrude(WALL_THICKNESS, [-1,0,0])
            .subtract(roofSolids)

//// OPENINGS ////
// We take a data-first approach - first generating the data then the geometry (and do checks)

layer('openings').color('green');

newOpenings = [];

if($OPENINGS_AUTO_MODE)
{
    // front door
    newOpenings.push({ wall: 'front', name: 'Frontdoor', width: 1000, height: 2150, left: WIDTH/2-1000/2, sill: 0 });
    // back glazing
    newOpenings.push({ wall: 'back', name: 'SlidingdoorBack', width: 2000, height: 2150, left: WIDTH/2-2000/2, sill: 0 });

    // generate openings for side walls
    GF_HEIGHT = GROUNDFLOOR_HEIGHT+FLOOR_THICKNESS;
    LEVEL_HEIGHT = STOREY_HEIGHT+FLOOR_THICKNESS;
    LEVEL_HEIGHT_MIN = 1500;
    WINDOW_WIDTH = 800;
    WINDOW_HEIGHT_GF = 2000;
    WINDOW_HEIGHT_FL = 1000;
    WINDOW_LEVEL_SILL = 800;
    
    WINDOW_SPACING_MIN = 800; // at least this much wall between windows, and between a window and the inside corner

    WINDOW_ROOF_MARGIN = 200; // at least this much wall between the top of a front/back window and the roof

    // Ground floor: a window wherever the wall leaves room for one, also under a low roof
    WINDOW_LINTEL = 300; // wall above a ground-floor window: up to the roof, or to the ground floor's ceiling
    WINDOW_HEIGHT_MIN = 600; // a lower window is left out
    WINDOW_DOOR_SPACING = 400; // at least this much wall between a gable window and the door, or the inside corner
    WINDOW_WIDTH_MIN = 500; // a gable window narrows down to this where the wall next to the door is short

    // Height of the underside of the roof above x, read from the top of the front wall outline
    function insideRoofZ(x)
    {
      const top = frontWallVerts.slice(1, -1);
      return top.slice(1).reduce((z, b, i) =>
        {
          const a = top[i];
          return (x >= a.x && x <= b.x) ? a.z + (b.z - a.z)*(x - a.x)/(b.x - a.x) : z;
        }, 0);
    }

    // A front/back window fits if both its top corners stay under the roof
    function fitsUnderRoof(o)
    {
      const xs = (o.wall === 'front') ? [o.left, o.left + o.width] : [WIDTH - o.left - o.width, WIDTH - o.left];
      return xs.every(x => insideRoofZ(x) >= o.sill + o.height + WINDOW_ROOF_MARGIN);
    }

    // Positions (left, along the wall) of as many windows as fit between from and to, evenly spaced
    // with at least spacing between them and at both ends
    function evenly(from, to, spacing, width = WINDOW_WIDTH)
    {
      const length = to - from;
      const count = Math.max(0, Math.floor((length - spacing) / (width + spacing)));
      const gap = (length - count*width) / (count + 1);
      return new Array(count).fill().map((n, i) => Math.round(from + gap + i*(width + gap))); // whole mm
    }

    // The ground-floor window under a clear height (to the roof, at most the ground floor's ceiling):
    // down to the floor when there is room (sill 0: fixed glass), else on a sill (an opening window);
    // none when even that is too low
    function windowUnder(clearHeight)
    {
      const room = Math.min(clearHeight, GROUNDFLOOR_HEIGHT) - WINDOW_LINTEL;
      if(room >= WINDOW_HEIGHT_GF) return { sill: 0, height: WINDOW_HEIGHT_GF };
      const onSill = Math.floor((room - WINDOW_LEVEL_SILL) / 10) * 10;
      return (onSill >= WINDOW_HEIGHT_MIN) ? { sill: WINDOW_LEVEL_SILL, height: onSill } : null;
    }

    // Ground floor of an eaves wall (left, right): along the inside length, as high as the wall allows
    function groundFloorWindowsEaves(wall, wallShape)
    {
      const fit = windowUnder(wallShape.bbox().height());
      if(!fit) return;
      evenly(WALL_THICKNESS, DEPTH - WALL_THICKNESS, WINDOW_SPACING_MIN)
        .forEach(left => newOpenings.push({ wall, left, width: WINDOW_WIDTH, ...fit }));
    }

    // Ground floor of a gable (front, back): left and right of its door, each as high as the roof
    // above it allows
    function groundFloorWindowsGable(wall, door)
    {
      const roofAbove = (left, width) => Math.min(...((wall === 'front') ? [left, left + width] : [WIDTH - left - width, WIDTH - left]).map(insideRoofZ));
      [[WALL_THICKNESS, door.left], [door.left + door.width, WIDTH - WALL_THICKNESS]]
        .flatMap(([from, to]) =>
        {
          // a short stretch of wall gets one narrower window
          const width = Math.min(WINDOW_WIDTH, Math.floor((to - from - 2*WINDOW_DOOR_SPACING) / 10) * 10);
          return (width < WINDOW_WIDTH_MIN) ? [] : evenly(from, to, WINDOW_DOOR_SPACING, width).map(left => ({ left, width }));
        })
        .map(o => ({ ...o, fit: windowUnder(roofAbove(o.left, o.width)) }))
        .filter(o => o.fit)
        .forEach(o => newOpenings.push({ wall, left: o.left, width: o.width, ...o.fit }));
    }

    function generateWindows(wall, floor)
    {
      // floor 0=GF, 1=first floor
      // As many windows of WINDOW_WIDTH as fit on the inside length of the wall, spaced evenly
      const alongWidth = (wall === 'front' || wall === 'back');
      const insideLength = (alongWidth ? WIDTH : DEPTH) - 2*WALL_THICKNESS;
      const count = Math.max(0, Math.floor((insideLength - WINDOW_SPACING_MIN) / (WINDOW_WIDTH + WINDOW_SPACING_MIN)));
      const spacing = (insideLength - count*WINDOW_WIDTH) / (count + 1);
      const sillHeight = (floor === 0) ? 0 : WINDOW_LEVEL_SILL;
      // an eaves wall: no higher than the wall leaves room for, under the roof (a gable: fitsUnderRoof below)
      const fullHeight = (floor === 0) ? WINDOW_HEIGHT_GF : WINDOW_HEIGHT_FL;
      const wallTop = alongWidth ? 0 : ((wall === 'left') ? wallLeft : wallRight).bbox().height();
      const windowHeight = alongWidth ? fullHeight
                              : Math.min(fullHeight, Math.floor((wallTop - sillHeight - Math.max(0, floor)*LEVEL_HEIGHT - WINDOW_LINTEL) / 10) * 10);
      if(windowHeight < WINDOW_HEIGHT_MIN) return;

      new Array(count).fill()
          .map((n, i) => (
            {
                wall: wall,
                left: Math.round(WALL_THICKNESS + spacing + i*(WINDOW_WIDTH + spacing)), // whole mm: the OPENINGS param steps by 1
                sill: sillHeight + (Math.max(0,floor))*LEVEL_HEIGHT, // from bottom of wall, not level
                width: WINDOW_WIDTH,
                height: windowHeight
            }))
          .filter(o => !alongWidth || fitsUnderRoof(o))
          .forEach(o => newOpenings.push(o));
    }

    // ground floor: the eaves walls along their length, the gables next to their doors
    groundFloorWindowsEaves('left', wallLeft);
    groundFloorWindowsEaves('right', wallRight);
    groundFloorWindowsGable('front', newOpenings.find(o => o.name === 'Frontdoor'));
    groundFloorWindowsGable('back', newOpenings.find(o => o.name === 'SlidingdoorBack'));

    // upper floors per wall, for a floor if there
    numLevelsWallLeft = Math.floor((wallLeft.bbox().height() - GF_HEIGHT)/LEVEL_HEIGHT);
    // add one if last etage is bigger than LEVEL_HEIGHT_MIN
    if(wallLeft.bbox().height() - GF_HEIGHT - numLevelsWallLeft*LEVEL_HEIGHT > LEVEL_HEIGHT_MIN) numLevelsWallLeft++;
    
    if(numLevelsWallLeft > 0) new Array(numLevelsWallLeft).fill().forEach((n, fl) => generateWindows('left', fl+1));

    numLevelsWallRight = Math.floor((wallRight.bbox().height() - GF_HEIGHT)/LEVEL_HEIGHT);
    if(wallRight.bbox().height() - GF_HEIGHT - numLevelsWallRight*LEVEL_HEIGHT > LEVEL_HEIGHT_MIN) numLevelsWallRight++;
    if(numLevelsWallRight > 0) new Array(numLevelsWallRight).fill().forEach((n, fl) => generateWindows('right', fl+1));

    // front and back: first floor and up, as far as the windows fit under the roof
    numLevelsFrontBack = Math.max(0, Math.ceil((HEIGHT - GF_HEIGHT)/LEVEL_HEIGHT));
    new Array(numLevelsFrontBack).fill().forEach((n, fl) =>
      {
        generateWindows('front', fl+1);
        generateWindows('back', fl+1);
      });

  
}

// Each wall seen from outside: `left` is measured from its left-hand corner, along the wall.
//   start   the left-hand corner on the outside face, at ground level
//   dir     the direction `left` runs in
//   axis    the world axis the wall runs along (what the handle is dragged along)
//   length  how long the wall is
WALL_NAME_TO_ORIENTATIONS = {
    front: { start: [0, 0, 0],         dir: [1, 0, 0],  axis: 'x', length: WIDTH, shape: wallFront },
    back:  { start: [WIDTH, DEPTH, 0], dir: [-1, 0, 0], axis: 'x', length: WIDTH, shape: wallBack },
    left:  { start: [0, DEPTH, 0],     dir: [0, -1, 0], axis: 'y', length: DEPTH, shape: wallLeft },
    right: { start: [WIDTH, 0, 0],     dir: [0, 1, 0],  axis: 'y', length: DEPTH, shape: wallRight },
};

function placeOpening(opening, i)
{
    const OPENING_MARGIN = 300;
    const FRAME_DEPTH = 100;                                   // how deep the frame goes into the wall
    const FRAME_THICKNESS = 100;                               // width of the frame members
    const FRAME_INSET = (WALL_THICKNESS - FRAME_DEPTH) / 2;    // centred in the wall
    const wall = WALL_NAME_TO_ORIENTATIONS[opening.wall] ?? WALL_NAME_TO_ORIENTATIONS.front;

    // A point on the wall: `along` from its left-hand corner, `up` from the ground.
    // vector() makes a fresh Vector each time: scale() and add() change the one they are called on
    const onWall = (along, up) => vector(wall.dir).scale(along).add(wall.start).add([0, 0, up]);

    // diagram rectangle
    const r = rectbetween(
                onWall(opening.left, opening.sill),
                onWall(opening.left + opening.width, opening.sill + opening.height));

    // TODO: protect against rectangle outside the wall
    // the hole in the wall
    const subBox = r.copy().extrude(1000).move(r.normal().reverse().scale(500));
    wall.shape.subtract(subBox.hide());

    // the frame: make.frame() builds it like one in the front wall, at the origin: along +x,
    // up +z and FRAME_DEPTH into the house (+y). Turn it about the origin until "along" is this
    // wall's dir (front 0°, right 90°, back 180°, left -90°); "into the house" turns with it.
    const angle = Math.atan2(wall.dir[1], wall.dir[0]) * 180 / Math.PI;
    const inward = [-wall.dir[1], wall.dir[0], 0];
    const frame = make.frame(opening.width, opening.height, FRAME_DEPTH, FRAME_THICKNESS)
        .rotateZ(angle, [0, 0, 0])                             // about the origin: a collection turns about its own centre by default
        .move(onWall(opening.left, opening.sill))
        .move(vector(inward).scale(FRAME_INSET));

    if(!$OPENINGS_AUTO_MODE)
    {
        // Where the handle (the middle of the opening) may go, measured along the wall
        const middleMin = opening.width/2 + OPENING_MARGIN;
        const middleMax = Math.max(middleMin, wall.length - opening.width/2 - OPENING_MARGIN);

        // ...and the same in world coordinates along the wall's axis, for range()
        const axisIndex = (wall.axis === 'x') ? 0 : 1;
        const [a, b] = [onWall(middleMin, 0), onWall(middleMax, 0)].map(v => v.toArray()[axisIndex]);

        // Dragging towards +x/+y adds to `left` when the wall runs that way, and takes off when not
        const sign = wall.dir[axisIndex];

        const middle = onWall(opening.left + opening.width/2, opening.sill + opening.height/2);

        $handle()
            .minimized()
            .param(`OPENINGS[${i}]`, (param, handle) => { param.left += sign * handle.du; }, { sign })
            .at(middle.x, middle.y, middle.z)
            .along(wall.axis)
            .range(Math.min(a, b), Math.max(a, b));
    }

    return { rect: r, frame };
}

openings = ($OPENINGS_AUTO_MODE) ? newOpenings : $OPENINGS;

openingShapes = openings.map((o,i) => placeOpening(o,i));

if($OPENINGS_AUTO_MODE)
{
  // auto mode: script own the openings. update.
  $PARAMS.OPENINGS.set(openings, { rerun: false });
}


//// FLOORS AND GROUND PLANE

layer('floors').color('purple');

groundPlane = planebetween([0,0,0],[WIDTH, DEPTH, 0])
                .color('#444');

// Height of the underside of the roof above x, on the outline of the front wall (its top runs
// from x 0 to WIDTH: one slope for a shed, two for a gable)
roofUnderside = frontWallVerts.slice(1, -1).map(v => [v.x, v.z]);
roofUndersideMaxZ = Math.max(...roofUnderside.map(([x, z]) => z));

// Where along x the underside of the roof is at least z: one stretch, as the roof only rises
// to its highest point and falls from there. Per slope the part at or above z, then the hull of those
function underRoofAt(z)
{
    const stretches = roofUnderside.slice(1)
        .map(([x2, z2], i) =>
        {
            const [x1, z1] = roofUnderside[i];
            const xAt = (x1 === x2 || z1 === z2) ? x1 : x1 + (x2 - x1) * (z - z1) / (z2 - z1); // where this slope passes z
            if (z1 >= z && z2 >= z) return [x1, x2];
            if (z1 >= z) return [x1, xAt];
            if (z2 >= z) return [xAt, x2];
            return null;
        })
        .filter(Boolean);
    return (stretches.length === 0) ? null
        : [Math.min(...stretches.map(s => s[0])), Math.max(...stretches.map(s => s[1]))];
}

// The upper floors: each where it leaves at least STOREY_HEIGHT_MIN under the highest point of
// the roof, and only as wide as it fits under the roof (the slope of a shed or the eaves of a
// gable cut it short), so also a shed with a low side gets its floor on the high side
new Array(NUM_FLOORS-1).fill()
    .map((n, i) => GROUNDFLOOR_HEIGHT + i * (STOREY_HEIGHT + FLOOR_THICKNESS)) // underside of each floor
    .filter(z => roofUndersideMaxZ - (z + FLOOR_THICKNESS) >= STOREY_HEIGHT_MIN)
    .forEach((z, i) =>
    {
        const [x1, x2] = underRoofAt(z + FLOOR_THICKNESS);
        const from = Math.max(WALL_THICKNESS, x1);
        const to = Math.min(WIDTH - WALL_THICKNESS, x2);
        if (to - from > 0)
        {
            boxbetween([from, WALL_THICKNESS, z], [to, DEPTH - WALL_THICKNESS, z + FLOOR_THICKNESS])
                .color('brown')
                .name('floor' + (i + 1));
        }
    });

// The storeys as built: an upper floor is only made where the roof leaves room for it, so the
// count from HEIGHT above can be too high
NUM_FLOORS = 1 + layer('floors').shapes().filter(s => s.name().startsWith('floor')).length;


//// ORGANIZE ////

layer('diagram').shapes().hide();

layer('walls');
wallsCombined = collection(wallLeft, wallFront, wallRight, wallBack)
            .union()
            .color('#f1c232')
            .name('walls');


//// STATS TABLE ////

gutterHeightMax = Math.round(Math.max(roofLineOutsideOverhangsChecked.start().z, roofLineOutsideOverhangsChecked.end().z));
gutterHeightMin = Math.round(roofLineOutsideOverhangsChecked.bbox().minZ());
// floor areas in m2: the ground floor from the walls (groundPlane on the floors layer is the outside
// footprint, not a floor), the upper floors from their top faces (cut off by the roof)
upperFloors = layer('floors').shapes().filter(s => s.name().startsWith('floor'));
groundFloorAreaNet = Math.round((WIDTH-2*WALL_THICKNESS)*(DEPTH-2*WALL_THICKNESS)*1e-6);
upperFloorsArea = upperFloors.reduce((agg,s) => agg + (s.select('F||top').area()*1e-6 || 0), 0); // m2, as built
floorAreaNet = Math.round((WIDTH-2*WALL_THICKNESS)*(DEPTH-2*WALL_THICKNESS)*1e-6 + upperFloorsArea);
floorAreaGross = Math.round(WIDTH*DEPTH*1e-6
                + upperFloors.reduce((agg,s) => agg + (s.select('F||top').copy().tmp().offset(WALL_THICKNESS).area()*1e-6 || 0), 0));
volumeNet = Math.round((wallFrontFace.copy().tmp().extrude(DEPTH,[0,1,0]).volume()
                - wallsCombined.volume()) * 1e-9); // mm3 => m3


calc.table(
'stats',
[
    ['Width','from outside', WIDTH, 'mm' ],
    ['Depth','from outside', DEPTH, 'mm' ],
    ['Height','~ maximum height', HEIGHT, 'mm' ],
    ['Gutter height max', '', gutterHeightMax, 'mm'],
    ['Gutter height min', '', gutterHeightMin, 'mm'],
    ['Number of levels', 'including groundfloor', (NUM_FLOORS), '#'],
],
['what', 'description', 'value', 'unit'])


//// AREAS TABLE ////

areaWalls = Math.round((wallFrontFace.area()*2 + wallLeftLine.copy().tmp().extrude(DEPTH).area()+wallRightLine.copy().tmp().extrude(DEPTH).area())*1e-6);
areaFacade = Math.round(areaWalls * 1.1); // a little bigger
areaOpenings = Math.round(
                layer('openings').shapes().reduce(
                  (sum,s) => sum += (s.subtype() === 'Rect') ? s.area() : 0, 0)*1e-6
              );

areaRoof = Math.round((roofLineOutsideOverhangsChecked.copy().tmp().extrude(DEPTH).area()*1e-6));

calc.table(
    'areas',
    [
        ['Ground floor', 'net', groundFloorAreaNet, 'm2' ],
        ['Total floor area (est)', 'gross', floorAreaGross, 'm2' ],
        ['Total floor area (est)', 'net', floorAreaNet, 'm2' ],
        ['Facade area', 'estimation without openings',
            areaFacade,
            'm2'
        ],
        ['Roof area', 'top surface', areaRoof , 'm2'],
        ['Openings area', 'with frames', areaOpenings, 'm2']
      
    ],
    ['area', 'description', 'value', 'unit']
)

//// OFFER ////
// The offer for the client: the parts of the house (make.parts()), priced, a line per group. Each
// group is a part manager named after its variable.
//  - The foundation, the walls, the upper floors and the roof are components: their scripts model
//    them and publish their parts; here they are scaled to this sketch with parts().scaleToArea():
//    in proportion, as so many elements of the size the component was made at.
//  - The rest is products and how many. The work on them is their recipe in the make database: a
//    window is installed and sealed, an aircon installed and commissioned.
//  - The facade is left out for now.
//
// Prices are the make database's, with make.settings(); a builder's own over them, with the
// path of their record (archiyou/builders/<builder>) given to $records(...):
//   house.by('group').offer(make.pricing(vera), { phases: true })

/** The parts of the house, as one part manager over its groups (the offer's lines). `scope` holds
 *  what they are sized by: the openings, WIDTH and DEPTH, the floor, wall and roof areas, the
 *  number of floors, the insulation. Up to SMALL_HOUSE_AREA m2 net floor area (a shed, a cabin) there is no
 *  bathroom, kitchen or heating. Used by the offer (a pipeline) and by the price (a metric, on every run). */
SMALL_HOUSE_AREA = 20; // m2 net floor area: up to it no bathroom, kitchen or heating

function houseParts(scope)
{
    const isDoor = (o) => /door/i.test(o.name ?? '');
    const doorList = scope.openings.filter(isDoor);
    const windowList = scope.openings.filter(o => !isDoor(o));
    const area = (list) => list.reduce((sum, o) => sum + o.width * o.height, 0) * 1e-6; // m2
    const footprint = scope.WIDTH * scope.DEPTH * 1e-6;
    const perimeter = 2 * (scope.WIDTH + scope.DEPTH) * 1e-3;
    const net = (gross) => Math.max(0, gross - area(scope.openings));
    const floor = scope.floorAreaGross;

    // the components: the foundation under the whole house; the walls as long as the house goes
    // round and as high as they are, their area without the openings; the roof by its area. The
    // walls and the roof as insulated as asked (INSULATION_LEVELS)
    const level = INSULATION_LEVELS[scope.INSULATION] ?? INSULATION_LEVELS['Medium (Rc 5/6)'];
    foundation = $component('ur_floor_foundation').parts().scaleToArea(footprint);
    walls = $component('timberwall').preset(level.preset).parts()
        .scaleToArea(net(scope.areaWalls), { length: perimeter, height: scope.areaWalls / perimeter });
    roof = $component('ur_roof').preset(level.preset).parts().scaleToArea(scope.areaRoof);

    // windows by their area: down to the floor fixed (1000 x 2400, 2.4 m2 each), the others tilt
    // and turn (1000 x 1400, 1.4 m2 each), priced and installed per m2; doors wider than 1800 slide
    windows = make.parts([
        { product: 'window-fixed-1000x2400', pcs: area(windowList.filter(o => o.sill === 0)) / 2.4, area: area(windowList.filter(o => o.sill === 0)) },
        { product: 'window-tilt-turn-1000x1400', pcs: area(windowList.filter(o => o.sill > 0)) / 1.4, area: area(windowList.filter(o => o.sill > 0)) },
    ]);
    doors = make.parts([
        { product: 'front-door-1000x2100-complete', pcs: doorList.filter(o => o.width < 1800).length },
        { product: 'lift-slide-door-2400x2300', pcs: doorList.filter(o => o.width >= 1800).length },
    ]);
    // a basic bathroom with toilet, and a basic kitchen (excl. appliances): each one provisional sum,
    // not in a small house
    const small = scope.floorAreaNet <= SMALL_HOUSE_AREA;
    const amenities = small ? [] : [
        wetRooms = make.parts([{ product: 'bathroom-basic', pcs: 1 }]),
        kitchen = make.parts([{ product: 'kitchen-basic', pcs: 1 }]),
    ];
    // the meter box; electrical work and plumbing by the floor area; heating and cooling by air,
    // not in a small house
    installations = make.parts([
        { product: 'meter-box-complete', pcs: 1 },
        { product: 'electrical-basic', area: floor },
        { product: 'plumbing-basic', area: floor },
        ...(small ? [] : [{ product: 'air-heating-cooling-system', pcs: 1 }]),
    ]);
    // the elements to the site and placed with a loader crane: a day per 40 m2 floor area, 1 to 4 days
    logistics = make.parts([{ product: 'crane-truck-day', pcs: Math.min(4, Math.max(1, Math.ceil(floor / 40))) }]);

    // the upper floors, by their area as built (under a shed or low eaves less than the footprint); and a stair up
    let upper = [];
    if (scope.NUM_FLOORS > 1)
    {
        upperFloor = $component('ur_floor').parts().scaleToArea(scope.upperFloorsArea);
        stair = make.parts([{ product: 'straight-stair', pcs: 1 }]);
        upper = [upperFloor, stair];
    }

    return make.parts(foundation, walls, ...upper, roof, windows, doors, ...amenities, installations, logistics);
}

// The build scenario: the phases of the work the builder does. The client always buys all the
// material from the builder and does the other phases (DIY): their labour is left out of the price.
// Phases in building order: onsite, preparation, assembly, installation, finishing.
SCENARIO_PHASES = {
    'Full Service':     ['onsite', 'preparation', 'assembly', 'installation', 'finishing', 'other'],
    'DIY Casco Afbouw': ['onsite', 'preparation', 'assembly', 'installation', 'other'], // the client finishes
    'DIY Bouwpakket':   ['onsite', 'preparation', 'assembly'],                          // a kit of elements: the client installs and finishes
    'DIY Full':         [],                                                             // material only
};

// The price incl. VAT of the material and the labour of `phases`, as cost() works it out: margins on
// material and labour, the surcharges on that subtotal, VAT on the whole
function scenarioPrice(cost, phases, settings)
{
    const general = 1 + settings.margins.general / 100;
    const labor = Object.entries(cost.phases)
        .filter(([phase]) => phase !== 'material' && phases.includes(phase))
        .reduce((total, [, amount]) => total + amount, 0);
    const subtotal = cost.material * (1 + settings.margins.material / 100) * general
        + labor * (1 + settings.margins.labor / 100) * general;
    const surcharges = Object.values(settings.surcharges).reduce((total, perc) => total + perc, 0);
    return subtotal * (1 + surcharges / 100) * (1 + settings.vat / 100);
}

// The offer in a scenario: the phases the client does read 'DIY' and are not in the price
function scenarioOffer(offer, phases)
{
    const columns = offer.columns();
    const price = columns.find(column => column.startsWith('price'));
    const labor = ['onsite', 'preparation', 'assembly', 'installation', 'finishing']
        .concat(columns.slice(columns.indexOf('material') + 1, columns.indexOf(price)))
        .filter((column, i, all) => columns.includes(column) && all.indexOf(column) === i);
    labor.filter(column => !phases.includes(column)).forEach(column => offer.formula(column, '="DIY"'));
    const kept = labor.filter(column => phases.includes(column)).map(column => `col(${JSON.stringify(column)})`);
    return offer.formula(price, `=material * (1 + margins.material / 100) * (1 + margins.general / 100)`
        + ` + (${kept.join(' + ') || 0}) * (1 + margins.labor / 100) * (1 + margins.general / 100)`);
}

$pipeline('offer', function(scope)
{
    house = houseParts(scope);
    // labour per phase: onsite, preparation, assembly, installation, finishing; 'DIY' where the client does it;
    // under the total the price per m2 net floor area
    const offer = house.by('group').offer({ phases: true, area: scope.floorAreaNet });
    return { offer: scenarioOffer(offer, SCENARIO_PHASES[scope.SCENARIO] ?? SCENARIO_PHASES['Full Service']) };
});


//// METRICS

// on every run: the net floor area and volume, the gutter height (lowest and highest: they differ
// on a shed roof), and the price incl. VAT; the offer line by line is in the pipeline 'offer', more
// in the tables 'stats' and 'areas'

calc.metric('floor area (net)', floorAreaNet, { unit: 'm2', icon: 'square' });
calc.metric('volume (net)', volumeNet, { unit: 'm3', icon: 'box' });
calc.metric('gutter height', gutterHeightMin === gutterHeightMax ? gutterHeightMin : `${gutterHeightMin}-${gutterHeightMax}`,
    { label: 'gutter height (min-max)', unit: 'mm' });

// the price for the client in the scenario chosen, incl. VAT (what a website shows as its price),
// and per m2 net floor area
houseCost = houseParts({ openings, WIDTH, DEPTH, floorAreaGross, floorAreaNet, areaWalls, areaRoof, NUM_FLOORS, upperFloorsArea, INSULATION }).cost();
housePrice = scenarioPrice(houseCost, SCENARIO_PHASES[SCENARIO] ?? SCENARIO_PHASES['Full Service'], make.settings());
calc.metric('build scenario', SCENARIO, { label: 'build scenario' });
calc.metric('price', Math.round(housePrice), { label: 'price (incl. VAT)', unit: 'EUR', icon: 'currency-eur' });
calc.metric('price per m2', Math.round(housePrice / floorAreaNet), { label: 'price per m2 (incl. VAT)', unit: 'EUR/m2' });

//// COST OVERVIEW DOCUMENT ////
// One page: the offer, a line per group

doc
    .create('costoverview')
    .page('costs')
    .pipeline('offer')
    .titleblock({
        title: 'URHOUSE',
        description: 'Cost overview per group',
        designer: 'URBUILD'
    })
    .text('Cost overview', { size: '1.2cm' })
    .position(0,1)
    .text(`URHOUSE ${WIDTH}x${DEPTH} - ${SCENARIO} - ${floorAreaNet}m2 - ${Math.round(housePrice / floorAreaNet)}  EUR/m2`, { size: '0.5cm' })
    .position(0,0.92)
    .table('offer', { fontsize: 7 })
    .width(0.7)
    .height(0.75)
    .position(0,0.86)

//// SPEC SHEET DOCUMENT ////

$pipeline('spec', () =>
{
    allVisible = all().onlyVisible().solids();
    // isometries
    isoLeftFront = allVisible.iso([-1,-1,1]).move(WIDTH*5); // main isometry

    foldout = make.foldoutView(all(), { cutHeight: 1500 });
  
    return { foldout, isoLeftFront };
})//.show(); // DEBUG

//print(make.foldoutView(all(), { cutHeight: 1500 }).move(20000));

doc
    .create('spec')
    .page('spec')
    .pipeline('spec')
    .titleblock({
        title: 'URHOUSE',
        description: 'Conceptdesign',
        designer: 'URBUILD'
    })
    .view('isobig')
    .shapes('isoLeftFront')
    .contentAlign('left')
    .scale(1/100)
    .caption('Isometric view')
    .width(0.5)
    .height(0.7)
    .pivot(0,1)
    .position(0,1)
    .text('specifications', { size: '0.5cm' })
    .position(0,0.25)
    .table('stats', { fontsize: 6 })
    .width(0.25)
    .height(0.3)
    .position(0,0.2)
    .table('areas', { fontsize: 6 })
    .width(0.3)
    .height(0.3)
    .position(0.3,0.2)
    // floor plan and elevations
    .view('floorplanWithDrawings')
    .scale(1/200)
    .shapes('foldout')
    .width(0.55)
    .height(0.8)
    .pivot(0.5,1)
    .position(0.7,1)
    .contentAlign(['center','center'])
    .text('Floor plan and elevations 1:200', { size: 6,  })
    .pivot(0.5,1)
    .position(0.75,1)


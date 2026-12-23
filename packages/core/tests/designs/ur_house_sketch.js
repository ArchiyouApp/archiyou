// urhousesketch
// Sketch design for URHOUSE

$PARAMS.define('WIDTH', 'number', { label: "Width", units: "mm", order: 0, default: 5000, minimum: 2000, maximum: 10000, multipleOf: 10 });
$PARAMS.define('HEIGHT', 'number', { label: "Height", units: "mm", order: 0, default: 6500, minimum: 2000, maximum: 10000, multipleOf: 10 });
// DEPTH up to 12 m: the mesh kernel's booleans fail more and more on longer walls (the roof no longer cut out of them)
$PARAMS.define('DEPTH', 'number', { label: "Depth", units: "mm", order: 0, default: 6050, minimum: 2000, maximum: 12000, multipleOf: 10 });
$PARAMS.define('INSULATION', 'options', { label: "Insulation", default: "Medium (Rc 5/6)", options: ["None", "Light (Rc 3)", "Medium (Rc 5/6)", "Heavy (Rc 8)"] });

//$PARAMS.define('MAIN_FACADE', 'options', { label: "Main Facade side", order: 1, default: "Front", options: ["Front","Left","Right","Back"] });


$PARAMS.define('ROOF_TYPE', 'options', { label: "Roof Type", group: 'roof', default: "gable", options: ["gable","shed"] });
$PARAMS.define('ROOF_DIRECTION', 'options', { label: "Ridge along", group: 'roof', default: "depth", options: ["depth","width"] });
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


//// PARAMS ////

// A ridge along the width: the house is modelled a quarter turn round, with WIDTH and DEPTH swapped,
// and turned back by toWorld(). SIDES gives the side of the house each modelled side ends up on.
TURNED = ($ROOF_DIRECTION === 'width');
SIDES = TURNED ? { front: 'right', back: 'left', left: 'front', right: 'back' } : { front: 'front', back: 'back', left: 'left', right: 'right' };
toWorld = (shape) => TURNED ? shape.rotateZ(90, [0, 0, 0]).moveX($WIDTH) : shape;

WIDTH = TURNED ? $DEPTH : $WIDTH; // outside width of house (excluding overhangs), across the ridge
HEIGHT = $HEIGHT; // total outside height of house in mm
DEPTH = TURNED ? $WIDTH : $DEPTH; // outside depth of house (excluding overhangs), along the ridge


ROOF_TYPE = $ROOF_TYPE;
ROOF_ANGLE = $ROOF_ANGLE; // angle of left slope

ROOF_RIDGE_AT_PERC = $ROOF_RIDGE_AT_PERC; // from left
ROOF_RIDGE_SLOPES_SAME = $ROOF_RIDGE_SLOPES_SAME; // or height

SCENARIO = $SCENARIO; // what the client takes from the builder: see SCENARIO_PHASES
INSULATION = $INSULATION;

OVERHANGS_SAME = $OVERHANGS_SAME;
OVERHANG_SIZE = $OVERHANG_SIZE; // parallel to ground plane
overhangs = { front: $OVERHANG_FRONT, back: $OVERHANG_BACK, left: $OVERHANG_LEFT, right: $OVERHANG_RIGHT };
OVERHANG_FRONT = overhangs[SIDES.front];
OVERHANG_BACK = overhangs[SIDES.back];
OVERHANG_LEFT = overhangs[SIDES.left];
OVERHANG_RIGHT = overhangs[SIDES.right];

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

line([0,0,0],[$WIDTH,0,0]).dim({ offset: 1000 }).param('WIDTH');
line([0,0,0],[0,$DEPTH,0]).dim({ offset: -1000 }).param('DEPTH');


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

// where the ridge is, from the left as modelled: a shed has its high side on the right
ridgeX = WIDTH * ((ROOF_TYPE === 'gable') ? ROOF_RIDGE_AT_PERC : 100) / 100;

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
roofSolids.is('ifc:IfcSlab'); // the roof's slabs in the IFC export (in the roof, as its layer is named)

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
frontWallVerts.push(wallRightLine.start())

wallFrontFace = polyline(frontWallVerts).tmp()
            .toFace().hide(); // the outline only: wallFront is made from it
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
    DOOR = { width: 1000, height: 2150 };
    SLIDING_DOOR = { width: 2400, height: 2300 }; // as the make database has it (lift-slide-door-2400x2300)
    DOOR_MARGIN = 150; // at least this much wall between a door and the inside corner
    WINDOW_WIDTH_MAX = 1600; // the window in place of a sliding door that does not fit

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

    // The height under the roof over an opening on a wall: the lowest of its two sides on a gable
    // (front, back), the height of the wall on an eaves wall (left, right)
    function clearHeight(wall, left, width)
    {
      if(wall === 'left' || wall === 'right')
      {
        return ((wall === 'left') ? wallLeft : wallRight).bbox().height();
      }
      const xs = (wall === 'front') ? [left, left + width] : [WIDTH - left - width, WIDTH - left];
      return Math.min(...xs.map(insideRoofZ));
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

    // A door in a wall: in its middle, or else on a gable as close to the ridge (on a shed: the high
    // side) as the corners allow; none when it does not fit between the corners or under the roof there
    function doorIn(wall, name, door)
    {
      const gable = (wall === 'front' || wall === 'back');
      const length = gable ? WIDTH : DEPTH;
      const min = WALL_THICKNESS + DOOR_MARGIN;
      const max = length - WALL_THICKNESS - DOOR_MARGIN - door.width;
      if(max < min) return null;
      const ridge = (wall === 'back') ? WIDTH - ridgeX : ridgeX; // `left` on the back wall runs from the right
      const left = [length/2 - door.width/2, ...(gable ? [ridge - door.width/2] : [])]
        .map(l => Math.round(Math.min(max, Math.max(min, l))))
        .find(l => clearHeight(wall, l, door.width) >= door.height + WINDOW_ROOF_MARGIN);
      return (left === undefined) ? null : { wall, name, left, sill: 0, ...door };
    }

    // One window in the middle of a wall, as large as the corners and the roof allow; none when no window fits
    function middleWindow(wall)
    {
      const length = (wall === 'front' || wall === 'back') ? WIDTH : DEPTH;
      const maxWidth = Math.min(WINDOW_WIDTH_MAX, length - 2*WALL_THICKNESS - 2*WINDOW_DOOR_SPACING);
      const count = Math.max(0, Math.floor((maxWidth - WINDOW_WIDTH_MIN) / 100) + 1);
      return new Array(count).fill()
        .map((n, i) => WINDOW_WIDTH_MIN + i*100)
        .map(width => ({ wall, left: Math.round((length - width)/2), width }))
        .map(o => ({ ...o, ...windowUnder(clearHeight(wall, o.left, o.width)) }))
        .filter(o => o.height)
        .reduce((largest, o) => (largest && largest.width*largest.height >= o.width*o.height) ? largest : o, null);
    }

    // A door in the front, a sliding door in the back (with the ridge along the width: in the eaves
    // walls, modelled as left and right); where the sliding door does not fit a window in its place
    const inner = (side) => Object.keys(SIDES).find(wall => SIDES[wall] === side);
    const noRoom = (wall) => (wall === 'front' || wall === 'back') ? 'make the house higher or the roof flatter' : 'raise the height or the eaves on its side';
    const frontDoor = doorIn(inner('front'), 'Frontdoor', DOOR);
    const backDoor = doorIn(inner('back'), 'SlidingdoorBack', SLIDING_DOOR);
    const backWindow = backDoor ? null : middleWindow(inner('back'));
    if(!frontDoor)
    {
      print(`The front door does not fit under the roof: ${noRoom(inner('front'))}.`);
    }
    if(!backDoor)
    {
      print(`The sliding door (${SLIDING_DOOR.width} x ${SLIDING_DOOR.height}) does not fit in the back wall: ${backWindow ? 'a window takes its place' : 'nor does a window'}.`);
    }
    newOpenings.push(...[frontDoor, backDoor, backWindow].filter(Boolean));

    // Ground floor of an eaves wall (left, right): along the inside length, as high as the wall allows
    function groundFloorWindowsEaves(wall, wallShape)
    {
      const fit = windowUnder(wallShape.bbox().height());
      if(!fit) return;
      evenly(WALL_THICKNESS, DEPTH - WALL_THICKNESS, WINDOW_SPACING_MIN)
        .forEach(left => newOpenings.push({ wall, left, width: WINDOW_WIDTH, ...fit }));
    }

    // Ground floor of a wall with a door (or the window in its place), or of a gable: left and right
    // of its door (if any), each as high as the roof above it allows (on an eaves wall: the wall)
    function groundFloorWindowsGable(wall, door)
    {
      const gable = (wall === 'front' || wall === 'back');
      const length = gable ? WIDTH : DEPTH;
      (door ? [[WALL_THICKNESS, door.left], [door.left + door.width, length - WALL_THICKNESS]] : [[WALL_THICKNESS, length - WALL_THICKNESS]])
        .flatMap(([from, to]) =>
        {
          // a short stretch of wall gets one narrower window
          const width = Math.min(WINDOW_WIDTH, Math.floor((to - from - 2*WINDOW_DOOR_SPACING) / 10) * 10);
          return (width < WINDOW_WIDTH_MIN) ? [] : evenly(from, to, WINDOW_DOOR_SPACING, width).map(left => ({ left, width }));
        })
        .map(o => ({ ...o, fit: windowUnder(clearHeight(wall, o.left, o.width)) }))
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

    // ground floor: the walls with a door (or the window in place of one), and the gables, next to
    // their doors; the other eaves walls along their length
    ['left', 'right', 'front', 'back'].forEach(wall =>
    {
      const door = newOpenings.find(o => o.wall === wall && (o.name || o === backWindow));
      (door || wall === 'front' || wall === 'back') ? groundFloorWindowsGable(wall, door) : groundFloorWindowsEaves(wall, (wall === 'left') ? wallLeft : wallRight);
    });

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

// From here on the house as it stands: walls and roof turned, the openings on the sides they end up on
collection(...roofSolids.toArray(), wallFront, wallBack, wallLeft, wallRight).forEach(toWorld);
newOpenings = newOpenings.map(o => ({ ...o, wall: SIDES[o.wall] }));
wallBySide = { [SIDES.front]: wallFront, [SIDES.back]: wallBack, [SIDES.left]: wallLeft, [SIDES.right]: wallRight };

// Each wall seen from outside: `left` is measured from its left-hand corner, along the wall.
//   start   the left-hand corner on the outside face, at ground level
//   dir     the direction `left` runs in
//   axis    the world axis the wall runs along (what the handle is dragged along)
//   length  how long the wall is
WALL_NAME_TO_ORIENTATIONS = {
    front: { start: [0, 0, 0],           dir: [1, 0, 0],  axis: 'x', length: $WIDTH, shape: wallBySide.front },
    back:  { start: [$WIDTH, $DEPTH, 0], dir: [-1, 0, 0], axis: 'x', length: $WIDTH, shape: wallBySide.back },
    left:  { start: [0, $DEPTH, 0],      dir: [0, -1, 0], axis: 'y', length: $DEPTH, shape: wallBySide.left },
    right: { start: [$WIDTH, 0, 0],      dir: [0, 1, 0],  axis: 'y', length: $DEPTH, shape: wallBySide.right },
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
        .move(vector(inward).scale(FRAME_INSET))
        .is(/door/i.test(opening.name ?? '') ? 'ifc:IfcDoor' : 'ifc:IfcWindow'); // for the IFC export
    frame.toArray().forEach(member => member.is('ifc:IfcMember'));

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

groundPlane = planebetween([0,0,0],[$WIDTH, $DEPTH, 0])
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
            toWorld(boxbetween([from, WALL_THICKNESS, z], [to, DEPTH - WALL_THICKNESS, z + FLOOR_THICKNESS]))
                .color('brown')
                .name('floor' + (i + 1))
                .is('ifc:IfcSlab'); // for the IFC export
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
    ['Width','from outside', $WIDTH, 'mm' ],
    ['Depth','from outside', $DEPTH, 'mm' ],
    ['Height','~ maximum height', HEIGHT, 'mm' ],
    ['Gutter height max', '', gutterHeightMax, 'mm'],
    ['Gutter height min', '', gutterHeightMin, 'mm'],
    ['Number of levels', 'including groundfloor', (NUM_FLOORS), '#'],
],
['what', 'description', 'value', 'unit'])


//// AREAS TABLE ////

areaWalls = Math.round((wallFrontFace.area()*2 + wallLeftLine.copy().tmp().extrude(DEPTH).area()+wallRightLine.copy().tmp().extrude(DEPTH).area())*1e-6);
areaFacade = Math.round(areaWalls * 1.1); // a little bigger
areaOpenings = Math.round(openings.reduce((sum, o) => sum + o.width * o.height, 0) * 1e-6);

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
//  - The facade is no part: a line of its own with a fixed price per m2 (FACADE).
//
// Prices are the make database's, with make.settings(); a builder's own over them, with the
// path of their record (archiyou/builders/<builder>) given to $records(...):
//   house.by('group').offer(make.pricing(vera), { phases: true })

SMALL_HOUSE_AREA = 20; // m2 net floor area: up to it no bathroom, kitchen or heating

/** What the house has besides its components, a part manager per group: windows, doors, the
 *  bathroom and kitchen, installations and, when the builder brings the elements, the crane.
 *  `scope` as for houseParts(). */
function otherParts(scope)
{
    const isDoor = (o) => /door/i.test(o.name ?? '');
    const doorList = scope.openings.filter(isDoor);
    const windowList = scope.openings.filter(o => !isDoor(o));
    const area = (list) => list.reduce((sum, o) => sum + o.width * o.height, 0) * 1e-6; // m2
    const floor = scope.floorAreaGross;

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
    const groups = [windows, doors, ...amenities, installations];
    // the elements to the site and placed with a loader crane: a day per 40 m2 floor area, 1 to 4
    // days; not when the client does it all
    if (scope.SCENARIO !== 'DIY Full')
    {
        logistics = make.parts([{ product: 'crane-truck-day', pcs: Math.min(4, Math.max(1, Math.ceil(floor / 40))) }]);
        groups.push(logistics);
    }
    return groups;
}

/** The parts of the house, as one part manager over its groups (the offer's lines). `scope` holds
 *  what they are sized by: the openings, WIDTH and DEPTH, the floor, wall and roof areas, the
 *  number of floors, the insulation, the build scenario. Up to SMALL_HOUSE_AREA m2 net floor area (a shed,
 *  a cabin) there is no bathroom, kitchen or heating. Used by the offer (a pipeline) and by the price (a
 *  metric, on every run). */
function houseParts(scope)
{
    const area = (list) => list.reduce((sum, o) => sum + o.width * o.height, 0) * 1e-6; // m2
    const footprint = scope.WIDTH * scope.DEPTH * 1e-6;
    const perimeter = 2 * (scope.WIDTH + scope.DEPTH) * 1e-3;

    // the components: the foundation under the whole house; the walls as long as the house goes
    // round and as high as they are, their area without the openings; the roof by its area. The
    // walls and the roof as insulated as asked (INSULATION_LEVELS)
    const level = INSULATION_LEVELS[scope.INSULATION] ?? INSULATION_LEVELS['Medium (Rc 5/6)'];
    foundation = $component('ur_floor_foundation').parts().scaleToArea(footprint);
    walls = $component('timberwall').preset(level.preset).parts()
        .scaleToArea(Math.max(0, scope.areaWalls - area(scope.openings)), { length: perimeter, height: scope.areaWalls / perimeter });
    roof = $component('ur_roof').preset(level.preset).parts().scaleToArea(scope.areaRoof);

    // the upper floors, by their area as built (under a shed or low eaves less than the footprint); and a stair up
    let upper = [];
    if (scope.NUM_FLOORS > 1)
    {
        upperFloor = $component('ur_floor').parts().scaleToArea(scope.upperFloorsArea);
        stair = make.parts([{ product: 'straight-stair', pcs: 1 }]);
        upper = [upperFloor, stair];
    }

    return make.parts(foundation, walls, ...upper, roof, ...otherParts(scope));
}

// The facade, outside the parts: what a m2 costs, excl. margins, surcharges and VAT. From the V1 offer
// (sheet URBUILD_BOUWERS, 'Gevel Lariks'): material 64.37 and labour 42.24 EUR/m2 incl. 10% margin,
// so 106.61 EUR/m2; here without that margin, the offer puts it on.
FACADE = { description: 'Larch cladding, battens, trims', material: 64.37 / 1.1, labor: 42.24 / 1.1, phase: 'installation' };

// The facade of this house: its area without the openings (m2), and its material and labour on that
function facadeCost(scope)
{
    const openings = scope.openings.reduce((sum, o) => sum + o.width * o.height, 0) * 1e-6;
    const area = Math.max(0, scope.areaFacade - openings);
    return { area, material: area * FACADE.material, labor: area * FACADE.labor };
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

/** The offer of the house in the scope's build scenario: a line per group and the facade, with
 *  labour per phase ('DIY' where the client does it) and under the total the price per m2 net floor area */
function houseOffer(scope)
{
    const offer = houseParts(scope).by('group').offer({ phases: true, area: scope.floorAreaNet });
    const facade = facadeCost(scope);
    offer.addRow({
        group: 'Facade', description: FACADE.description, quantity: Math.round(facade.area * 100) / 100, unit: 'm2', material: facade.material,
        ...Object.fromEntries(['onsite', 'preparation', 'assembly', 'installation', 'finishing'].map(phase => [phase, phase === FACADE.phase ? facade.labor : 0])),
    });
    return scenarioOffer(offer, SCENARIO_PHASES[scope.SCENARIO] ?? SCENARIO_PHASES['Full Service']);
}

// What comes on top of building the house (from URBUILD's concept design deck, 'does the budget
// fit?'): a fixed estimate, a share of the build cost, or blank for the client to fill in. `build`
// is the price of building it in the scenario chosen, incl. and excl. VAT (EUR)
ADDED_COSTS = [
    { item: 'Permit and design', description: 'Design, permit and working drawings, from', price: () => 15000 },
    { item: 'Quality assurer', description: 'Required under the Wkb, about', price: () => 5000 },
    { item: 'Building fees', description: '2 to 3% of the build cost excl. VAT, about', price: (build) => Math.round(build.exclVat * 0.025 / 100) * 100 },
    { item: 'Utility connections', description: 'Electricity, water and sewer, about', price: () => 5000 },
    { item: 'Financing', description: 'Depends on your mortgage', price: null },
    { item: 'Furnishing', description: 'To fill in yourself', price: null },
    { item: 'Garden and landscape', description: 'To fill in yourself', price: null },
    { item: 'Contingency', description: '5 to 10% of the build cost: 5% here', price: (build) => Math.round(build.inclVat * 0.05) },
    { item: 'Plot', description: 'On average 840 EUR per m2 (400 to 1,000 and more)', price: null },
];
TO_FILL_IN = '……';

/** The offer with the added costs under its total, and the estimated total of building and
 *  added costs (without what the client fills in) */
function budgetOf(offer, scope)
{
    const settings = make.settings();
    const cost = houseParts(scope).cost();
    const facade = facadeCost(scope);
    const inclVat = scenarioPrice({ ...cost, material: cost.material + facade.material,
        phases: { ...cost.phases, [FACADE.phase]: (cost.phases[FACADE.phase] ?? 0) + facade.labor } },
        SCENARIO_PHASES[scope.SCENARIO] ?? SCENARIO_PHASES['Full Service'], settings);
    const build = { inclVat, exclVat: inclVat / (1 + settings.vat / 100) };
    const price = offer.columns().find(column => column.startsWith('price'));
    const priced = ADDED_COSTS.map(c => ({ ...c, amount: c.price ? c.price(build) : null }));

    offer.footer({ group: 'Added costs', description: 'Description', [price]: () => 'EUR' });
    priced.forEach(c => offer.footer({ group: c.item, description: c.description, [price]: () => c.amount ?? TO_FILL_IN }, { line: false, bold: false }));
    const total = priced.reduce((sum, c) => sum + (c.amount ?? 0), build.inclVat);
    offer.footer({ group: 'Estimated total', description: 'Building and added costs, without the plot and what you fill in', [price]: () => Math.round(total) });
    offer.footer({ group: 'Your budget', [price]: () => TO_FILL_IN }, { line: false });
    return offer;
}

$pipeline('offer', function(scope)
{
    // the offer for the cost overview, and with the added costs for the concept design booklet
    return { offer: houseOffer(scope), budget: budgetOf(houseOffer(scope), scope) };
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
houseCost = houseParts({ openings, WIDTH, DEPTH, floorAreaGross, floorAreaNet, areaWalls, areaRoof, NUM_FLOORS, upperFloorsArea, INSULATION, SCENARIO }).cost();
facade = facadeCost({ openings, areaFacade });
houseCost = { ...houseCost, material: houseCost.material + facade.material,
    phases: { ...houseCost.phases, [FACADE.phase]: (houseCost.phases[FACADE.phase] ?? 0) + facade.labor } };
housePrice = scenarioPrice(houseCost, SCENARIO_PHASES[SCENARIO] ?? SCENARIO_PHASES['Full Service'], make.settings());
calc.metric('build scenario', SCENARIO, { label: 'build scenario' });
calc.metric('price', Math.round(housePrice), { label: 'price (incl. VAT)', unit: 'EUR', icon: 'currency-eur' });
calc.metric('price per m2', Math.round(housePrice / floorAreaNet), { label: 'price per m2 (incl. VAT)', unit: 'EUR/m2' });

//// 2D DRAWINGS ////

/** The height a floor plan is cut at: 1500, or under the lowest wall (a roof low on one side), so
 *  every wall is cut */
function planCutHeight()
{
    const wallsLow = Math.min(roofLineOutside.start().z, roofLineOutside.end().z) - ROOF_THICKNESS;
    return Math.min(1500, wallsLow - 100);
}

// The house in 2D, for the DXF export (foldout/model/dxf): the ground floor plan with the four
// elevations folded out around it, their overall sizes and the lines that join them
$pipeline('foldout', () =>
{
    return { foldout: make.foldoutView(all().onlyVisible().solids(), { cutHeight: planCutHeight() }) };
});

//// DOCUMENTS ////
// The concept design booklet and the cost estimation; both show the budget (budgetOn())

TITLEBLOCK = { title: 'URHOUSE', description: 'Concept design', designer: 'URBUILD' };

//// CONCEPT DESIGN BOOKLET ////
// URBUILD's concept design booklet ('URHOUSE - KLEURPLAAT', its first twelve pages) with this house in
// it: on the cover and on 'do the sizes fit?' its isometry, on 'does the budget fit?' its costs and on
// the sketch pages its floor plans, at 1:50 on the grid of metres (1:100 when the house does not fit).
// The rest of the booklet is the same for every house: each page a picture of the deck without its
// texts (script assets, JPEG), the texts in English and in Dutch on top of it, the other languages
// translated on publish. Positions and sizes are fractions of the whole page, as the deck has them:
// these pages have no margin. Made with ur_tiny_diy, which has the same booklet for one storey.
SPEC_PAGES = 'https://next.archiyou.com/api/assets/archiyou/';
SPEC_FILES = [
    'urtiny-spec-01-a257d102ffae.jpg',
    'urtiny-spec-02-8a627c4cad47.jpg',
    'urtiny-spec-03-3c0ddcdb3ce8.jpg',
    'urtiny-spec-04-582e5e459c47.jpg',
    'urtiny-spec-05-595a78361e16.jpg',
    'urtiny-spec-06-cb876c78d93d.jpg',
    'urtiny-spec-07-aee680d52acf.jpg',
    'urtiny-spec-08-bf0b24a67dfb.jpg',
    'urtiny-spec-09-3ffee1b1fd68.jpg',
    'urtiny-spec-10-96da6f456e6d.jpg',
    'urtiny-spec-11-20adf152607b.jpg',
    'urtiny-spec-12-71e7dff1021e.jpg'
];
SPEC_BLUE = '#004e89';
// A floor above the ground floor, and the height of its top: without one the booklet leaves out 'up we
// go!' (page 9), and the letters of the pages to get started yourself (A, B, ...) run on without it
UPPER_FLOOR = NUM_FLOORS > 1;
UPPER_FLOOR_LEVEL = GROUNDFLOOR_HEIGHT + FLOOR_THICKNESS;

// The house is modelled with its ridge along y (WIDTH across it, DEPTH along it, the overhangs and the
// roof's lines as they are there); turned, its ridge runs along x in the world (see the top of the
// script). The drawings are of the world: SPEC_W x SPEC_D, its overhangs by the world's sides
SPEC_TURNED = TURNED;
SPEC_W = SPEC_TURNED ? DEPTH : WIDTH;
SPEC_D = SPEC_TURNED ? WIDTH : DEPTH;
SPEC_OVERHANGS = SPEC_TURNED
    ? { left: OVERHANG_BACK, right: OVERHANG_FRONT, front: OVERHANG_LEFT, back: OVERHANG_RIGHT }
    : { left: OVERHANG_LEFT, right: OVERHANG_RIGHT, front: OVERHANG_FRONT, back: OVERHANG_BACK };
/** A point of the house as modelled ([x, y, z]) in the world */
function specWorld([x, y, z])
{
    return SPEC_TURNED ? [DEPTH - y, x, z] : [x, y, z];
}
/** A direction of the house as modelled in the world */
function specWorldDir([x, y, z])
{
    return SPEC_TURNED ? [-y, x, z] : [x, y, z];
}
SPEC_LETTERS = Object.fromEntries([7, 8, 9, 10, 11].filter(n => n !== 9 || UPPER_FLOOR)
    .map((n, i) => [n, String.fromCharCode(65 + i)]));
// The grid of the sketch pages (B, C): its first lines from the top left of the page and a square of a
// metre at 1:50, and the middle of the area the plan goes in; in mm on the page
SKETCH_GRID = { x: 37.98, y: 52.92, cell: 20, middle: [108, 118] };
// At 1:50, as the pieces to cut out are; a house that does not fit on the grid with its overhangs (in
// mm on the page, clear of the scale and the compass) at 1:100, a square two metres
SKETCH_ROOM = [180, 165];
SKETCH_SCALE = [50, 100].find(s => (SPEC_W + SPEC_OVERHANGS.left + SPEC_OVERHANGS.right) / s <= SKETCH_ROOM[0]
    && (SPEC_D + SPEC_OVERHANGS.front + SPEC_OVERHANGS.back) / s <= SKETCH_ROOM[1]) ?? 100;
// The cut-out of the house on the plot page (A), at 1:200: the middle of its frame (the cut line) and
// how far the plan can reach from there, in mm on the page
SITE_SCALE = 200;
SITE_FRAME = { middle: [32.95, 183.0], half: [23, 21] };

/** The plan of `drawn` cut at `height`, with `marks` (see roofMarks()): what is drawn centred, the
 *  outline of the roof too (foldoutView centres what it draws) */
function sketchPlan(drawn, height, marks)
{
    return make.foldoutView(collection(...drawn, ...marks), { cutHeight: height, views: [], dims: false, projectionLines: false });
}

// The isometry of 'do the sizes fit?' at the largest scale its room takes (190 x 145 mm on the page):
// roughly as wide and as high as the house with its overhangs and the dimension lines around it,
// seen from the left front (a box of x, y, z: 0.707 (x + y) wide, 0.408 (x + y) + 0.816 z high)
function isoScale()
{
    const o = SPEC_OVERHANGS;
    const x = SPEC_W + o.left + o.right + 2600;  // the heights right (or at the back), the depths left
    const y = SPEC_D + o.front + o.back + 1000;  // the widths in front
    const w = 0.707 * (x + y), h = 0.408 * (x + y) + 0.816 * HEIGHT;
    return [50, 75, 100, 150, 200].find(s => w / s <= 185 && h / s <= 140) ?? 200;
}
SPEC_ISO_SCALE = isoScale();
DIM_GAP = 700; // from what a dimension line measures, in mm of the model
ISO_EXTENSIONS = []; // the extension lines of the dimension lines of the isometry, as isoDim() makes them

/** A dimension line of the isometry: from `a` to `b`, `offset` away in `direction`, with its extension
 *  lines (the drawing has none of its own): from a little off what it measures to a little past it */
function isoDim(a, b, direction, offset = DIM_GAP)
{
    const at = (p, d) => p.map((v, i) => v + direction[i] * d);
    [a, b].forEach(p => ISO_EXTENSIONS.push(line(at(p, 100), at(p, offset + 150)).tmp().addClass('extension')));
    return line(a, b).tmp().dim({ offset, offsetVec: direction });
}

/** The dimension lines of the isometry, on the floor and on the gable of the roof that is seen:
 *  - in front the overhangs and the width, on the left the overhangs and the depth: on the floor, to
 *    the outline of the roof (dashed)
 *  - beside the gable the gutter and the ridge height, measured on it (on the right, or with the house
 *    turned at the back); a gutter on the other side as high as this one is not measured again */
function isoDims()
{
    ISO_EXTENSIONS = [];
    const { left: l, right: r, front: f, back: b } = SPEC_OVERHANGS;
    const front = [0, -1, 0], left = [-1, 0, 0];
    const dims = [isoDim([0, 0, 0], [SPEC_W, 0, 0], front, f + DIM_GAP), isoDim([0, 0, 0], [0, SPEC_D, 0], left, l + DIM_GAP)];
    if (l > 0) { dims.push(isoDim([-l, -f, 0], [0, -f, 0], front)); }
    if (r > 0) { dims.push(isoDim([SPEC_W, -f, 0], [SPEC_W + r, -f, 0], front)); }
    if (f > 0) { dims.push(isoDim([-l, -f, 0], [-l, 0, 0], left)); }
    if (b > 0) { dims.push(isoDim([-l, SPEC_D, 0], [-l, SPEC_D + b, 0], left)); }

    // as modelled: the gable in sight is the front one (the back one when turned), the other one past it
    const seen = SPEC_TURNED ? DEPTH + OVERHANG_BACK : -OVERHANG_FRONT;
    const other = SPEC_TURNED ? -OVERHANG_FRONT : DEPTH + OVERHANG_BACK;
    const at = (x, y, z) => specWorld([x, y, z]);
    const right = specWorldDir([1, 0, 0]), leftSide = specWorldDir([-1, 0, 0]);
    // the eaves: the ends of the roof's outside
    const roofLine = roofLineOutsideOverhangsChecked;
    const [eaveLeft, eaveRight] = [roofLine.start(), roofLine.end()].sort((p, q) => p.x - q.x);
    dims.push(isoDim(at(eaveRight.x, seen, 0), at(eaveRight.x, seen, eaveRight.z), right));
    if (ROOF_TYPE === 'gable')
    {
        const ridge = roofLineOutside.vertices()[1];
        dims.push(isoDim(at(ridge.x, seen, 0), at(ridge.x, seen, ridge.z), right, eaveRight.x - ridge.x + 2 * DIM_GAP));
    }
    // a gutter on the other side at another height: on the other gable, past the depths
    if (Math.abs(eaveLeft.z - eaveRight.z) > 1)
    {
        dims.push(isoDim(at(eaveLeft.x, other, 0), at(eaveLeft.x, other, eaveLeft.z), leftSide, 2 * DIM_GAP));
    }
    return dims;
}

/** The dashes of a line on the ground from `a` to `b` ([x, y], along x or y) at 1:`scale`, as strips of
 *  a millimetre: `pattern` of dashes and gaps in mm on paper. Pieces of their own, not a dashed line:
 *  the two sides of a strip are one line on paper, and their patterns would fill each other's gaps */
function dashes(a, b, pattern, scale)
{
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const dir = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const at = (t) => [a[0] + dir[0] * t, a[1] + dir[1] * t];
    const pieces = [];
    let t = 0, i = 0;
    while (t < length)
    {
        const step = pattern[i % pattern.length] * scale;
        if (i % 2 === 0)
        {
            const [p, q] = [at(t), at(Math.min(length, t + step))];
            pieces.push(boxBetween([Math.min(p[0], q[0]) - 0.5, Math.min(p[1], q[1]) - 0.5, 0],
                [Math.max(p[0], q[0]) + 0.5, Math.max(p[1], q[1]) + 0.5, 1]).addClass('mark'));
        }
        t += step; i++;
    }
    return pieces;
}

/** On the ground at 1:`scale`: the outline of the roof (its overhangs) dashed, and with `ridge` the
 *  ridge dash-dotted (a shed has none) */
function roofMarks(scale, ridge = false)
{
    const { left: l, right: r, front: f, back: b } = SPEC_OVERHANGS;
    const corners = [[-l, -f], [SPEC_W + r, -f], [SPEC_W + r, SPEC_D + b], [-l, SPEC_D + b], [-l, -f]];
    const marks = corners.slice(1).flatMap((q, i) => dashes(corners[i], q, [3, 2], scale));
    if (ridge && ROOF_TYPE === 'gable')
    {
        const [a, z] = [[ridgeX, -OVERHANG_FRONT, 0], [ridgeX, DEPTH + OVERHANG_BACK, 0]].map(specWorld);
        marks.push(...dashes([a[0], a[1]], [z[0], z[1]], [4, 1, 0.5, 1], scale));
    }
    return marks;
}

$pipeline('conceptdesign', () =>
{
    const drawn = all().onlyVisible().solids().toArray();
    isoLeftFront = collection(drawn).iso([-1, -1, 1], { dims: false });
    // the outline of the roof on the ground as a dashed line: a projection keeps a line's own style
    const { left: l, right: r, front: f, back: b } = SPEC_OVERHANGS;
    const roofLine = polyline([-l, -f, 0], [SPEC_W + r, -f, 0], [SPEC_W + r, SPEC_D + b, 0], [-l, SPEC_D + b, 0], [-l, -f, 0]).dashed();
    const dims = isoDims();
    isoSizes = collection(...drawn, roofLine, ...ISO_EXTENSIONS).iso([-1, -1, 1], { dims });
    const cutAt = planCutHeight();
    // the plans without the roof: low on one side it would be cut too, and its outline is drawn
    const roof = new Set(roofSolids.toArray());
    const walls = drawn.filter(s => !roof.has(s));
    planGround = sketchPlan(walls, cutAt, roofMarks(SKETCH_SCALE));
    // the cut-out for the plot, with the ridge as the deck has it
    planSite = sketchPlan(walls, cutAt, roofMarks(SITE_SCALE, true));
    // the floor above cut as high above it, the roof with it, light (SKETCH_STYLE): where it is cut there
    // is that much room under it. Without one it is the house's to draw: only its outline, the walls
    // without their openings
    roof.forEach(s => s.addClass('roof'));
    const outline = boxBetween([0, 0, 0], [SPEC_W, SPEC_D, 200])
        .subtract(boxBetween([WALL_THICKNESS, WALL_THICKNESS, -1], [SPEC_W - WALL_THICKNESS, SPEC_D - WALL_THICKNESS, 201]));
    planUp = UPPER_FLOOR ? sketchPlan(drawn, UPPER_FLOOR_LEVEL + 1500, roofMarks(SKETCH_SCALE))
        : sketchPlan([outline], 100, roofMarks(SKETCH_SCALE));
    return { isoLeftFront, isoSizes, planGround, planUp, planSite };
});

//// THE BOOKLET ////

/** A page of the booklet: the deck's page without its texts, over the whole page */
function specPage(n)
{
    return conceptDoc.page(`booklet-${n}`).padding(0).image(SPEC_PAGES + SPEC_FILES[n - 1])
        .width(1).height(1).position(0, 1).allowOverlap();
}

/** Where the plan of the sketch pages goes: its front left corner on a line of the grid, the house as
 *  near to the middle of the area as that allows; as [x, y] of the view's middle, fractions of the page */
function sketchPlace()
{
    const g = SKETCH_GRID;
    const snap = (mm, first) => first + g.cell * Math.round((mm - first) / g.cell);
    const o = SPEC_OVERHANGS;
    const left = snap(g.middle[0] - SPEC_W / SKETCH_SCALE / 2, g.x);      // mm from the left of the page
    const front = snap(g.middle[1] + SPEC_D / SKETCH_SCALE / 2, g.y);     // mm from the top
    // the middle of what is drawn: the roof's outline
    const x = left + (SPEC_W + o.right - o.left) / 2 / SKETCH_SCALE;
    const y = front - (SPEC_D + o.back - o.front) / 2 / SKETCH_SCALE;
    return [x / 297, 1 - y / 210];
}
SKETCH_AT = sketchPlace();
SKETCH_STYLE = {
    cut: { weight: 0.5, color: '#000000', fill: '#000000' }, // the walls solid black
    visible: { weight: 0.18, color: SPEC_BLUE },
    mark: { weight: 0.25, color: SPEC_BLUE }, // the roof's outline and ridge (roofMarks)
    'cut.roof': { weight: 0.25, color: SPEC_BLUE, fill: '#d6e2ee' }, // the roof where the floor above is cut
};

// The offer as the booklet's colours have it: a blue header, the groups in blue, whole euros
SPEC_MONEY = { format: '#,##0', align: 'right' };
OFFER_TABLE = {
    font: { size: 7.5 },
    header: { fill: SPEC_BLUE, color: '#ffffff', bold: true, size: 7 },
    zebra: '#f2f6fa',
    rowHeight: 2,
    columns: {
        group: { bold: true, color: SPEC_BLUE },
        description: { wrap: 'words' },
        material: SPEC_MONEY,
        ...Object.fromEntries(['onsite', 'preparation', 'assembly', 'installation', 'finishing', 'other'].map(c => [c, { ...SPEC_MONEY, align: 'center' }])),
        'price (EUR)': { ...SPEC_MONEY, bold: true },
    },
};

// The budget (pipeline 'offer'): the offer with the added costs under its total, and a note under it
BUDGET_TABLE = { ...OFFER_TABLE, font: { size: 7 } };
BUDGET_NOTE = 'NOTE: this is an automatically generated cost estimation based on our own detailed cost models. Please consult us for checks. No rights can be derived from this document.';

/** The budget and its note on `page`: the table `width` wide from `left`, hanging from `top`, the
 *  note under it standing on `noteBottom` (fractions of the page, or of its room inside a margin) */
function budgetOn(page, { left, top, width, noteBottom })
{
    return page
        .table('budget', BUDGET_TABLE)
        .width(width)
        .height('auto')
        .pivot(0, 1)
        .position(left, top)
        .textarea(BUDGET_NOTE, { size: 7.5, color: '#4a4a4a' })
        .width(width).height(0.03).pivot(0, 0).position(left, noteBottom);
}

conceptDoc = doc
    .create('conceptdesign')
    .pipeline('conceptdesign')
    .pipeline('offer');

// 1: the cover, with the house in white lines
specPage(1)
    .textarea({ en: 'YOUR ECO HOME', nl: 'JOUW ECOHUIS' }, { size: 55, bold: true, color: '#ffffff' })
    .width(0.5418).height(0.1382).position(0.0502, 0.8941)
    .textarea({ en: 'CONCEPT DESIGN', nl: 'CONCEPT ONTWERP' }, { size: 38, bold: true, color: '#ff6b35' })
    .width(0.4506).height(0.1724).position(0.0502, 0.7550)
    .textarea('URBUILD', { size: 27.5, bold: true, color: '#f1c232' })
    .width(0.1400).height(0.0638).position(0.0568, 0.9588)
    .textarea({ en: 'Founders of URBUILD', nl: 'Founders van URBUILD' }, { size: 12, color: '#ff6b35' })
    .width(0.1512).height(0.0545).position(0.7959, 0.1785)
    .textarea({ en: 'Template v0.1', nl: 'Sjabloon v0.1' }, { size: 9, color: '#ff6b36' })
    .width(0.0689).height(0.0236).position(0.0169, 0.0244)
    .textarea({ en: 'Voilà! Your made-to-measure home - with best wishes from URBUILD', nl: 'Voilà! Jouw huis op maat - met de groeten van URBUILD' }, { size: 18, bold: true, color: '#004e89' })
    .width(0.6749).height(0.0662).position(0.0382, 0.3090)
    .textarea({ en: 'Inside you will find the main dimensions of your home, a first budget, smart savings and the build scenarios at a glance.', nl: 'Hierin vind je de hoofdmaten van je woning, een eerste begroting, slimme besparingen en de bouwscenarios op een rij.' }, { size: 14, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.6709).height(0.0836).position(0.0382, 0.2419)
    .textarea({ en: 'Feel like getting started yourself? Print, grab scissors and a pencil and draw your own floor plan. That way you go into the sketch design session well prepared, and take the first step towards your own home right away.', nl: 'Zin om zelf aan de slag te gaan? Print, pak schaar en potlood en teken je eigen plattegrond. Zo ga je goed voorbereid de schetsontwerpsessie in, en zet je meteen de eerste stap naar jouw eigen huis.' }, { size: 13.25, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.6852).height(0.1136).position(0.0382, 0.1575)
    .view('cover')
    .shapes('isoLeftFront')
    .width(0.34)
    .height(0.56)
    .pivot(0.5, 0.5)
    .position(0.70, 0.67)
    .contentAlign(['center', 'center'])
    .style({ line: { color: '#ffffff', weight: 0.35 }, visible: { color: '#ffffff' }, outline: { color: '#ffffff' }, dimensionline: { visible: false } })
    .allowOverlap();

// 2: do the sizes fit? The isometry as large as it goes (1:50, 1:75 or 1:100), with its sizes, and the
// sizes and areas, where the deck has its table
specPage(2)
    .textarea({ en: 'DO THE SIZES FIT?', nl: 'KLOPPEN DE MATEN?' }, { size: 26, bold: true, color: '#004e89' })
    .width(0.65).height(0.1).position(0.0770, 0.9522)
    .textarea({ en: `SCALE 1:${SPEC_ISO_SCALE}  ·  1 CM = ${SPEC_ISO_SCALE / 100} M`, nl: `SCHAAL 1:${SPEC_ISO_SCALE}  ·  1 CM = ${String(SPEC_ISO_SCALE / 100).replace('.', ',')} M` }, { size: 7, bold: true, color: '#0a3b63' })
    .width(0.14).height(0.0318).position(0.0545, 0.1532)
    .textarea(`${SPEC_ISO_SCALE * 4 / 100} m`, { size: 6, color: '#8a8a8a' })
    .width(0.0133).height(0.0272).position(0.1786, 0.1158)
    .textarea({ en: 'Template v0.1', nl: 'Sjabloon v0.1' }, { size: 9, color: '#ff6b36' })
    .width(0.0689).height(0.0305).position(0.0169, 0.0313)
    .view('sizes')
    .shapes('isoSizes')
    .scale(`1:${SPEC_ISO_SCALE}`)
    .style({ extension: { weight: 0.1 } })
    .width(0.65)
    .height(0.7)
    .pivot(0.5, 0.5)
    .position(0.345, 0.52)
    .contentAlign(['center', 'center'])
    .allowOverlap()
    .table('stats', { fontsize: 6 })
    .width(0.25)
    .height(0.2)
    .position(0.688, 0.84)
    .table('areas', { fontsize: 6 })
    .width(0.25)
    .height(0.2)
    .position(0.688, 0.64);

// 3: does the budget fit? The offer of this house and under its total what comes on top (ADDED_COSTS),
// with a note under it
budgetOn(specPage(3)
    .textarea({ en: 'DOES THE BUDGET FIT?', nl: 'PAST DE BEGROTING?' }, { size: 26, bold: true, color: '#004e89' })
    .width(0.65).height(0.1).position(0.0770, 0.9522)
    .textarea({ en: 'Template v0.1', nl: 'Sjabloon v0.1' }, { size: 9, color: '#ff6b36' })
    .width(0.0689).height(0.0305).position(0.0169, 0.0313),
    { left: 0.1, top: 0.845, width: 0.8, noteBottom: 0.045 });

specPage(4)
    .textarea({ en: 'SAVE EVEN MORE?', nl: 'VERDER BESPAREN?' }, { size: 26, bold: true, color: '#004e89' })
    .width(0.65).height(0.1).position(0.0770, 0.9522)
    .textarea({ en: 'General diagram of how a URHouse is built up.', nl: 'Algemeen schema van de opbouw van een URHouse.' }, { size: 7.5, color: '#4a4a4a' })
    .width(0.2138).height(0.0340).position(0.2218, 0.0546)
    .textarea({ en: 'Template v0.1', nl: 'Sjabloon v0.1' }, { size: 9, color: '#ff6b36' })
    .width(0.0689).height(0.0305).position(0.0169, 0.0313)
    .textarea({ en: 'PART', nl: 'ONDERDEEL' }, { size: 6.5, bold: true, color: '#ffffff' })
    .width(0.0492).height(0.0295).position(0.5432, 0.7970)
    .textarea({ en: 'SHARE OF\nBUILD COST', nl: 'AANDEEL\nBOUWSOM' }, { size: 5.75, bold: true, lineHeight: 1.2, color: '#ffffff' })
    .width(0.0436).height(0.0377).position(0.6391, 0.8045)
    .textarea({ en: 'SAVING\nUP TO', nl: 'BESPARING\nTOT' }, { size: 6.5, bold: true, lineHeight: 1.2, color: '#ffffff' })
    .width(0.0451).height(0.0426).position(0.7058, 0.8045)
    .textarea({ en: 'HOW YOU SAVE', nl: 'ZO BESPAAR JE' }, { size: 6.5, bold: true, color: '#ffffff' })
    .width(0.0605).height(0.0295).position(0.7690, 0.7970)
    .textarea({ en: 'SHELL', nl: 'CASCO' }, { size: 7.5, bold: true, color: '#0e4e8a' })
    .width(0.0324).height(0.0340).position(0.5432, 0.7365)
    .textarea({ en: 'Build walls, floor and roof yourself  50%\nDesign compactly  10%\nStraw bales instead of wood wool  10%', nl: 'Zelf wanden, vloer en dak bouwen  50%\nCompact ontwerpen  10%\nStrobalen i.p.v. houtwol  10%' }, { size: 6.5, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1486).height(0.0557).position(0.7690, 0.7522)
    .textarea({ en: 'INSTALLATIONS', nl: 'INSTALLATIES' }, { size: 7.5, bold: true, color: '#0e4e8a' })
    .width(0.0703).height(0.0340).position(0.5432, 0.6789)
    .textarea({ en: 'Insulate well: a smaller installation  10%', nl: 'Goed isoleren: kleinere installatie  10%' }, { size: 7, color: '#1f1f1f' })
    .width(0.1443).height(0.0318).position(0.7690, 0.6784)
    .textarea({ en: 'FACADE AND ROOF', nl: 'GEVEL EN DAK' }, { size: 7.5, bold: true, color: '#0e4e8a' })
    .width(0.0854).height(0.0340).position(0.5432, 0.6213)
    .textarea({ en: 'Fit the cladding yourself  20%\nLocal timber, loam or lime  25%\nTiles or steel instead of a green roof  20%', nl: 'Gevelbekleding zelf aanbrengen  20%\nLokaal hout, leem of kalk  25%\nPannen of staal i.p.v. groendak  20%' }, { size: 7, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1527).height(0.0600).position(0.7690, 0.6370)
    .textarea({ en: 'WINDOWS AND\nDOORS', nl: 'RAMEN EN\nDEUREN' }, { size: 7, bold: true, lineHeight: 1.2, color: '#0e4e8a' })
    .width(0.0635).height(0.0459).position(0.5432, 0.5663)
    .textarea({ en: 'Fixed windows where possible  10%\nReused frames  30%', nl: 'Vaste ramen waar het kan  10%\nHergebruikte kozijnen  30%' }, { size: 7, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1289).height(0.0459).position(0.7690, 0.5652)
    .textarea({ en: 'INTERIOR', nl: 'INTERIEUR' }, { size: 7.5, bold: true, color: '#0e4e8a' })
    .width(0.0484).height(0.0340).position(0.5432, 0.4938)
    .textarea({ en: 'Inner walls and doors yourself  15%\nTile the bathroom and toilet yourself  15%\nSecond-hand doors, kitchen, sanitary ware  30%', nl: 'Binnenwanden en -deuren zelf  15%\nBadkamer en toilet zelf betegelen  15%\nTweedehands deuren, keuken, sanitair  30%' }, { size: 6.75, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1729).height(0.0579).position(0.7690, 0.5095)
    .textarea({ en: 'FOUNDATION', nl: 'FUNDERING' }, { size: 7.5, bold: true, color: '#0e4e8a' })
    .width(0.0609).height(0.0340).position(0.5432, 0.4363)
    .textarea({ en: 'Soft ground: concrete piles needed  + X%', nl: 'Slappe grond: betonpalen nodig  + X%' }, { size: 7, color: '#1f1f1f' })
    .width(0.1507).height(0.0318).position(0.7690, 0.4357)
    .textarea({ en: 'Share of build cost: the part of the building costs this element takes on average.\nSaving up to: the most you save on that element. The percentages per measure do not simply add up.', nl: 'Aandeel bouwsom: welk deel van de bouwkosten dit onderdeel gemiddeld is.\nBesparing tot: wat je op dat onderdeel hooguit bespaart. De percentages per maatregel tellen niet zomaar op.' }, { size: 6.5, lineHeight: 1.2, color: '#595959' })
    .width(0.3864).height(0.0426).position(0.5432, 0.3899)
    .textarea({ en: 'SAVING\nTHROUGH\nDO-IT-YOURSELF\nBUILDING\nUP TO 50%', nl: 'BESPARING\nDOOR\nDOE-HET-ZELF\nBOUW\nTOT 50%' }, { size: 8, bold: true, lineHeight: 1.2, color: '#004e89', align: 'center' })
    .width(0.12).height(0.0806).pivot(0.5, 0.5).position(0.3991, 0.7514)
    .textarea({ en: 'FURTHER\nSAVING THROUGH\n“LOCAL ECOPOWER”\nUP TO 10%', nl: 'VERDERE\nBESPARING DOOR\n“LOKALE ECOPOWER”\nTOT 10%' }, { size: 8, bold: true, lineHeight: 1.2, color: '#004e89', align: 'center' })
    .width(0.12).height(0.0645).pivot(0.5, 0.5).position(0.2043, 0.4591);

specPage(5)
    .textarea({ en: 'HAVE IT BUILT OR DO IT YOURSELF?', nl: 'LATEN BOUWEN OF DOE-HET-ZELF?' }, { size: 26, bold: true, color: '#004e89' })
    .width(0.65).height(0.1).position(0.0770, 0.9522)
    .textarea({ en: 'Foundation', nl: 'Fundering' }, { size: 8, bold: true, color: '#ffffff' })
    .width(0.0505).height(0.0316).position(0.1814, 0.3397)
    .textarea({ en: 'Prefabrication', nl: 'Prefabricage' }, { size: 8, bold: true, color: '#ffffff' })
    .width(0.0651).height(0.0316).position(0.1814, 0.3073)
    .textarea({ en: 'Assembly', nl: 'Montage' }, { size: 8, bold: true, color: '#ffffff' })
    .width(0.0430).height(0.0316).position(0.1814, 0.2749)
    .textarea({ en: 'Finishing (facades & inside)', nl: 'Afbouw (gevels & binnen)' }, { size: 8, bold: true, color: '#ffffff' })
    .width(0.1172).height(0.0316).position(0.1814, 0.2425)
    .textarea({ en: 'Installations', nl: 'Installaties' }, { size: 8, bold: true, color: '#ffffff' })
    .width(0.0540).height(0.0316).position(0.1814, 0.2100)
    .textarea({ en: 'Interior', nl: 'Interieur' }, { size: 8, bold: true, color: '#ffffff' })
    .width(0.0402).height(0.0363).position(0.1814, 0.1776)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0315).position(0.4011, 0.2749)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0316).position(0.4011, 0.2100)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0363).position(0.4011, 0.1776)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0316).position(0.5717, 0.3073)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0315).position(0.5717, 0.2749)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0316).position(0.5717, 0.2100)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0363).position(0.5717, 0.1776)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0316).position(0.7423, 0.3397)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0316).position(0.7423, 0.3073)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0316).position(0.7423, 0.2749)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0316).position(0.7423, 0.2425)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0316).position(0.7423, 0.2100)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0363).position(0.7423, 0.1776)
    .textarea({ en: 'do less yourself, more taken care of', nl: 'minder zelf doen, meer ontzorgd' }, { size: 10, bold: true, color: '#ffffff' })
    .width(0.1921).height(0.0454).position(0.1718, 0.8316)
    .textarea({ en: 'do more yourself: up to approx. 50% lower costs', nl: 'meer zelf doen: tot ca. 50% lagere bouwkosten' }, { size: 10, bold: true, color: '#ffffff' })
    .width(0.2575).height(0.0454).position(0.5629, 0.8316)
    .textarea({ en: 'FULL SERVICE', nl: 'FULL-SERVICE' }, { size: 15, bold: true, color: '#ffffff' })
    .width(0.1248).height(0.0681).position(0.1940, 0.7844)
    .textarea({ en: 'DO IT YOURSELF', nl: 'DOE-HET-ZELF' }, { size: 13, bold: true, color: '#ffffff' })
    .width(0.1243).height(0.0590).position(0.5373, 0.7844)
    .textarea({ en: 'FULL SERVICE', nl: 'FULL-SERVICE' }, { size: 15, color: '#004e89' })
    .width(0.1230).height(0.0299).position(0.1715, 0.6053)
    .textarea({ en: 'The builder builds your home from foundation to (if you like) interior. You choose, we and our regular builders arrange the rest. With some builders you can join in. Even then the build is entirely our responsibility, with a 10-year statutory guarantee on the whole.', nl: 'De bouwer bouwt je huis van fundering tot (als je wilt) interieur. Jij kiest, wij en onze vaste bouwers regelen de rest. Bij sommige bouwers mag je meebouwen. Ook dan valt de bouw volledig onder onze verantwoordelijkheid, met 10 jaar wettelijke garantie op het geheel.' }, { size: 8, lineHeight: 1.2, color: '#4a4a4a' })
    .width(0.1333).height(0.1815).position(0.1715, 0.5746)
    .textarea({ en: 'BUILDING KIT', nl: 'BOUWPAKKET' }, { size: 15, color: '#004e89' })
    .width(0.1251).height(0.0299).position(0.5150, 0.6053)
    .textarea({ en: 'You assemble your home yourself as a kit, including the installations. We supply the kit with drawings and instructions.', nl: 'Je bouwt je huis zelf op als bouwpakket, inclusief de installaties. Wij leveren het pakket met tekeningen en instructies.' }, { size: 8, lineHeight: 1.2, color: '#4a4a4a' })
    .width(0.1172).height(0.1008).position(0.5150, 0.5746)
    .textarea({ en: 'COMPLETE', nl: 'VOLLEDIG' }, { size: 15, color: '#004e89' })
    .width(0.0952).height(0.0299).position(0.6855, 0.6053)
    .textarea({ en: 'You build everything yourself, with our drawings, order lists and helpline.', nl: 'Je bouwt alles zelf, met onze tekeningen, bestellijsten en hulplijn.' }, { size: 7.5, lineHeight: 1.2, color: '#4a4a4a' })
    .width(0.1244).height(0.0643).position(0.6855, 0.5746)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0317).position(0.4011, 0.2425)
    .textarea({ en: 'YOU', nl: 'ZELF' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0242).height(0.0317).position(0.5717, 0.2425)
    .textarea({ en: 'FINISHING', nl: 'AFBOUW' }, { size: 15, color: '#004e89' })
    .width(0.0875).height(0.0299).position(0.3442, 0.6053)
    .textarea({ en: 'The builder puts up a wind- and watertight shell. You do the facade and the interior finishing; installations you do yourself or have done. Condition: you take building supervision and follow a course for each part you do yourself (unless you are a professional). You get clear instructions from us.', nl: 'De bouwer zet een wind- en waterdicht casco neer. Gevel en binnenafwerking doe jij; installaties doe je zelf of laat je doen. Voorwaarde: je neemt bouwbegeleiding af en volgt per onderdeel dat je zelf doet een cursus (tenzij je vakman bent). Je krijgt van ons duidelijke instructies.' }, { size: 7.75, lineHeight: 1.2, color: '#4a4a4a' })
    .width(0.1412).height(0.1758).position(0.3442, 0.5746)
    .textarea({ en: 'NOTE  What you carry out yourself is your responsibility: if something goes wrong, the costs are yours too. Our tip: always have the roofing, the fitting and sealing of frames and the airtight taping done by a professional.', nl: 'LET OP  Wat je zelf uitvoert, valt onder jouw verantwoordelijkheid: gaat er iets mis, dan zijn de kosten ook voor jou. Onze tip: laat dakbedekking, het plaatsen en afdichten van kozijnen en het luchtdicht tapen laten altijd door een vakman doen.' }, { size: 7.5, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.4983).height(0.0492).position(0.3389, 0.3946)
    .textarea({ en: 'Template v0.1', nl: 'Sjabloon v0.1' }, { size: 9, color: '#ff6b36' })
    .width(0.0689).height(0.0305).position(0.0169, 0.0313);

// (6, the deck's '5. get started yourself', is left out: the pages to do so follow without it)

// A: get started yourself: the plot, with the house to cut out at 1:200 bottom left, in the deck's
// frame, its name under it
// the view as large as the frame, or as the house when it is larger (a view draws nothing that does
// not fit in it); then from the frame's bottom left, so it stays on the page. In mm on the page
SITE_SIZE = [(SPEC_W + SPEC_OVERHANGS.left + SPEC_OVERHANGS.right) / SITE_SCALE,
             (SPEC_D + SPEC_OVERHANGS.front + SPEC_OVERHANGS.back) / SITE_SCALE];
SITE_VIEW = SITE_SIZE.map((size, i) => Math.max(2 * SITE_FRAME.half[i], size + 4));
SITE_MIDDLE = [
    (SITE_VIEW[0] > 2 * SITE_FRAME.half[0]) ? SITE_FRAME.middle[0] - SITE_FRAME.half[0] + SITE_VIEW[0] / 2 : SITE_FRAME.middle[0],
    (SITE_VIEW[1] > 2 * SITE_FRAME.half[1]) ? SITE_FRAME.middle[1] + SITE_FRAME.half[1] - SITE_VIEW[1] / 2 : SITE_FRAME.middle[1]];
SITE_AT = [SITE_MIDDLE[0] / 297, 1 - SITE_MIDDLE[1] / 210];
SITE_LABEL_Y = 1 - (SITE_MIDDLE[1] + SITE_SIZE[1] / 2 + 1.5) / 210;
specPage(7)
    .textarea({ en: 'YOUR PLOT  Online we could not take your plot into account yet. But there is an opportunity here: because we do not work with fixed sizes, home and plot can later fit each other exactly. So this is important information.', nl: 'JOUW KAVEL  Online konden we je kavel nog niet meenemen. Maar hier zit wel een kans: omdat we niet met vaste maten werken, is het mogelijk huis en kavel straks precies op elkaar aan te laten sluiten. Dit is dus belangrijke informatie.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.2025).height(0.1000).position(0.7704, 0.7312)
    .textarea({ en: 'SUN AND ROOF  Place the sun where it is at midday. Which way does the ridge run?\nSolar panels work fine facing south and east-west. Do you want them in sight, or rather not? Mind the neighbours and existing trees too.', nl: 'ZON EN DAK  Leg de zon waar hij \'s middags staat. Welke kant op loopt de nok?\nZonnepanelen werken op het zuiden én op oost-west prima. Wil je ze in het zicht of juist niet? Let ook op de buren en bestaande bomen.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1990).height(0.1000).position(0.7704, 0.6304)
    .textarea({ en: 'OVERHANG  An overhang is more than sun shading. It lets you open a window or door sooner, you sit there in the dry, and inside and outside flow together more. With a bench or wall storage under it you \'activate\' the space around your home. Smart overhangs sometimes also mean: inside can be more compact.', nl: 'OVERSTEK  Een overstek is meer dan zonwering. Je zet zo ook eerder een raam of deur open, je zit er droog en binnen en buiten lopen meer in elkaar over. Met een bankje of wandopslag eronder \'activeer\' je de ruimte rond je huis. Slimme overstekken betekenen zo soms ook: binnen kan het compacter.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.2033).height(0.1353).position(0.7704, 0.5295)
    .textarea({ en: 'ROUTE AND OUTBUILDINGS  Draw the route from the street to the front door. Where do the car, the bikes, the bins and a shed go? Is there a house already? Draw it in. Think of access for the builder and materials too.', nl: 'ROUTE EN BIJGEBOUWEN  Teken de route van straat naar voordeur. Waar komen de eventuele auto, de fietsen, kliko\'s en een schuur? Staat er al een woning? Teken hem erbij. Denk ook aan de bereikbaarheid voor bouwer en materiaal.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.2050).height(0.1008).position(0.7704, 0.3934)
    .textarea({ en: 'GET STARTED YOURSELF: PLOT', nl: 'ALVAST ZELF AAN DE SLAG: KAVEL' }, { size: 26, bold: true, color: '#004e89' })
    .width(0.65).height(0.1).position(0.0770, 0.9522)
    .textarea({ en: 'PLOT CHECK Draw your plot on the grid: one square is 1 x 1 metre. Cut out your home and the pieces below and move them around until it feels right.', nl: 'KAVEL CHECK Teken je kavel op het grid: één hokje is 1 x 1 meter. Knip je huis en de stukjes onderaan uit en schuif tot het naar jouw idee klopt.' }, { size: 9, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1969).height(0.0953).position(0.7744, 0.8714)
    .textarea({ en: 'tree ⌀ 5 m', nl: 'boom ⌀ 5 m' }, { size: 6, color: '#0b3b63' })
    .width(0.0392).height(0.0272).position(0.2746, 0.0614)
    .textarea({ en: 'tree ⌀ 3 m', nl: 'boom ⌀ 3 m' }, { size: 6, color: '#0b3b63' })
    .width(0.0392).height(0.0272).position(0.3656, 0.1413)
    .textarea({ en: 'shrubs', nl: 'struiken' }, { size: 6, color: '#0b3b63' })
    .width(0.0267).height(0.0272).position(0.3705, 0.0493)
    .textarea({ en: 'deck 4 x 3 m', nl: 'vlonder 4 x 3 m' }, { size: 6, color: '#0b3b63' })
    .width(0.0490).height(0.0272).position(0.4387, 0.1371)
    .textarea({ en: 'shed 3 x 2.5 m', nl: 'schuur 3 x 2,5 m' }, { size: 6, color: '#0b3b63' })
    .width(0.0511).height(0.0272).position(0.5101, 0.1495)
    .textarea({ en: 'dining table', nl: 'eettafel' }, { size: 6, color: '#0b3b63' })
    .width(0.0385).height(0.0272).position(0.5815, 0.1567)
    .textarea({ en: 'lounge sofa', nl: 'loungebank' }, { size: 6, color: '#0b3b63' })
    .width(0.0382).height(0.0272).position(0.6276, 0.1543)
    .textarea({ en: 'bench', nl: 'bankje' }, { size: 6, color: '#0b3b63' })
    .width(0.0182).height(0.0272).position(0.6759, 0.2210)
    .textarea({ en: 'rain barrel', nl: 'regenton' }, { size: 5, lineHeight: 1.2, color: '#0b3b63' })
    .width(0.0219).height(0.0328).position(0.7044, 0.1914)
    .textarea({ en: 'bins', nl: 'kliko\'s' }, { size: 6, color: '#0b3b63' })
    .width(0.0206).height(0.0272).position(0.6809, 0.1576)
    .textarea({ en: 'car', nl: 'auto' }, { size: 6, color: '#0b3b63' })
    .width(0.0157).height(0.0272).position(0.4565, 0.0466)
    .textarea({ en: 'bikes', nl: 'fietsen' }, { size: 6, color: '#0b3b63' })
    .width(0.0230).height(0.0272).position(0.5341, 0.0709)
    .textarea({ en: 'sun', nl: 'zon' }, { size: 6, color: '#0b3b63' })
    .width(0.0124).height(0.0272).position(0.5980, 0.0552)
    .textarea({ en: 'best\nview', nl: 'mooiste\nuitzicht' }, { size: 6, lineHeight: 1.2, color: '#0b3b63' })
    .width(0.0275).height(0.0393).position(0.6401, 0.0552)
    .textarea({ en: 'morning coffee', nl: 'ochtendkoffie' }, { size: 6, color: '#0b3b63' })
    .width(0.0503).height(0.0272).position(0.6802, 0.0552)
    .textarea({ en: 'SCALE 1:200  ·  1 SQUARE = 1 X 1 M', nl: 'SCHAAL 1:200  ·  1 HOKJE = 1 X 1 M' }, { size: 7, bold: true, color: '#0b3b63' })
    .width(0.1288).height(0.0318).position(0.0399, 0.3308)
    .textarea('8 m', { size: 6, color: '#8a8a8a' })
    .width(0.0129).height(0.0272).position(0.1643, 0.2936)
    .textarea({ en: 'CUT OUT AND PLACE ON YOUR PLOT     all at scale 1:200, except the yellow stickers', nl: 'KNIP UIT EN LEG OP JE KAVEL     alles op schaal 1:200, behalve de gele stickers' }, { size: 7, color: '#5e86ad' })
    .width(0.3142).height(0.0318).position(0.0568, 0.2654)
    .textarea({ en: 'Template v0.1', nl: 'Sjabloon v0.1' }, { size: 9, color: '#ff6b36' })
    .width(0.0689).height(0.0305).position(0.0169, 0.0313)
    .textarea({ en: 'Where is north?', nl: 'Waar is het noorden?' }, { size: 8.5, color: '#0a3b63' })
    .width(0.0985).height(0.0168).position(0.6383, 0.9479)
    .textarea({ en: 'Draw an arrow in the circle', nl: 'Teken een pijl in de cirkel' }, { size: 8.5, color: '#0a3b63' })
    .width(0.1227).height(0.0386).position(0.6318, 0.9302)
    .textarea(SPEC_LETTERS[7] ?? '', { size: 14, bold: true, color: '#ffffff', align: 'center' })
    .width(0.04).height(0.04).pivot(0.5, 0.5).position(0.0489, 0.9218)
    .view('plot')
    .shapes('planSite')
    .scale(`1:${SITE_SCALE}`)
    .style(SKETCH_STYLE)
    .width(SITE_VIEW[0] / 297)
    .height(SITE_VIEW[1] / 210)
    .pivot(0.5, 0.5)
    .position(SITE_AT[0], SITE_AT[1])
    .contentAlign(['center', 'center'])
    .allowOverlap()
    .textarea({ en: 'your home', nl: 'jouw woning' }, { size: 6, color: '#0b3b63', align: 'center' })
    .width(0.1)
    .height(0.02)
    .pivot(0.5, 1)
    .position(SITE_AT[0], SITE_LABEL_Y);

// B: sketch your ground floor: the plan at 1:50 on the grid
specPage(8)
    .textarea({ en: 'SKETCH YOUR GROUND FLOOR', nl: 'SCHETS JE BEGANE GROND' }, { size: 26, bold: true, color: '#004e89' })
    .width(0.65).height(0.1).position(0.0770, 0.9522)
    .textarea({ en: `SCALE 1:${SKETCH_SCALE}`, nl: `SCHAAL 1:${SKETCH_SCALE}` }, { size: 7, bold: true, color: '#0b3b63' })
    .width(0.07).height(0.0318).position(0.0366, 0.8692)
    .textarea(`${SKETCH_SCALE / 50} m`, { size: 6, color: '#8a8a8a' })
    .width(0.02).height(0.0218).position(0.0950, 0.8319)
    .textarea({ en: 'dashed line = roof overhang', nl: 'stippellijn = dakoverstek' }, { size: 6.5, color: '#5e86ad' })
    .width(0.0970).height(0.0295).position(0.0331, 0.8092)
    .textarea({ en: 'FROM OUTSIDE IN', nl: 'VAN BUITEN NAAR BINNEN' }, { size: 10.5, bold: true, color: '#004e89' })
    .width(0.1608).height(0.0325).position(0.7704, 0.7312)
    .textarea({ en: 'Now it gets personal: how do you lay out your home? If you would like a little help to get going, our tip is: start outside. Where does the sun come from, and so where do you want your outdoor spot? Which room do you then want to walk to it from easily? See, you are on your way already.', nl: 'Nu wordt het persoonlijk: hoe deel je je huis in? Mocht je het fijn vinden om even op weg te worden geholpen is onze tip: begin buiten. Waar komt de zon vandaan en waar wil je dus je buitenplek? Welke ruimte wil je daar vervolgens makkelijk naar toe kunnen lopen? Kijk, je bent al op weg.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.2030).height(0.1310).position(0.7704, 0.6979)
    .textarea({ en: 'WINDOWS AND DOORS  Thinking about windows gives a nice structure too. Where does the morning light come in, where the evening light? Where is the best view, and which window and which room go with it?', nl: 'RAMEN EN DEUREN  Ook het nadenken over ramen biedt een fijne structuur. Waar valt het ochtendlicht binnen, waar het avondlicht? Waar is het mooiste uitzicht, en welk raam en welke ruimte hoort daarbij?' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.2031).height(0.1008).position(0.7704, 0.5661)
    .textarea({ en: 'STAIRS  A second structuring item: how do you connect upstairs and downstairs? Does the stair open into the room or come from a hall? Do you bump your head upstairs? Will you go for a void?', nl: 'TRAP  Een tweede structurerend item: hoe verbind je boven en beneden? Komt de trap open in de ruimte of vanuit een hal? Stoot je boven je hoofd niet? Ga je voor een vide?' }, { size: 7.5, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1847).height(0.0836).position(0.7704, 0.4640)
    .textarea({ en: 'BATH AND BED  Sanitary is the third main topic. Handy: a bathroom or toilet needs little daylight. Do you want everything downstairs, so you can grow old here? Do you want to sleep downstairs (later): how big is the bed and on how many sides do you walk around it? Or do you put it upstairs, and preferably as compact as possible?', nl: 'BAD EN BED  Sanitair vormt het derde hoofdonderwerp. Handig: een badkamer of wc heeft weinig daglicht nodig. Wil je alles beneden, zodat je hier oud kunt worden? Wil je (later) beneden slapen: hoe groot is het bed en aan hoeveel kanten loop je eromheen? Of doe je het boven en het liefst zo compact mogelijk?' }, { size: 7.75, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.2052).height(0.1289).position(0.7704, 0.3795)
    .textarea({ en: 'TIP  A hall is nice, but it takes space. A covered entrance deck under the overhang, with a bench and an outdoor cupboard, may replace it. Shoes off before you come in?', nl: 'TIP  Een hal is fijn, maar kost ruimte. Een overdekte entree vlonder onder het overstek, met bankje en buitenkast, kan hem mogelijk vervangen. Schoenen uit voor je binnenkomt?' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1914).height(0.1008).position(0.7704, 0.2421)
    .textarea({ en: 'FIRST LAYOUT  Sketch your ground floor. Cut out the stairs, kitchens and furniture on the pages further on, slide and stick, or sketch them yourself. Feel free to make several versions.', nl: 'EERSTE INDELING  Schets je begane grond. Knip trappen, keukens en meubels op de pagina verderop uit, schuif en plak, of schets zelf. Maak gerust meerdere varianten.' }, { size: 8.5, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1735).height(0.1071).position(0.7744, 0.8803)
    .textarea({ en: 'Template v0.1', nl: 'Sjabloon v0.1' }, { size: 9, color: '#ff6b36' })
    .width(0.0689).height(0.0305).position(0.0169, 0.0313)
    .textarea(SPEC_LETTERS[8] ?? '', { size: 14, bold: true, color: '#ffffff', align: 'center' })
    .width(0.04).height(0.04).pivot(0.5, 0.5).position(0.0489, 0.9218)
    .view('ground floor')
    .shapes('planGround')
    .scale(`1:${SKETCH_SCALE}`)
    .style(SKETCH_STYLE)
    .width(0.66)
    .height(0.84)
    .pivot(0.5, 0.5)
    .position(SKETCH_AT[0], SKETCH_AT[1])
    .contentAlign(['center', 'center'])
    .allowOverlap();

// C: up we go: the house cut higher, at 1:50 on the grid; only with a floor above
if (UPPER_FLOOR)
{
    specPage(9)
        .textarea({ en: 'UP WE GO!', nl: 'OP NAAR BOVEN!' }, { size: 26, bold: true, color: '#004e89' })
    .width(0.65).height(0.1).position(0.0770, 0.9522)
    .textarea({ en: `SCALE 1:${SKETCH_SCALE}`, nl: `SCHAAL 1:${SKETCH_SCALE}` }, { size: 7, bold: true, color: '#0b3b63' })
    .width(0.07).height(0.0318).position(0.0366, 0.8692)
    .textarea(`${SKETCH_SCALE / 50} m`, { size: 6, color: '#8a8a8a' })
    .width(0.02).height(0.0218).position(0.0950, 0.8319)
    .textarea({ en: 'dashed line = roof overhang', nl: 'stippellijn = dakoverstek' }, { size: 6.5, color: '#5e86ad' })
    .width(0.0970).height(0.0295).position(0.0331, 0.8092)
    .textarea({ en: 'QUESTIONS TO INSPIRE YOU', nl: 'VRAGEN OM JE TE INSPIREREN' }, { size: 11, bold: true, color: '#004e89' })
    .width(0.1925).height(0.0325).position(0.7704, 0.7312)
    .textarea({ en: '> What is the view from your bed?', nl: '> Hoe is het uitzicht vanaf je bed?' }, { size: 8, color: '#1f1f1f' })
    .width(0.1446).height(0.0231).position(0.7704, 0.6979)
    .textarea({ en: '> Where does the stair come out upstairs, and is that a nice spot?', nl: '> Waar kom je boven uit met de trap, en is dat een fijne plek?' }, { size: 7.75, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1933).height(0.0408).position(0.7704, 0.6739)
    .textarea({ en: '> Can you open a window opposite another window in every room for a summer breeze?', nl: '> Kun je in elke kamer een raam tegenover een ander raam openzetten voor een zomerbriesje?' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1992).height(0.0415).position(0.7704, 0.6323)
    .textarea({ en: 'TIP  Want several rooms upstairs? Let the stair come out somewhere in the middle. Then you reach everything without long corridors.', nl: 'TIP  Wil je boven meerdere kamers? Laat de trap ergens in het midden uitkomen. Dan kom je overal zonder lange gangen.' }, { size: 7.5, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.2022).height(0.0643).position(0.7704, 0.5650)
    .textarea({ en: 'TIP  Feel free to draw a void. If you want more space later, you build a floor into it. That way your home grows with you.', nl: 'TIP  Teken gerust een vide. Wil je later meer ruimte, dan bouw je er een vloer in. Zo groeit je huis mee.' }, { size: 7.5, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1977).height(0.0643).position(0.7704, 0.4995)
    .textarea({ en: 'TIP  A loft bed turns a small children\'s room into a place where a lot is possible, and it often fits fine under the ridge.', nl: 'TIP  Een hoogslaper maakt van een klein kinderkamertje een plek waar veel kan en past vaak prima in de nok.' }, { size: 7.5, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.2012).height(0.0643).position(0.7704, 0.4339)
    .textarea({ en: 'TIP  Views to two sides and light from above make small rooms bigger. Is the roof lower? Then a roof window gives light, fresh air and some extra headroom where you need it.', nl: 'TIP  Uitzicht naar twee kanten en licht van boven maken kleine ruimtes groter. Is het dak lager, dan geeft een dakraam licht, frisse lucht en plaatselijk extra stahoogte.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.2040).height(0.0847).position(0.7704, 0.3684)
    .textarea({ en: 'FIRST LAYOUT  Now draw the upper floor. Place or draw the stair in the same spot as downstairs: it connects the two levels.', nl: 'EERSTE INDELING  Teken nu de verdieping. Leg of teken de trap op dezelfde plek als beneden: die verbindt de twee lagen.' }, { size: 9, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1903).height(0.0953).position(0.7744, 0.8714)
    .textarea({ en: 'Template v0.1', nl: 'Sjabloon v0.1' }, { size: 9, color: '#ff6b36' })
    .width(0.0689).height(0.0305).position(0.0169, 0.0313)
    .textarea(SPEC_LETTERS[9] ?? '', { size: 14, bold: true, color: '#ffffff', align: 'center' })
    .width(0.04).height(0.04).pivot(0.5, 0.5).position(0.0489, 0.9218)
        .view('upper floor')
        .shapes('planUp')
        .scale(`1:${SKETCH_SCALE}`)
        .style(SKETCH_STYLE)
        .width(0.66)
        .height(0.84)
        .pivot(0.5, 0.5)
        .position(SKETCH_AT[0], SKETCH_AT[1])
        .contentAlign(['center', 'center'])
        .allowOverlap();
}

specPage(10)
    .textarea({ en: 'YOUR PUZZLE PIECES', nl: 'JE PUZZELSTUKJES' }, { size: 26, bold: true, color: '#004e89' })
    .width(0.65).height(0.1).position(0.0770, 0.9522)
    .textarea({ en: 'SCALE 1:50', nl: 'SCHAAL 1:50' }, { size: 7, bold: true, color: '#0b3b63' })
    .width(0.0513).height(0.0318).position(0.2916, 0.1194)
    .textarea('2 m', { size: 6, color: '#8a8a8a' })
    .width(0.0129).height(0.0272).position(0.6834, 0.9081)
    .textarea({ en: 'STAIRS', nl: 'TRAPPEN' }, { size: 11.5, bold: true, color: '#004e89' })
    .width(0.0633).height(0.0522).position(0.0265, 0.8756)
    .textarea({ en: 'INSTALLATIONS', nl: 'INSTALLATIES' }, { size: 9.5, bold: true, color: '#004e89' })
    .width(0.0888).height(0.0431).position(0.0265, 0.3464)
    .textarea({ en: 'KITCHENS', nl: 'KEUKENS' }, { size: 11, bold: true, color: '#004e89' })
    .width(0.0653).height(0.0499).position(0.2489, 0.8756)
    .textarea({ en: 'BATHROOMS', nl: 'BADKAMERS' }, { size: 10.5, bold: true, color: '#004e89' })
    .width(0.0805).height(0.0476).position(0.4882, 0.8756)
    .textarea({ en: 'smallest possible stair', nl: 'kleinst mogelijke trap' }, { size: 6, color: '#5e86ad' })
    .width(0.0704).height(0.0272).position(0.0265, 0.7531)
    .textarea({ en: 'HANDY Here are some handy building blocks to start your interior. Cut them out and move them around on your floor plans. They are deliberately as compact as can be. Bigger sizes are always possible.', nl: 'HANDIG Hierbij enkele handige start-interieur bouwstenen. Knip ze uit en schuif ermee op je plattegronden. Ze zijn bewust uiterst compact. Grotere maten kunnen altijd.' }, { size: 8.25, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1934).height(0.1040).position(0.7744, 0.8803)
    .textarea('UR ELEMENTS', { size: 11.5, bold: true, color: '#004e89' })
    .width(0.0924).height(0.0325).position(0.7806, 0.7311)
    .textarea({ en: 'We make stairs, kitchens, cupboards and benches with URElements: made-to-measure interior kits. Later in the process you can design them yourself in a simple 3D configurator, we mill them from sheet material and you slot them together yourself. With smart joints, so they come apart again later too.', nl: 'Trappen, keukens, kasten en zitbanken maken we met URElements: interieur bouwpakketten op maat. Later in het proces ontwerp je ze eventueel zelf in een eenvoudige 3D-configurator, wij frezen ze uit plaatmateriaal en jij schuift ze zelf in elkaar. Met slimme verbindingen, dus later ook weer uit elkaar te halen.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1793).height(0.1473).position(0.7806, 0.6978)
    .textarea({ en: 'SMALL WORKS, BIG TOO', nl: 'KLEIN KAN, GROOT OOK' }, { size: 9.5, bold: true, color: '#004e89' })
    .width(0.1343).height(0.0300).position(0.7806, 0.5497)
    .textarea({ en: 'The puzzle pieces here are super compact basic layouts that work. Bigger sizes are always possible.', nl: 'De puzzelstukjes hier zijn supercompacte basis-indelingen die werken. Grotere maten kunnen altijd.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1725).height(0.0597).position(0.7806, 0.5188)
    .textarea({ en: 'Missing a smart solution? We are happy to add ideas from future residents to the library.', nl: 'Mis je een slimme oplossing? Ideeën van aspirant bewoners voegen we graag toe aan de bibliotheek.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1711).height(0.0604).position(0.7806, 0.4583)
    .textarea({ en: 'AND THE RULES?', nl: 'EN DE REGELS?' }, { size: 9.5, bold: true, color: '#004e89' })
    .width(0.0927).height(0.0300).position(0.7806, 0.3971)
    .textarea({ en: 'Of course there are building rules. Do not let them hold you back now: we go through them together in the concept design session.', nl: 'Natuurlijk gelden er bouwregels. Laat je daar nu niet door remmen: in de conceptontwerp sessie lopen we ze samen na.' }, { size: 7.5, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1785).height(0.0643).position(0.7806, 0.3663)
    .textarea({ en: 'AND THE ABBREVIATIONS?', nl: 'EN DE AFKORTINGEN?' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.1245).height(0.0300).position(0.7806, 0.2875)
    .textarea({ en: 'TR technical room (heat pump and ventilation) · MK meter cupboard · WM washing machine · KK fridge. The circle in the bathroom (1500 mm) is the turning circle for a wheelchair.', nl: 'TR technische ruimte (warmtepomp en ventilatie) · MK meterkast · WM wasmachine · KK koelkast. De cirkel in de badkamer (1500 mm) is de draaicirkel voor een rolstoel.' }, { size: 7.75, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1717).height(0.0977).position(0.7806, 0.2567)
    .textarea({ en: 'Can also be linked', nl: 'Ook te schakelen' }, { size: 7, lineHeight: 1.2, color: '#004e89' })
    .width(0.0403).height(0.0459).position(0.6497, 0.4721)
    .textarea({ en: 'Template v0.1', nl: 'Sjabloon v0.1' }, { size: 9, color: '#ff6b36' })
    .width(0.0689).height(0.0305).position(0.0169, 0.0313)
    .textarea(SPEC_LETTERS[10] ?? '', { size: 14, bold: true, color: '#ffffff', align: 'center' })
    .width(0.04).height(0.04).pivot(0.5, 0.5).position(0.0489, 0.9218);

specPage(11)
    .textarea({ en: 'FURNISH YOUR HOME', nl: 'RICHT JE HUIS IN' }, { size: 26, bold: true, color: '#004e89' })
    .width(0.65).height(0.1).position(0.0770, 0.9522)
    .textarea({ en: 'SCALE 1:50', nl: 'SCHAAL 1:50' }, { size: 7, bold: true, color: '#0b3b63' })
    .width(0.0513).height(0.0318).position(0.5590, 0.9455)
    .textarea('2 m', { size: 6, color: '#8a8a8a' })
    .width(0.0129).height(0.0272).position(0.6834, 0.9081)
    .textarea({ en: 'FURNITURE', nl: 'MEUBELS' }, { size: 9.5, bold: true, color: '#004e89' })
    .width(0.0632).height(0.0431).position(0.0265, 0.8718)
    .textarea({ en: 'CUPBOARDS', nl: 'KASTEN' }, { size: 7.5, bold: true, color: '#004e89' })
    .width(0.0556).height(0.0340).position(0.0331, 0.5169)
    .textarea({ en: 'INNER WALLS WITH DOORS', nl: 'BINNENWANDEN MET DEUREN' }, { size: 10.5, bold: true, color: '#004e89' })
    .width(0.1846).height(0.0476).position(0.0331, 0.4001)
    .textarea({ en: 'WINDOWS', nl: 'RAMEN' }, { size: 8, bold: true, color: '#004e89' })
    .width(0.0498).height(0.0363).position(0.0331, 0.2928)
    .textarea('60 x 60 cm', { size: 6.5, color: '#5e86ad' })
    .width(0.0399).height(0.0269).position(0.0331, 0.4278)
    .textarea('60 x 60 cm', { size: 6.5, color: '#5e86ad' })
    .width(0.0399).height(0.0295).position(0.2758, 0.4278)
    .textarea('40 x 60 cm', { size: 6.5, color: '#5e86ad' })
    .width(0.0402).height(0.0295).position(0.3972, 0.4373)
    .textarea('90 x 200 cm', { size: 6.5, color: '#5e86ad' })
    .width(0.0449).height(0.0295).position(0.1477, 0.5306)
    .textarea('160 x 200 cm', { size: 6.5, color: '#5e86ad' })
    .width(0.0476).height(0.0295).position(0.1293, 0.6578)
    .textarea({ en: 'front door', nl: 'voordeur' }, { size: 7, color: '#0b3b63' })
    .width(0.0399).height(0.0318).position(0.1058, 0.2674)
    .textarea({ en: '1.1 m', nl: '1,1 m' }, { size: 7, bold: true, color: '#0b3b63' })
    .width(0.0186).height(0.0318).position(0.1142, 0.1864)
    .textarea({ en: 'double door/window', nl: 'dubbele deur/raam' }, { size: 7, color: '#0b3b63' })
    .width(0.0775).height(0.0318).position(0.2207, 0.2674)
    .textarea({ en: '1.8 m', nl: '1,8 m' }, { size: 7, bold: true, color: '#0b3b63' })
    .width(0.0206).height(0.0318).position(0.2467, 0.1864)
    .textarea({ en: 'double window', nl: 'dubbel raam' }, { size: 7, color: '#0b3b63' })
    .width(0.0565).height(0.0318).position(0.3730, 0.2674)
    .textarea({ en: '1.2 m', nl: '1,2 m' }, { size: 7, bold: true, color: '#0b3b63' })
    .width(0.0206).height(0.0318).position(0.3870, 0.1864)
    .textarea({ en: 'standard window', nl: 'standaard raam' }, { size: 7, color: '#0b3b63' })
    .width(0.0656).height(0.0318).position(0.4783, 0.2674)
    .textarea({ en: '0.9 m', nl: '0,9 m' }, { size: 7, bold: true, color: '#0b3b63' })
    .width(0.0227).height(0.0318).position(0.4980, 0.1864)
    .textarea({ en: 'toilet window', nl: 'toiletraam' }, { size: 7, color: '#0b3b63' })
    .width(0.0508).height(0.0318).position(0.5806, 0.2674)
    .textarea({ en: '0.6 m', nl: '0,6 m' }, { size: 7, bold: true, color: '#0b3b63' })
    .width(0.0228).height(0.0318).position(0.5895, 0.1864)
    .textarea({ en: 'GOOD TO KNOW', nl: 'GOED OM TE WETEN' }, { size: 10.5, bold: true, color: '#004e89' })
    .width(0.1254).height(0.0325).position(0.7704, 0.7312)
    .textarea({ en: 'You can stick windows and doors into the wall of your floor plan. You will find the same sizes on the fold-out sheet.', nl: 'Ramen en deuren kun je in de muur van je plattegrond plakken. Dezelfde maten vind je terug op de vouwplaat.' }, { size: 7.75, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1872).height(0.0584).position(0.7704, 0.6979)
    .textarea({ en: 'Taking your old sofa along? Measure it and add it. Grandma\'s cupboard fits at scale too.', nl: 'Neem je je oude bank mee? Meet hem op en zet hem erbij. Ook die ene kast van oma past op schaal.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.2005).height(0.0591).position(0.7704, 0.6386)
    .textarea({ en: 'TIP The height of the window sill is entirely up to you. Here you see standard sizes that work well in practice. Another size is possible too, if the spot asks for it.', nl: 'TIP De hoogte van de vensterbank is helemaal vrij. Hier zie je standaardmaten die in de praktijk goed werken. Een ander formaat kan ook, als de plek erom vraagt.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.2049).height(0.0824).position(0.7704, 0.5787)
    .textarea({ en: 'TIP  A low window sill, certainly one you can sit in, feels roomier straight away. A high sill leaves you free to put furniture against the wall.', nl: 'TIP  Een lage vensterbank, zeker een waar je in kunt zitten, voelt meteen ruimer. Een hoge vensterbank laat je juist vrij om meubels tegen de wand te zetten.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1972).height(0.0824).position(0.7704, 0.4955)
    .textarea({ en: 'TIP   Turn a whole wall into a wall of cupboards. It takes little space, gives lots of storage and keeps your home calm and tidy.', nl: 'TIP   Maak van een hele wand een kastenwand. Het kost weinig ruimte, geeft veel bergruimte en houdt je huis rustig en opgeruimd.' }, { size: 8, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.2028).height(0.0686).position(0.7704, 0.4123)
    .textarea({ en: 'HANDY  Stick or draw furniture, cupboards and walls into your floor plans. You see at once whether everything fits. Check your window positions right away with the windows.', nl: 'HANDIG  Plak of teken meubels, kasten en wanden in je plattegronden. Zo zie je meteen of alles past. Check met de ramen meteen je raamposities.' }, { size: 8.25, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.1923).height(0.1040).position(0.7744, 0.8714)
    .textarea({ en: 'Template v0.1', nl: 'Sjabloon v0.1' }, { size: 9, color: '#ff6b36' })
    .width(0.0689).height(0.0305).position(0.0169, 0.0313)
    .textarea(SPEC_LETTERS[11] ?? '', { size: 14, bold: true, color: '#ffffff', align: 'center' })
    .width(0.04).height(0.04).pivot(0.5, 0.5).position(0.0489, 0.9218);

specPage(12)
    .textarea("LET'S BUILD IT!", { size: 63, bold: true, color: '#ffffff' })
    .width(0.5135).height(0.2859).position(0.0502, 0.8941)
    .textarea({ en: 'ON TO YOUR ECO HOME', nl: 'OP NAAR JOUW ECOHUIS' }, { size: 24.5, bold: true, color: '#ff6b35' })
    .width(0.3552).height(0.0638).position(0.0568, 0.9588)
    .textarea({ en: 'Founders of URBUILD', nl: 'Founders van URBUILD' }, { size: 12, color: '#ff6b35' })
    .width(0.1512).height(0.0528).position(0.7959, 0.1684)
    .textarea({ en: 'WE\'D LOVE TO HEAR FROM YOU', nl: 'WE HOREN GRAAG VAN JE' }, { size: 22.5, bold: true, color: '#004f8a' })
    .width(0.4125).height(0.0723).position(0.0461, 0.3278)
    .textarea({ en: 'This drawing is the beginning. Together we turn it into a home that fits perfectly.', nl: 'Deze tekening is het begin. Samen maken we er een huis van dat perfect past.' }, { size: 12, color: '#1f1f1f' })
    .width(0.5093).height(0.0369).position(0.0490, 0.2547)
    .textarea({ en: 'WHAT HAPPENS NEXT  › online sketch design session (we guide you, make everything fit and optimise together) › design and budget › building. Step by step, at your own pace: we walk alongside you. See you online, in our workshop, at our office or on site at yours!', nl: 'ZO GAAT HET VERDER  › online schetsontwerpsessie (wij begeleiden je, maken alles passend en we optimaliseren samen) › ontwerp en begroting › bouwen. Stap voor stap, in jouw tempo: wij lopen met je mee. Tot online, bij ons in de werkplaats, op ons kantoor of bij jou op locatie!' }, { size: 12, lineHeight: 1.2, color: '#1f1f1f' })
    .width(0.6564).height(0.1029).position(0.0490, 0.2169)
    .textarea('info@urbuild.org  ·  +31 (0)6 83 70 26 41  ·  www.urbuild.org', { size: 12, bold: true, color: '#004e89' })
    .width(0.3778).height(0.0545).position(0.0490, 0.0832);

//// COST ESTIMATION DOCUMENT ////
// One page: the budget as the booklet has it on 'does the budget fit?', with the title block

costDoc = doc
    .create('costestimation')
    .pipeline('offer');
budgetOn(costDoc
    .page('costs')
    .titleblock({ ...TITLEBLOCK, description: 'Cost estimation' })
    .text('Cost estimation', { size: '1.2cm' })
    .position(0, 1)
    .text(`URHOUSE ${$WIDTH}x${$DEPTH} - ${SCENARIO} - ${floorAreaNet} m2`, { size: '0.5cm' })
    .position(0, 0.92),
    { left: 0, top: 0.86, width: 0.74, noteBottom: 0 });

//// SPEC DOCUMENT ////
// The house on two pages: its plan and elevations with an isometry, and what it is built of. The
// parts are those of the offer (houseParts()), so of the published components, for the whole house

/** What the house is built of, a line per product in each part of it, without the screws and the tape */
function partsOfHouse(products)
{
    // how much: the length of beams, the area of what covers, else pieces
    const amountOf = (p) => (p.form === 'beam' && p.m > 0) ? [p.m, 'm'] : (p.m2 > 0) ? [p.m2, 'm2'] : (p.pcs > 0) ? [p.pcs, 'pcs'] : [p.m, 'm'];
    const words = (name) => name.replace(/([A-Z])/g, ' $1').toLowerCase(); // upperFloor: upper floor
    return products
        .filter(p => !/^(screw|tape)-/.test(p.product))
        .map((p, i, all) =>
        {
            const [amount, unit] = amountOf(p);
            return {
                group: (p.group !== all[i - 1]?.group) ? words(p.group) : '', // once, on its first line
                part: (p.for !== p.group && p.for !== words(p.group)) ? p.for : '',
                product: p.description,
                amount: (unit === 'pcs') ? Math.ceil(p.pcs - 0.1) : Math.round(amount),
                unit,
            };
        });
}

$pipeline('spec', function(scope)
{
    const solids = all().onlyVisible().solids();
    calc.table('house parts', partsOfHouse(houseParts(scope).by('group').products().toDataRows()));
    return {
        views: make.foldoutView(solids, { cutHeight: planCutHeight() }),
        iso: solids.iso([-1, -1, 1], { dims: false }),
    };
});

specDoc = doc
    .create('spec')
    .pipeline('spec')
    .page('house')
    .size('A4')
    .orientation('landscape')
    .padding('1cm')
    .titleblock({ ...TITLEBLOCK, description: 'A timber frame house from a kit of standard components: a first sketch in 3D.' })
    .view('views')
    .shapes('views')
    .pivot('topleft')
    .position(0, 1)
    .width(0.72)
    .height(1)
    .view('iso')
    .shapes('iso')
    .pivot('topright')
    .position(1, 1)
    .width(0.26)
    .height(0.55)
    .page('parts')
    .size('A4')
    .orientation('landscape')
    .padding('1cm')
    .titleblock({ ...TITLEBLOCK, description: 'Parts of the whole house' })
    .table('house parts', { title: 'Parts', caption: 'net amounts, without screws, tape and the facade cladding' })
    .pivot('topleft')
    .position(0, 1)
    .width(0.72)
    .height(1);

// topo_floorplan
// A house from the centre lines of its walls: topology({ rooms: true }) splits the lines where they
// meet and makes a face of every region they enclose. From there on every wall knows what is on
// either side, so its thickness, the size of the rooms, the doors and the windows all follow.

units('mm');

$PARAMS.define('WIDTH', 'number', { label: 'Width', units: 'mm', default: 10000, min: 8000, max: 15000, step: 100 });
$PARAMS.define('DEPTH', 'number', { label: 'Depth', units: 'mm', default: 8400, min: 7500, max: 12000, step: 100 });
$PARAMS.define('HALL', 'number', { label: 'Hall width', units: 'mm', default: 1500, min: 1200, max: 2500, step: 50 });
$PARAMS.define('WALL_OUT', 'number', { label: 'Outside walls', units: 'mm', default: 300, min: 150, max: 500, step: 10 });
$PARAMS.define('WALL_IN', 'number', { label: 'Inside walls', units: 'mm', default: 100, min: 70, max: 200, step: 10 });
$PARAMS.define('DAYLIGHT', 'number', { label: 'Glass, share of the floor', units: '%', default: 15, min: 5, max: 30, step: 1 });

HEIGHT = 2600;
DOOR = 930; DOOR_HEIGHT = 2115;     // openings
SILL = 900; HEAD = 2300;
PIER = 200;                         // wall that stays beside an opening

//// 1. THE LINES, and a name written in every room

W = $WIDTH; D = $DEPTH; LOW = (D - $HALL) / 2; HIGH = (D + $HALL) / 2;
NOTCH = 1200;                       // the back of the house steps in here
[BATH, A, B, C] = [LOW * 0.45, W * 0.55, W * 0.36, W * 0.7].map(x => Math.round(x / 50) * 50);

walls = collection(
    polyline([0, 0, 0], [W, 0, 0], [W, D - NOTCH, 0], [C, D - NOTCH, 0], [C, D, 0], [0, D, 0]).close(),
    line([0, LOW, 0], [W, LOW, 0]),             // the hall, from side to side
    line([0, HIGH, 0], [W, HIGH, 0]),
    line([A, 0, 0], [A, LOW, 0]),               // these end halfway other walls
    line([A, BATH, 0], [W, BATH, 0]),
    line([B, HIGH, 0], [B, D, 0]),
    line([C, HIGH, 0], [C, D - NOTCH, 0]),
).hide();

NAMES = {
    hall: [W / 2, D / 2], living: [A / 2, LOW / 2], bedroom1: [(A + W) / 2, (BATH + LOW) / 2], bathroom: [(A + W) / 2, BATH / 2],
    kitchen: [B / 2, (HIGH + D) / 2], bedroom2: [(B + C) / 2, (HIGH + D) / 2], study: [(C + W) / 2, (HIGH + D - NOTCH) / 2],
};
NO_DOOR = [['living', 'bathroom']];     // never a door between these

//// 2. THE TOPOLOGY: rooms, and what is on either side of a wall

t = walls.topology({ rooms: true });
t.check().forEach(issue => print(issue.message));
away = ([x, y], face) => Math.hypot(face.center[0] - x, face.center[1] - y);
Object.entries(NAMES).forEach(([name, at]) => t.faces().reduce((a, b) => away(at, b) < away(at, a) ? b : a).tag(name));
nameOf = (face) => face.tags()[0] ?? face.id;
inside = t.edges(e => e.faces().length === 2).tag('inside');
outside = t.edges(e => e.boundary).tag('outside');
thickness = (wall) => wall.boundary ? $WALL_OUT : $WALL_IN;

// a ring of points moved to its left, every side by its own distance: where the two moved lines meet
moved = (points, by) => points.flatMap((p, i) => {
    const n = points.length, last = (i + n - 1) % n;
    const way = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    const u = way(points[last], p), v = way(p, points[(i + 1) % n]);
    const turn = u[0] * v[1] - u[1] * v[0];
    if (Math.abs(turn) > 1e-6) {
        return [[0, 1].map(k => p[k] + (by[last] * v[k] - by[i] * u[k]) / turn)];
    }
    const at = (d) => [p[0] - u[1] * d, p[1] + u[0] * d];       // straight on: only a step in thickness shows
    return by[last] === by[i] ? [] : [at(by[last]), at(by[i])];
});
area = (points) => points.reduce((sum, [x, y], i) => { const [p, q] = points[(i + 1) % points.length]; return sum + (x * q - p * y) / 2; }, 0);

rooms = t.faces().map(face => {
    const net = moved(face.vertices().map(v => v.point), face.edges().map(wall => thickness(wall) / 2));
    return { face, name: nameOf(face), net, area: area(net) / 1e6 };
});
roomOf = (face) => rooms.find(r => r.face === face);

// the outside of the house: the open edges of all rooms together, in order
round = t.boundary()[0];
corners = round.map((wall, i) => round[(i + round.length - 1) % round.length].vertices().find(v => wall.vertices().includes(v)).point);
outline = moved(corners, round.map(() => -$WALL_OUT / 2));

//// 3. DOORS: the fewest that lead to every room. The way from the hall to a room goes through walls
//// a door fits in, and every wall on it gets one

hall = t.faces('hall')[0];
free = (wall) => wall.length - $WALL_OUT / 2 - $WALL_IN / 2 - 2 * PIER;     // what an opening can take
doorway = (wall) => {
    const names = wall.faces().map(nameOf);
    return free(wall) >= DOOR && !NO_DOOR.some(pair => pair.every(name => names.includes(name))) ? 1 : Infinity;
};
front = hall.edges().filter(wall => wall.boundary).reduce((a, b) => b.middle[0] < a.middle[0] ? b : a);
// at the end of the wall that is closest to the front door
closest = (wall) => {
    const toFront = (v) => Math.hypot(v.x - front.middle[0], v.y - front.middle[1]);
    const [near, far] = [wall.start, wall.end].sort((a, b) => toFront(a) - toFront(b));
    const run = $WALL_OUT / 2 + PIER + DOOR / 2;
    return [near.x + (far.x - near.x) * run / wall.length, near.y + (far.y - near.y) * run / wall.length];
};
graph = t.graph('faces');
ways = rooms.map(({ face }) => graph.path(hall, face, doorway));
rooms.forEach(({ name }, i) => { if (!ways[i]) { print(`No way to ${name}`); } });
doors = [...new Set(ways.flatMap(way => way ? [...way.edges] : []))].map(wall => {
    // it turns into the room that is further from the hall
    const [into] = [...wall.faces()].sort((a, b) => ways[rooms.indexOf(roomOf(b))].edges.length - ways[rooms.indexOf(roomOf(a))].edges.length);
    return { wall, into, at: closest(wall), width: DOOR, thick: $WALL_IN };
});
doors.push({ wall: front, into: hall, at: front.middle, width: DOOR, thick: $WALL_OUT });

//// 4. WINDOWS: glass for a share of the floor, in the longest outside wall first

windows = rooms.filter(room => room.face !== hall).flatMap(room => {
    const own = room.face.edges().filter(wall => wall.boundary).sort((a, b) => b.length - a.length);
    return own.reduce(({ need, all }, wall) => {
        const width = Math.min(Math.ceil(need / 50) * 50, Math.floor(free(wall) / 50) * 50);
        return width < 300 ? { need, all } : { need: need - width, all: [...all, { wall, room, at: wall.middle, width, thick: $WALL_OUT }] };
    }, { need: room.area * 1e6 * $DAYLIGHT / 100 / (HEAD - SILL), all: [] }).all;
});

//// 5. THE MODEL

ring = (points) => polyline(points.map(([x, y]) => [x, y, 0])).close();
angleOf = (wall) => Math.atan2(wall.direction[1], wall.direction[0]) * 180 / Math.PI;
// a block in a wall: so wide along it, so thick, from one height to another
block = ({ wall, at, width }, thick, from, to) => box(width, thick, to - from).rotateZ(angleOf(wall)).move(at[0], at[1], (from + to) / 2);

shell = ring(outline).extrude(HEIGHT).color('#e8e4da').name('walls');
rooms.forEach(({ net }) => shell.subtract(ring(net).extrude(HEIGHT + 200).moveZ(-100).tmp()));
windows.forEach(window => shell.subtract(block(window, window.thick + 100, SILL, HEAD).tmp()));
doors.forEach(door => shell.subtract(block(door, door.thick + 100, -100, DOOR_HEIGHT).tmp()));

slab = ring(outline).extrude(200).moveZ(-200).color('grey').name('slab');
windows.forEach((window, i) => block(window, 30, SILL, HEAD).color('lightblue').opacity(0.5).name('window' + (i + 1)));
doors.forEach((door, i) => block(door, 40, 0, DOOR_HEIGHT).color('#b98a5a').name('door' + (i + 1)));

//// 6. THE LIST

m2 = (x) => x.toFixed(1);
metres = (set) => (set.reduce((sum, e) => sum + e.length, 0) / 1000).toFixed(1);
list = [...rooms].sort((a, b) => b.area - a.area).map(({ face, name, area }) => {
    const glass = windows.filter(w => w.room.face === face).reduce((sum, w) => sum + w.width, 0) * (HEAD - SILL) / 1e6;
    return {
        room: name, 'm²': m2(area), 'glass m²': glass ? m2(glass) : '-',
        doors: doors.filter(d => d.wall !== front && d.wall.faces().includes(face)).map(d => nameOf(d.wall.faces().find(f => f !== face))).join(', '),
    };
});
list.forEach(row => print(`${row.room}: ${row['m²']} m2, glass ${row['glass m²']} m2, doors to ${row.doors}`));
print(`${rooms.length} rooms, ${m2(rooms.reduce((sum, r) => sum + r.area, 0))} m2 of ${m2(area(outline) / 1e6)} m2`);
print(`Walls inside: ${metres(inside)} m, outside: ${metres(outside)} m`);
print(`${doors.length} doors, ${windows.length} windows`);

//// 7. THE PLAN

$pipeline('plan', function()
{
    const stroke = (a, b, kind) => line([a[0], a[1], 0], [b[0], b[1], 0]).addClass(kind);
    // a point beside the middle of an opening: so far along the wall, so far across
    const beside = ({ wall, at }, along, across) => [at[0] + wall.direction[0] * along - wall.direction[1] * across, at[1] + wall.direction[1] * along + wall.direction[0] * across];

    const leaves = doors.flatMap((door) =>
    {
        const { into, width, thick } = door;
        const middle = beside(door, 0, 1), centre = into.center;
        const side = Math.sign((middle[0] - door.at[0]) * (centre[0] - door.at[0]) + (middle[1] - door.at[1]) * (centre[1] - door.at[1]));
        const face = side * thick / 2, w = width * Math.SQRT1_2;
        const hinge = beside(door, -width / 2, face), open = beside(door, -width / 2, face + side * width);
        const swing = beside(door, -width / 2 + w, face + side * w), shut = beside(door, width / 2, face);
        return [stroke(hinge, open, 'leaf'), arc([...open, 0], [...swing, 0], [...shut, 0]).addClass('swing')];
    });
    const panes = windows.map(window => stroke(beside(window, -window.width / 2, 0), beside(window, window.width / 2, 0), 'leaf'));
    const reach = [0, 1].map(k => [Math.min(...outline.map(p => p[k])), Math.max(...outline.map(p => p[k]))]);
    // the walls cut above the sills. A section comes with its middle on the origin
    const cut = shell.section([0, 0, SILL + 300], [0, 0, 1]);
    cut.move((reach[0][0] + reach[0][1]) / 2, (reach[1][0] + reach[1][1]) / 2, 0);
    const plan = collection(cut, leaves, panes);

    // on all four sides: the openings, the rooms behind the wall, and the whole
    const chains = [[0, -1], [0, 1], [-1, 0], [1, 0]].flatMap(([nx, ny]) =>
    {
        const k = nx === 0 ? 0 : 1, far = nx + ny > 0 ? 1 : 0;      // along x or y, on the low or the high side
        const faces = (wall) => { const c = wall.faces()[0].center, m = wall.middle; return Math.abs(wall.direction[k]) > 0.9 && (m[0] - c[0]) * nx + (m[1] - c[1]) * ny > 0; };
        const holes = [...windows, ...doors.filter(d => d.wall === front)].filter(o => faces(o.wall)).flatMap(o => [o.at[k] - o.width / 2, o.at[k] + o.width / 2]);
        const behind = rooms.filter(r => r.face.edges().some(wall => wall.boundary && faces(wall)))
            .flatMap(r => [Math.min(...r.net.map(p => p[k])), Math.max(...r.net.map(p => p[k]))]);
        return [holes, behind, []].flatMap((stops, row) =>
        {
            if (row === 0 && stops.length === 0) { return []; }
            const all = [...reach[k], ...stops].sort((a, b) => a - b).filter((x, i, list) => i === 0 || x - list[i - 1] > 1);
            const level = reach[1 - k][far] + (nx + ny) * (450 + row * 450);
            const at = (x) => k === 0 ? [x, level, 0] : [level, x, 0];
            return all.slice(1).map((x, i) => annotator.dimensionLine(at(all[i]), at(x), { ortho: k === 0 ? 'x' : 'y', offset: 0, roundDecimals: 0 }));
        });
    });
    const names = rooms.map(({ name, area, face }) => annotator.label([face.center[0], face.center[1], 0], `${name} ${m2(area)} m²`, { labelOnly: true, stroke: false }));
    plan.addAnnotations([...chains, ...names]);
    return { plan };
});

styler.set('cut', { fill: '#b5afa3', weight: 0.35 });
styler.set('leaf', { weight: 0.35 });
styler.set('swing', { weight: 0.13 });

docs.create('plan').pipeline('plan').page('plan').size('A3').orientation('landscape').padding('1cm')
    .titleblock({ title: 'Floor plan', description: 'Sizes between the walls, in mm', designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC' })
    .view('plan', { scale: ['1:50', '1:75', '1:100'] }).shapes('plan').pivot('topleft').position(0, 1).width(0.72).height(1)
    .table(list, { title: 'Rooms' }).pivot('topright').position(1, 1).width(0.26).height(0.35)
    .table(windows.map((w, i) => ({ window: i + 1, room: w.room.name, width: w.width, height: HEAD - SILL })), { title: 'Windows' })
    .pivot('topright').position(1, 0.64).width(0.26).height(0.3);

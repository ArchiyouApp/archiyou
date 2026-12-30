// topo_frame
// A timber wall frame drawn as centre lines, with a door, a window and a diagonal brace. How the
// lines hang together says the rest: which member runs on and which ends against it (so how long to
// cut each), the bays between them, the outer contour for the sheathing, the notches for the brace,
// and how the roof comes down to the ground around the openings.

units('mm');

$PARAMS.define('WIDTH', 'number', { label: 'Width', units: 'mm', default: 6600, min: 5400, max: 9000, step: 100 });
$PARAMS.define('HEIGHT', 'number', { label: 'Height', units: 'mm', default: 2700, min: 2400, max: 3200, step: 50 });
$PARAMS.define('GRID', 'options', { label: 'Studs every', default: 600, options: [400, 600] });
$PARAMS.define('BRACE', 'boolean', { label: 'Diagonal brace', default: true });
$PARAMS.define('SHEATHING', 'boolean', { label: 'Sheathing', default: true });

THICK = 38; DEEP = 140;             // of all timber: thick in the wall, deep across it
BRACE_WIDE = 100; BRACE_THICK = 22; // let into the outside of the studs
SHEET = 12; HEAD = 2100;
WIDTH = $WIDTH; HEIGHT = $HEIGHT; GRID = $GRID;
OPENINGS = [
    { name: 'door', left: 600, right: 1500, sill: 0, head: HEAD },
    { name: 'window', left: WIDTH - 2100, right: WIDTH - 900, sill: 900, head: HEAD },
];

range = (n) => Array.from({ length: n }, (_, i) => i);
one = (x) => Math.round(x * 10) / 10;

//// 1. LINES: the middle of every member, x along the wall and z up

H = THICK / 2; TOP = HEIGHT - H;
kings = OPENINGS.flatMap(o => [o.left - H, o.right + H]);
grid = [H, ...range(Math.ceil(WIDTH / GRID) - 1).map(i => (i + 1) * GRID), WIDTH - H]
    .filter((x, i, all) => (i === all.length - 1 || all[all.length - 1] - x >= 2 * THICK) && kings.every(k => Math.abs(k - x) >= 2 * THICK));
over = (x) => OPENINGS.find(o => x > o.left && x < o.right);
up = (name, x, from, to) => ({ name, line: [[x, 0, from], [x, 0, to]] });
flat = (name, from, to, z) => ({ name, line: [[from, 0, z], [to, 0, z]] });
[door, window] = OPENINGS;
drawn = [
    flat('plate', H, door.left - H, H), flat('plate', door.right + H, WIDTH - H, H),    // no plate in the door
    flat('top plate', H, WIDTH - H, TOP),
    ...grid.filter(x => !over(x)).map(x => up('stud', x, H, TOP)),
    ...kings.map(x => up('king stud', x, H, TOP)),
    ...OPENINGS.flatMap(o => [
        flat('header', o.left - H, o.right + H, o.head + H),
        ...grid.filter(x => over(x) === o).map(x => up('cripple', x, o.head + H, TOP)),
        ...(o.sill ? [flat('sill', o.left - H, o.right + H, o.sill - H), ...grid.filter(x => over(x) === o).map(x => up('cripple', x, H, o.sill - H))] : []),
    ]),
];
// the brace: in the widest part without an opening, at 45 degrees or steeper when there is no room
free = { from: door.right + THICK + 150, to: window.left - THICK - 150 };
run = Math.min(free.to - free.from, TOP - H);
brace = { from: [free.from, 0, H], to: [free.from + run, 0, TOP] };

members = drawn.map(({ name, line: [a, b] }, i) => line(a, b).name(`${name} ${i + 1}`).tmp());
diagonal = line(brace.from, brace.to).name('brace').tmp();

//// 2. TOPOLOGY: of the frame, with a face for every bay, and of the frame with its brace

t = collection(members).topology({ rooms: true });
whole = $BRACE ? collection(members, diagonal).topology({ splitAtJunctions: true, splitAtCrossings: true }) : t;
print(`${members.length} members: ${t.vertices().length} joints, ${t.faces().length} bays`);

// what meets in a joint. A member with two pieces there runs on, with one it ends there
jointsOf = (topology) => topology.vertices().map(v => {
    const pieces = v.edges().map(e => e.source), all = [...new Set(pieces)];
    const through = all.filter(s => pieces.filter(p => p === s).length === 2), ends = all.filter(s => !through.includes(s));
    const kind = all.length < 2 ? null : all.length > 2 ? (through.length ? 'K' : 'Y') : ['L', 'T', 'X'][through.length];
    return { v, through, ends, kind };
}).filter(joint => joint.kind);
joints = jointsOf(whole);
kinds = joints.reduce((all, j) => ({ ...all, [j.kind]: (all[j.kind] ?? 0) + 1 }), {});
print(`Joints: ${Object.entries(kinds).sort().map(([kind, n]) => `${n} ${kind}`).join(', ')}`);

//// 3. MEMBERS: an end stops at the side of what runs on there. In a corner the plate runs on

isPlate = (member) => member.name().includes('plate');
frameJoints = jointsOf(t);
timber = members.map((member, i) => {
    const [a, b] = drawn[i].line, k = a[0] === b[0] ? 2 : 0;    // along z or x
    const past = (end) => {
        const joint = frameJoints.find(j => j.ends.includes(member) && Math.hypot(j.v.x - end[0], j.v.z - end[2]) < 1);
        return joint.through.length || !isPlate(member) ? -H : H;
    };
    const from = a[k] - past(a), to = b[k] + past(b), at = a[2 - k];
    const [low, high] = k ? [[at - H, from], [at + H, to]] : [[from, at - H], [to, at + H]];
    return { member, kind: drawn[i].name, length: to - from, low, high };
});

// the brace, cut off level with the bottom and the top of the frame, and the notches for it
board = null; notched = [];
if ($BRACE) {
    const [a, b] = [brace.from, brace.to], l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const u = [(b[0] - a[0]) / l, (b[2] - a[2]) / l], w = BRACE_WIDE / 2;
    const at = (x, side, z) => x + ((z - H) * u[0] + side * w) / u[1];      // where a side of the board is, at a height
    const corners = [[at(a[0], -1, 0), 0], [at(a[0], 1, 0), 0], [at(a[0], 1, HEIGHT), HEIGHT], [at(a[0], -1, HEIGHT), HEIGHT]];
    board = { corners, slope: Math.atan2(u[1], u[0]) * 180 / Math.PI, length: Math.hypot(corners[2][0] - corners[1][0], HEIGHT) + BRACE_WIDE * u[0] / u[1], cut: BRACE_WIDE * u[0] / u[1] };
    // what it crosses or ends on, from the joints it is in
    notched = [...new Set(joints.filter(j => [...j.through, ...j.ends].includes(diagonal)).flatMap(j => [...j.through, ...j.ends]))].filter(m => m !== diagonal);
}

COLORS = { plate: '#8a6a4a', 'top plate': '#8a6a4a', stud: '#d9b382', 'king stud': '#c8915a', header: '#b8402f', sill: '#c8915a', cripple: '#ead2ac' };
boardSolid = () => polyline(board.corners.map(([x, z]) => [x, -DEEP / 2, z])).close().tmp().toPolygon().tmp().extrude(BRACE_THICK, [0, 1, 0]);
layer('frame');
timber.forEach(({ member, kind, low, high }) => {
    const solid = boxBetween([low[0], -DEEP / 2, low[1]], [high[0], DEEP / 2, high[1]]);
    (notched.includes(member) ? solid.subtract(boardSolid().tmp()) : solid).color(COLORS[kind]).name(member.name());
});
if (board) { boardSolid().addToScene().color('#3d6b99').name('brace'); }

//// 4. BAYS: the regions between the members, less half a member all around: what the insulation is cut to

bays = t.faces().map((face) => {
    const xs = face.vertices().map(v => v.x), zs = face.vertices().map(v => v.z);
    const glass = window.left < face.center[0] && face.center[0] < window.right && window.sill < face.center[2] && face.center[2] < window.head;
    if (glass) { face.tag('window'); }
    return { face, glass, width: Math.max(...xs) - Math.min(...xs) - THICK, height: Math.max(...zs) - Math.min(...zs) - THICK };
});
filled = bays.filter(bay => !bay.glass);
insulation = Object.values(filled.reduce((all, { width, height }) => {
    const key = `${one(width)} x ${one(height)}`;
    return { ...all, [key]: { width: one(width), height: one(height), qty: (all[key]?.qty ?? 0) + 1 } };
}, {})).sort((a, b) => b.height - a.height || b.width - a.width);
print(`Insulation: ${insulation.map(i => `${i.qty} x ${i.width} x ${i.height}`).join(', ')}`);

//// 5. CONTOUR: around the frame, and around the door, where the plate stops. The sheathing runs to it

ring = t.outline()[0].corners().filter((v, i, all) => {
    const p = all[(i + all.length - 1) % all.length], q = all[(i + 1) % all.length];
    return Math.abs((v.x - p.x) * (q.z - v.z) - (v.z - p.z) * (q.x - v.x)) > 1;     // only where it turns
}).map(v => [v.x, v.z]);
turn = Math.sign(ring.reduce((sum, [x, z], i) => { const [p, q] = ring[(i + 1) % ring.length]; return sum + x * q - z * p; }, 0));
// half a member out, to the outside of the timber
contour = ring.map(([x, z], i) => {
    const out = ([ax, az], [bx, bz]) => [Math.sign(bz - az) * turn * H, -Math.sign(bx - ax) * turn * H];
    const before = out(ring[(i + ring.length - 1) % ring.length], [x, z]), after = out([x, z], ring[(i + 1) % ring.length]);
    return [x + before[0] + after[0], z + before[1] + after[1]];
});
sheathed = Math.abs(contour.reduce((sum, [x, z], i) => { const [p, q] = contour[(i + 1) % contour.length]; return sum + (x * q - z * p) / 2; }, 0))
    - (window.right - window.left) * (window.head - window.sill);
print(`Contour: ${contour.length} corners, ${(sheathed / 1e6).toFixed(2)} m² of sheathing`);
if ($SHEATHING) {
    layer('sheathing');
    const hole = boxBetween([window.left, -DEEP / 2 - 2 * SHEET, window.sill], [window.right, -DEEP / 2 + SHEET, window.head]).tmp();
    polyline(contour.map(([x, z]) => [x, -DEEP / 2 - SHEET, z])).close().tmp().toPolygon().tmp().extrude(SHEET, [0, 1, 0])
        .subtract(hole).addToScene().color('#d9cbb0').opacity(0.4).name('sheathing');
}

//// 6. STIFF? With a hinge in every joint, and members that run on straight, can it still move?

leans = whole.motions(whole.vertices(v => v.z < THICK));
print(leans.length ? `The timber alone leans over: ${leans.length} way(s) to move, and only the sheathing keeps it upright` : 'The brace keeps the wall upright, also without sheathing');

//// 7. THE WAY DOWN: from a rafter on every point of the grid to the bottom plate. A plate lying flat
//// carries little, so along one a load looks three times as far for another way

down = t.graph().distances(t.vertices(v => v.z < THICK), e => e.length * (isPlate(e.source) ? 3 : 1));
rafters = grid.map(x => t.vertices(v => Math.abs(v.x - x) < 1 && Math.abs(v.z - TOP) < 1)[0]);
ways = rafters.map(v => down.path(v));
carries = new Map(members.map(m => [m, ways.filter(way => way.edges.some(e => e.source === m)).length]));
timber.filter(({ kind }) => kind === 'king stud' || kind === 'header').forEach(({ member }) => print(`${member.name()} carries ${carries.get(member)} of ${rafters.length} rafters`));

//// 8. THE LIST: members of one kind, length and notch together

list = Object.values(timber.reduce((all, { member, kind, length }) => {
    const notch = notched.includes(member) ? 'yes' : '', key = `${kind} ${one(length)} ${notch}`;
    return { ...all, [key]: { part: kind, length: one(length), notch, qty: (all[key]?.qty ?? 0) + 1 } };
}, {})).sort((a, b) => a.part.localeCompare(b.part) || b.length - a.length);
if (board) { list.push({ part: `brace ${BRACE_THICK}x${BRACE_WIDE}`, length: one(board.length), notch: '', qty: 1 }); }
list.forEach(r => print(`${r.qty} x ${r.part}: ${r.length}${r.notch && ', notched'}`));
calc.table('cutlist', list);

//// 9. THE DRAWING: the frame from the outside, its contour, its sizes and the ways down

$pipeline('frame', function()
{
    const draw = (points, kind) => polyline(points.map(([x, z]) => [x, z, 0])).close().addClass(kind);
    const stroke = (a, b, kind) => line([a[0], a[1], 0], [b[0], b[1], 0]).addClass(kind);
    const parts = timber.map(({ kind, low, high }) => draw([low, [high[0], low[1]], high, [low[0], high[1]]], kind === 'header' ? 'header' : 'timber'));
    const edges = [...new Set(ways.flatMap(way => [...way.edges]))].map(e => stroke([e.start.x, e.start.z], [e.end.x, e.end.z], 'way'));
    const elevation = collection(parts, board ? draw(board.corners, 'brace') : [], draw(contour, 'contour'), edges);

    // the sizes: below the studs on their middles and the openings, beside the wall its heights
    const chain = (stops, at, ortho, offset) => stops.slice(1).map((s, i) => annotator.dimensionLine(at(stops[i]), at(s), { ortho, offset, roundDecimals: 0 }));
    const sorted = (list) => [...new Set(list.map(one))].sort((a, b) => a - b).filter((x, i, all) => i === 0 || x - all[i - 1] > 1);
    const notes = [
        ...chain(sorted([0, WIDTH, ...timber.filter(m => m.kind.includes('stud')).map(m => (m.low[0] + m.high[0]) / 2)]), x => [x, -200, 0], 'x', 0),
        ...chain(sorted([0, WIDTH, ...OPENINGS.flatMap(o => [o.left, o.right])]), x => [x, -450, 0], 'x', 0),
        ...chain([0, WIDTH], x => [x, -700, 0], 'x', 0),
        ...chain(sorted([0, window.sill, HEAD, HEIGHT]), z => [WIDTH + 250, z, 0], 'y', 0),
        ...chain([0, HEIGHT], z => [WIDTH + 500, z, 0], 'y', 0),
        ...OPENINGS.map(o => annotator.label([(o.left + o.right) / 2, (o.sill + o.head) / 2, 0], o.name, { labelOnly: true, stroke: false })),
    ];
    // where the brace is, on the bottom and the top of the frame, each from the nearest side of the board
    if (board)
    {
        const [low, lowEnd, highEnd, high] = board.corners.map(([x]) => x);
        notes.push(...[[low, lowEnd, -950], [high, highEnd, HEIGHT + 250]].flatMap(([from, to, z]) => [...chain([0, from], x => [x, z, 0], 'x', 0), ...chain([to, WIDTH], x => [x, z, 0], 'x', 0)]));
    }
    elevation.addAnnotations(notes);
    if (!board) { return { elevation }; }

    // an end of the brace, flat on the bench: its angle, and the two square sizes to set it out with
    const L = 300, cut = board.cut;
    const end = collection(draw([[0, 0], [L, 0], [L, BRACE_WIDE], [cut, BRACE_WIDE]], 'brace'));
    end.addAnnotations([
        annotator.dimensionLine([0, BRACE_WIDE, 0], [cut, BRACE_WIDE, 0], { ortho: 'x', offsetVec: [0, 1, 0], offset: 25, roundDecimals: 1 }),
        annotator.dimensionLine([0, 0, 0], [0, BRACE_WIDE, 0], { ortho: 'y', offsetVec: [-1, 0, 0], offset: 25, roundDecimals: 1 }),
        annotator.label([cut / 2 + 55, 22, 0], `${one(board.slope)}°`, { labelOnly: true, stroke: false }),
    ]);
    return { elevation, end };
});

styler.set('timber', { fill: '#ead9bf', weight: 0.25 });
styler.set('header', { fill: '#dcae96', weight: 0.25 });
if (board) { styler.set('brace', { fill: '#b9cbdc', weight: 0.25 }); }
styler.set('contour', { weight: 0.7 });
styler.set('way', { color: '#b8402f', fill: '#b8402f', weight: 0.5 }); // lines are painted under what is filled: with a fill they are on top

sheet = docs.create('frame').pipeline('frame').page('frame').size('A3').orientation('landscape').padding('1cm')
    .titleblock({ title: 'Wall frame', description: `Timber ${THICK}x${DEEP}, seen from the outside, in mm. Red: the way of the roof load`, designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC' })
    .view('elevation', { scale: ['1:25', '1:30', '1:40', '1:50'] }).shapes('elevation').pivot('topleft').position(0, 1).width(0.74).height(0.62)
    .table(list, { title: 'Timber' }).pivot('topright').position(1, 1).width(0.24).height(0.42)
    .table(insulation, { title: 'Insulation' }).pivot('topright').position(1, 0.56).width(0.24).height(0.31);
if (board) { sheet.view('end', { scale: ['1:2', '1:5'] }).shapes('end').caption('Both ends of the brace').pivot('topleft').position(0, 0.35).width(0.5).height(0.32); }

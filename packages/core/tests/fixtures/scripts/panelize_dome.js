// panelize_dome
// A dome that is not made of triangles: pentagons and hexagons around a sphere, cut flat at the
// ground and stretched if you like. make.panelize() puts a frame of beams in every face, whatever the
// number of corners, and boards on them, and says how each piece is cut.

units('mm');

$PARAMS.define('RADIUS', 'number', { label: 'Radius', units: 'mm', default: 3000, min: 2000, max: 6000, step: 100 });
$PARAMS.define('FREQUENCY', 'options', { label: 'Frequency', default: 2, options: [2, 4] });
$PARAMS.define('FACES', 'options', { label: 'Faces', default: 'hexagons', options: ['hexagons', 'triangles'] });
$PARAMS.define('STRETCH', 'number', { label: 'Length to width', default: 1, min: 1, max: 1.8, step: 0.1 });
$PARAMS.define('BEAM_WIDTH', 'number', { label: 'Timber thickness', units: 'mm', default: 38, min: 28, max: 60, step: 1 });
$PARAMS.define('STOCK', 'number', { label: 'Timber height', units: 'mm', default: 120, min: 80, max: 200, step: 1 });
$PARAMS.define('CORNER', 'options', { label: 'Corners', default: 'mitre', options: ['mitre', 'butt'] });
$PARAMS.define('BOARDS', 'options', { label: 'Boards', default: 'outside', options: ['none', 'outside', 'both'] });
$PARAMS.define('EDGES', 'options', { label: 'Edges of boards', default: 'bevel', options: ['bevel', 'square'] });

GAP = 2;        // between two panels
OUTSIDE = 12, INSIDE = 9, GLASS = 10;       // thickness of the boards and the skylight
SHEET = [2500, 1250];                       // what boards come out of: larger ones are divided, with a stud behind the seam

//// 1. THE MESH: any flat faces will do. These are made here, they could be of a file as well

dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
toFaces = (rings) => collection(rings.map(ring => polyline(ring).close().tmp().toFace()));

// an icosahedron on its point, every face divided and the points pushed out to a sphere
ring = (z, turn) => [0, 1, 2, 3, 4].map(i => [Math.cos((i * 72 + turn) * Math.PI / 180) * 2 / Math.sqrt(5), Math.sin((i * 72 + turn) * Math.PI / 180) * 2 / Math.sqrt(5), z / Math.sqrt(5)]);
upper = ring(1, 18);
lower = ring(-1, 54);
icosahedron = [0, 1, 2, 3, 4].flatMap(i =>
{
    const next = (i + 1) % 5;
    return [
        [[0, 0, 1], upper[i], upper[next]], [upper[i], lower[i], upper[next]],
        [upper[next], lower[i], lower[next]], [[0, 0, -1], lower[next], lower[i]],
    ];
});
divide = ([a, b, c], n) =>
{
    const at = (i, j) =>
    {
        const p = [0, 1, 2].map(k => a[k] + (b[k] - a[k]) * i / n + (c[k] - a[k]) * j / n);
        return p.map(x => x * $RADIUS / Math.hypot(...p));
    };
    const steps = Array.from({ length: n }, (_, i) => i);
    return steps.flatMap(i => steps.filter(j => i + j < n).flatMap(j => [
        [at(i, j), at(i + 1, j), at(i, j + 1)],
        ...(i + j < n - 1 ? [[at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]] : []),
    ]));
};
triangles = icosahedron.flatMap(face => divide(face, $FREQUENCY));

// dual(): the other way around, a face for every point. With its corners where the planes that touch
// the sphere in those points meet, every pentagon and hexagon is flat
hexagons = () =>
{
    const sphere = toFaces(triangles).topology();
    const { points, faces } = sphere.dual(face => face.normal.map(x => x * $RADIUS * $RADIUS / dot(face.normal, face.vertices()[0].point)));
    return faces.map(face => face.map(i => points[i]));
};

// cut flat at the ground, which leaves faces with four and five corners
aboveGround = (ring) => ring.flatMap((p, i) =>
{
    const q = ring[(i + 1) % ring.length], t = p[2] / (p[2] - q[2]);
    return [...(p[2] > -0.01 ? [p] : []), ...(Math.abs(p[2]) > 0.01 && Math.abs(q[2]) > 0.01 && p[2] * q[2] < 0 ? [p.map((x, k) => k === 2 ? 0 : x + (q[k] - x) * t)] : [])];
});
mesh = toFaces(($FACES === 'hexagons' ? hexagons() : triangles).map(aboveGround)
    .filter(ring => ring.length > 2 && ring.some(p => p[2] > 0.01))
    .map(ring => ring.map(([x, y, z]) => [x * $STRETCH, y, z])));

//// 2. THE FACES: the one on top is glass, those in front are left open to walk in

t = mesh.topology();
print(`${t}`);
t.faces().reduce((high, face) => face.center[2] > high.center[2] ? face : high).tag('skylight');
foot = t.vertices(v => v.z < 1).reduce((front, v) => v.y < front.y ? v : front);
entrance = t.faces(face => Math.hypot(...face.center.map((x, k) => x - foot.point[k])) < 0.65 * $RADIUS).tag('entrance');

//// 3. THE PANELS

dome = make.panelize(t, {
    width: $BEAM_WIDTH, stock: $STOCK, gap: GAP, corner: $CORNER, skip: 'entrance',
    boards: face => ({
        outside: face.tags().includes('skylight') ? GLASS : $BOARDS === 'none' ? 0 : OUTSIDE,
        inside: $BOARDS === 'both' && !face.tags().includes('skylight') ? INSIDE : 0, edges: $EDGES,
        sheet: face.tags().includes('skylight') ? undefined : SHEET,
    }),
});

// panels of one sort have one colour
COLORS = ['#c8553d', '#e3a857', '#588157', '#3d6b99', '#7d5ba6', '#8a6a4a', '#5c6b73', '#d98e73'];
sorts = [...new Set(dome.panels.map(panel => panel.type))].sort((a, b) => a.length - b.length || a.localeCompare(b));
dome.panels.forEach(({ type, beams, studs, face, boards }) =>
{
    const color = COLORS[sorts.indexOf(type) % COLORS.length], glass = face.tags().includes('skylight');
    [...beams, ...studs].forEach(beam => beam.shape.color(color));
    boards.forEach(board => glass ? board.shape.color('#a8d5e5').opacity(0.5) : board.shape.color(board.side === 'outside' ? color : '#d9cbb0'));
});

//// 4. WHAT TO CUT

calc.table('cutlist', dome.cutlist);
calc.table('boards', dome.boardlist);
calc.table('panels', sorts.map(type =>
{
    const panels = dome.panels.filter(panel => panel.type === type);
    const first = panels.find(panel => !panel.mirrored);
    return { panel: type, pieces: panels.length, mirrored: panels.filter(panel => panel.mirrored).length, corners: first.face.vertices().length,
        beams: first.beams.map(beam => beam.type).join(' '), area: Number((first.face.area / 1e6).toFixed(2)) };
}));
beams = dome.panels.flatMap(panel => [...panel.beams, ...panel.studs]);       // studs are beams too: behind the seams of boards
studs = dome.panels.flatMap(panel => panel.studs);
metres = (some) => (some.reduce((sum, beam) => sum + beam.length, 0) / 1000).toFixed(1);
print(`${dome.panels.length} panels of ${sorts.length} sorts, ${beams.length - studs.length} beams of ${dome.cutlist.length - new Set(studs.map(stud => stud.type)).size} sorts, ${metres(beams.filter(beam => beam.edge))} m of ${$BEAM_WIDTH} x ${$STOCK}, ${dome.depth.toFixed(1)} deep`);
if (studs.length) { print(`${studs.length} studs of ${new Set(studs.map(stud => stud.type)).size} sorts, ${metres(studs)} m of ${$BEAM_WIDTH} x ${dome.depth.toFixed(1)}`); }
boards = dome.panels.flatMap(panel => panel.boards);
glass = new Set(dome.panels.filter(panel => panel.face.tags().includes('skylight')).flatMap(panel => panel.boards.map(board => board.type)));
print(`${boards.length} boards of ${dome.boardlist.length} sorts, ${(boards.reduce((sum, board) => sum + board.area, 0) / 1e6).toFixed(1)} m2. Out of sheets of ${SHEET.join(' x ')}, but for the glass`);
print(`Entrance: ${Math.round(Math.max(...entrance.flatMap(face => face.vertices().map(v => v.z))))} mm high`);

//// 5. THE SPEC SHEET: every slanted cut with its angle and the two square sizes to set it out with

MOST = 24;      // sorts that are drawn. The table has them all
one = (x) => Math.round(x * 10) / 10;
pieces = ({ pieces, mirrored }) => mirrored ? `${pieces - mirrored} + ${mirrored} mirrored` : `${pieces}`;
drawn = dome.cutlist.slice(0, MOST).map(row => ({ row, beam: beams.find(beam => beam.type === row.beam && !beam.mirrored) }));
drawnBoards = dome.boardlist.slice(0, MOST).map(row => ({ row, board: boards.find(board => board.type === row.board && !board.mirrored) }));
// the one with the most studs: a skylight has none
panelSorts = sorts.map(type => ({ type, panel: dome.panels.filter(panel => panel.type === type && !panel.mirrored).reduce((a, b) => b.studs.length > a.studs.length ? b : a) }));

$pipeline('spec', function()
{
    const END = 130, BREAK = 30;    // what a beam shows of its two ends, and the gap between them
    const VIEW = [-1, -1.4, 0.9];
    const out = { iso_frame: collection(beams.map(beam => beam.shape)).iso(VIEW, { dims: false }) };
    if (boards.length) { out.iso_boards = dome.iso(VIEW, { dims: false }); }
    const draw = (points, kind = 'timber') => polyline(points.map(([x, y]) => [x, y, 0])).close().addClass(kind);
    const note = (at, text) => annotator.label([...at, 0], text, { labelOnly: true, stroke: false });
    // a square size: along x or y only, whatever the slope between the two points
    const size = (a, b, axis, side, offset, value) =>
    {
        const dim = annotator.dimensionLine([...a, 0], [...b, 0], { ortho: axis, offsetVec: axis === 'x' ? [0, side, 0] : [side, 0, 0], offset, roundDecimals: 1 });
        return value === undefined ? dim : dim.setValue(value);
    };
    const sheet = (name, shapes, notes) =>
    {
        const drawing = collection(shapes);
        drawing.addAnnotations(notes.filter(Boolean));
        out[name] = drawing;
    };

    // one face of a beam with its middle taken out: how much shorter it gets at both ends over its height
    const face = (name, length, height, [start, end]) =>
    {
        const from = Math.max(0, -start), cut = Math.max(0, length - 2 * END - BREAK), to = length - cut;
        const left = (from + END), right = left + BREAK, angle = (run) => one(Math.atan2(Math.abs(run), height) * 180 / Math.PI);
        const torn = (x) => [[x, 0], [x + 5, height * 0.35], [x - 5, height * 0.65], [x, height]];
        sheet(name, [draw([[0, 0], ...torn(left), [start, height]]), draw([[to, 0], ...torn(right), [to - end, height]])], [
            Math.abs(start) > 0.05 && size([start, height], [0, 0], 'x', 1, 20, one(Math.abs(start))),
            Math.abs(end) > 0.05 && size([to - end, height], [to, 0], 'x', 1, 20, one(Math.abs(end))),
            size([0, 0], [to, 0], 'x', -1, 20, one(length)), size([0, 0], [start, height], 'y', -1, 20, one(height)),
            note([Math.max(start, 0) + 30, height / 2], `${angle(start)}°`), note([to - Math.max(end, 0) - 30, height / 2], `${angle(end)}°`),
        ]);
    };

    drawn.forEach(({ beam }) =>
    {
        const { type, outer, face: width, side, stock, bevel, ends } = beam;
        face(`beam${type}_outer`, outer, width, ends.map(end => end.across));
        face(`beam${type}_side`, outer, side, ends.map(end => end.down));
        // the timber it is ripped from, standing: both narrow sides cut at the bevel
        const drop = stock - side, lean = bevel < 0;
        const ripped = lean ? [[0, 0], [0, side], [$BEAM_WIDTH, stock], [$BEAM_WIDTH, drop]] : [[0, drop], [0, stock], [$BEAM_WIDTH, side], [$BEAM_WIDTH, 0]];
        sheet(`beam${type}_stock`, [draw([[0, 0], [$BEAM_WIDTH, 0], [$BEAM_WIDTH, stock], [0, stock]], 'dashed'), draw(ripped)], [
            size([0, 0], [0, stock], 'y', -1, 20, one(stock)), size([$BEAM_WIDTH, 0], [$BEAM_WIDTH, side], 'y', 1, 20, one(side)),
            drop > 0.05 && size([$BEAM_WIDTH, side], [$BEAM_WIDTH, stock], 'y', 1, 20, one(drop)),
            size([0, 0], [$BEAM_WIDTH, 0], 'x', -1, 20), note([$BEAM_WIDTH / 2, stock / 2], `${one(Math.abs(bevel))}°`),
        ]);
    });

    // points on a plane, with one line between them level
    const minus = (p, q) => p.map((x, k) => x - q[k]);
    const flatten = (from, to, n) =>
    {
        const x = minus(to, from).map(v => v / Math.hypot(...minus(to, from)));
        const y = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
        return (p) => [dot(minus(p, from), x), dot(minus(p, from), y)];
    };
    // where corners are from the left and from below, each place once
    const steps = (corners) =>
    {
        const [xs, ys] = [0, 1].map(k => corners.map(p => p[k]).sort((a, b) => a - b).filter((v, i, all) => i === 0 || v - all[i - 1] > 1));
        const left = xs[0], low = ys[0], right = xs[xs.length - 1], top = ys[ys.length - 1];
        return [
            ...xs.slice(1).map((v, i) => size([xs[i], low], [v, low], 'x', -1, 120)), xs.length > 2 && size([left, low], [right, low], 'x', -1, 260),
            ...ys.slice(1).map((v, i) => size([right, ys[i]], [right, v], 'y', 1, 120)), ys.length > 2 && size([right, low], [right, top], 'y', 1, 260),
        ];
    };
    const middleOf = (corners) => [0, 1].map(k => corners.reduce((sum, p) => sum + p[k] / corners.length, 0));
    const toward = (p, q, part) => p.map((v, k) => v + (q[k] - v) * part);

    // a panel from outside with its longest side down, and where the outer edge of each stud starts and ends
    panelSorts.forEach(({ type, panel }) =>
    {
        const low = panel.beams.reduce((a, b) => b.outer > a.outer + 1 ? b : a), [from, to] = low.outside;
        const all = [...panel.beams, ...panel.studs], quads = all.map(beam => beam.outside.map(flatten(from, to, panel.face.normal)));
        const corners = quads.slice(0, panel.beams.length).map(quad => quad[1]);      // the end of a beam is in the corner, also of one that runs through
        const middle = middleOf(corners);
        sheet(`panel${type}`, quads.map(quad => draw(quad)), [
            ...steps([...corners, ...quads.slice(corners.length).flatMap(quad => quad.slice(0, 2))]),
            ...quads.map((quad, i) => note(i < corners.length ? toward(toward(quad[0], quad[1], 0.4), middle, 0.25) : toward(toward(quad[0], quad[1], 0.5), toward(quad[2], quad[3], 0.5), 0.5), `${all[i].type}${all[i].mirrored ? 'm' : ''}`)),
        ]);
    });

    // a board on its largest face as it comes out of a sheet, and at each edge how far the other face is in
    drawnBoards.forEach(({ board }) =>
    {
        const { outline, edges, type, length, width } = board;
        const face = board.shape.topology().faces().reduce((a, b) => b.area > a.area ? b : a);
        const turns = outline.flatMap((p, i) => outline.slice(i + 1).map(q => flatten(p, q, face.normal)));
        // the way it lies in the smallest rectangle around it
        const span = (points) => [0, 1].map(k => Math.max(...points.map(p => p[k])) - Math.min(...points.map(p => p[k])));
        const lie = turns.find(turn => { const [l, w] = span(outline.map(turn)); return Math.abs(l - length) < 0.1 && Math.abs(w - width) < 0.1; }) ?? turns[0];
        const corners = outline.map(lie), middle = middleOf(corners);
        sheet(`board${type}`, [draw(corners)], [
            ...steps(corners),
            ...corners.map((p, i) => edges[i].length > 200 && note(toward(toward(p, corners[(i + 1) % corners.length], 0.5), middle, 0.3), `${one(edges[i].bevel)}° (${one(edges[i].run)})`)),
        ]);
    });
    return out;
});

styler.set('timber', { fill: '#f6dfae', weight: 0.35 });

spec = docs.create('spec').pipeline('spec');
newPage = (name, title, description) => spec.page(name).size('A4').orientation('landscape').padding('1cm')
    .titleblock({ title: 'Dome', description, designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC' })
    .text(title, { size: '6mm' }).pivot('topleft').position(0, 1);
// a drawing with its heading, in a box from its top left corner
place = (name, title, [x, y, width, height], scale) => spec
    .text(title, { size: '3.2mm' }).pivot('topleft').position(x, y)
    .view(name, { scale }).shapes(name).pivot('topleft').position(x, y - 0.03).width(width).height(height - 0.03);
inPages = (list, count) => Array.from({ length: Math.ceil(list.length / count) }, (_, i) => list.slice(i * count, (i + 1) * count));

panelRows = panelSorts.map(({ type, panel }) =>
{
    const same = dome.panels.filter(other => other.type === type);
    return { panel: type, pieces: pieces({ pieces: same.length, mirrored: same.filter(other => other.mirrored).length }), beams: panel.beams.map(beam => beam.type).join(', '), studs: panel.studs.map(stud => stud.type).join(', '),
        ...(boards.length ? { boards: [...new Set(same.flatMap(other => other.boards.map(board => board.type)))].join(', ') } : {}) };
});
inPages(panelRows, 14).forEach((rows, i) =>
{
    newPage(`dome ${i + 1}`, `Dome of ${$FACES}, radius ${$RADIUS} mm`, `Beams of ${$BEAM_WIDTH} x ${$STOCK} mm, ${one(dome.depth)} mm deep`);
    if (i === 0)
    {
        place('iso_frame', 'Frame', [0, 0.92, boards.length ? 0.3 : 0.55, 0.6]);
        if (boards.length) { place('iso_boards', 'With its boards', [0.32, 0.92, 0.3, 0.6]); }
    }
    spec.table(rows, { title: 'Panels', ...(rows.some(row => row.studs) ? { caption: 'Studs: behind the seams. Glass is in one piece and has none' } : {}) }).pivot('topright').position(1, 0.92).width(0.35).height(0.55);
});

// an angle with its square size
cut = (row, angle, over) => `${Math.abs(row[angle])}° (${row[over]})`;
trimmed = dome.cutlist.some(row => row['trim 1'] || row['trim 2']);
inPages(dome.cutlist, 14).forEach((rows, i) => newPage(`beams ${i + 1}`, studs.length ? 'Beams and studs' : 'Beams', 'Angles with the square size in mm')
    .table(rows.map(row => ({
        beam: row.beam, pieces: pieces(row), length: row.length, bevel: `${Math.abs(row.bevel)}° (${one($BEAM_WIDTH * Math.tan(Math.abs(row.bevel) * Math.PI / 180))})`,
        'face left': cut(row, 'mitre 1', 'across 1'), 'face right': cut(row, 'mitre 2', 'across 2'),
        'side left': cut(row, 'slope 1', 'down 1'), 'side right': cut(row, 'slope 2', 'down 2'),
        'blade': `${Math.abs(row['tilt 1'])}° / ${Math.abs(row['tilt 2'])}°`, ...(trimmed ? { 'tips off': `${row['trim 1']} / ${row['trim 2']}` } : {}),
    })), { title: 'Beams', caption: 'Blade: its tilt on a saw set to the angle of the face. A size below zero makes the beam longer' })
    .pivot('topleft').position(0, 0.92).width(1).height(0.55));

inPages(panelSorts.slice(0, MOST), 2).forEach((some, i) =>
{
    newPage(`panels ${i + 1}`, `Panel${some.length > 1 ? 's' : ''} ${some.map(({ type }) => type).join(' and ')}`, 'Seen from outside, over the outer edges');
    some.forEach(({ type }, k) => place(`panel${type}`, `Panel ${type}`, [k * 0.5, 0.92, 0.47, 0.54], ['1:15', '1:20', '1:25', '1:30']));
});

inPages(drawn, 2).forEach((some, i) =>
{
    newPage(`beam ${i + 1}`, `Beam${some.length > 1 ? 's' : ''} ${some.map(({ row }) => row.beam).join(' and ')}`, 'The outer face, and the side folded down');
    some.forEach(({ row }, k) =>
    {
        const y = 0.92 - k * 0.4;
        place(`beam${row.beam}_outer`, `Beam ${row.beam}, ${pieces(row)}: outer face`, [0, y, 0.31, 0.38], ['1:4', '1:5']);
        place(`beam${row.beam}_side`, 'Side against the next panel', [0.32, y, 0.27, 0.38], ['1:4', '1:5']);
        place(`beam${row.beam}_stock`, 'Rip from the timber', [0.6, y, 0.13, 0.38], ['1:4', '1:5']);
    });
});

inPages(dome.boardlist, 14).forEach((rows, i) => newPage(`boards ${i + 1}`, 'Boards', `Sheets of ${SHEET.join(' x ')} mm. The glass is in one piece`)
    .table(rows.map(row => ({
        board: row.board, pieces: pieces(row), of: glass.has(row.board) ? 'glass' : 'sheet', side: row.side, thickness: row.thickness, 'out of': `${row.length} x ${row.width}`, corners: row.corners,
        'edges': row.bevels.split(', ').map((angle, k) => `${angle}° (${row.runs.split(', ')[k]})`).join(', '),
    })), { title: 'Boards', caption: 'Sizes of the largest face. Edges: their angle from square, and how much smaller the other face is there. Below zero it is larger' })
    .pivot('topleft').position(0, 0.92).width(1).height(0.55));

inPages(drawnBoards, 2).forEach((some, i) =>
{
    newPage(`board ${i + 1}`, `Board${some.length > 1 ? 's' : ''} ${some.map(({ row }) => row.board).join(' and ')}`, 'The largest face, and how far the other is in');
    some.forEach(({ row }, k) => place(`board${row.board}`, `Board ${row.board}, ${pieces(row)}: ${row.side}, ${row.thickness} mm`, [k * 0.5, 0.92, 0.47, 0.54], ['1:15', '1:20', '1:25', '1:30']));
});

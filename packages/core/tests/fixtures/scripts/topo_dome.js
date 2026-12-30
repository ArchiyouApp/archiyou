// topo_dome
// A geodesic dome of timber frames, built from its topology: topology() says how long every strut
// is, at what angle two panels meet, which hubs have five struts, and where the dome is open.

units('mm');

$PARAMS.define('RADIUS', 'number', { label: 'Radius', units: 'mm', default: 3000, min: 1500, max: 5000, step: 100 });
$PARAMS.define('FREQUENCY', 'options', { label: 'Frequency (1V has one triangle)', default: 2, options: [1, 2, 4] });
$PARAMS.define('BEAM_WIDTH', 'number', { label: 'Beam width', units: 'mm', default: 38, min: 28, max: 60, step: 1 });
$PARAMS.define('BEAM_DEPTH', 'number', { label: 'Beam depth', units: 'mm', default: 89, min: 60, max: 140, step: 1 });
$PARAMS.define('CLADDING', 'boolean', { label: 'Cladding', default: false });

GAP = 2;        // between two panels
SKIN = 12;      // cladding and glass

//// 1. THE SHAPE: a sphere of flat triangles

// an icosahedron on its point: a top, two rings of five and a bottom. Cut at half its height an even
// frequency stands flat on the ground, turned so that a foot is right in front. Undivided (1V) all
// triangles are the same; it stands on its lower ring, with a panel in front
SINGLE = $FREQUENCY === 1;
TURN = SINGLE ? -18 : 0;
ring = (z, turn) => [0, 1, 2, 3, 4].map(i => [Math.cos((i * 72 + turn) * Math.PI / 180) * 2 / Math.sqrt(5), Math.sin((i * 72 + turn) * Math.PI / 180) * 2 / Math.sqrt(5), z / Math.sqrt(5)]);
upper = ring(1, TURN);
lower = ring(-1, 36 + TURN);
icosahedron = [0, 1, 2, 3, 4].flatMap(i => {
    const next = (i + 1) % 5;
    return [
        [[0, 0, 1], upper[i], upper[next]], [upper[i], lower[i], upper[next]],
        [upper[next], lower[i], lower[next]], [[0, 0, -1], lower[next], lower[i]],
    ];
});

// every face of it divided, and the points pushed out to the sphere
divide = ([a, b, c], n, radius) => {
    const at = (i, j) => {
        const p = [0, 1, 2].map(k => a[k] + (b[k] - a[k]) * i / n + (c[k] - a[k]) * j / n);
        return p.map(x => x * radius / Math.hypot(...p));
    };
    const steps = Array.from({ length: n }, (_, i) => i);
    return steps.flatMap(i => steps.filter(j => i + j < n).flatMap(j => [
        [at(i, j), at(i + 1, j), at(i, j + 1)],
        ...(i + j < n - 1 ? [[at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]] : []),
    ]));
};
triangles = icosahedron.flatMap(face => divide(face, $FREQUENCY, $RADIUS))
    .filter(([p, q, r]) => p[2] + q[2] + r[2] > (SINGLE ? -$RADIUS : 1));
ground = Math.min(...triangles.flat().map(p => p[2]));
triangles = triangles.map(corners => corners.map(([x, y, z]) => [x, y, z - ground]));
CENTER = [0, 0, -ground];

//// 2. THE TOPOLOGY: all triangles together, joined where they meet

dome = collection(triangles.map(t => polyline(t).close().tmp().toFace()));
t = dome.topology();
print(`${t}`);
t.check().forEach(issue => print(issue.message));

// boundary(): the open side is what it stands on
base = t.boundary()[0].tag('base');

// valence: at most hubs six struts meet, at a few five. The one in the top becomes the skylight
top = t.vertices().reduce((high, v) => v.z > high.z ? v : high);
top.faces().tag('skylight');

// reach(): the hubs around the front foot. The panels on them are left out for the entrance. The panels
// of 1V are so large that the one in front is enough
onGround = t.vertices(v => v.edges().some(e => e.boundary));
front = onGround.reduce((a, b) => b.y < a.y ? b : a);
doorstep = base.reduce((a, b) => b.middle[1] < a.middle[1] ? b : a);
entrance = (SINGLE ? [doorstep] : t.graph().reach(front, $FREQUENCY / 2 - 1)).map(place => place.faces().tag('entrance')).flat();
panels = t.faces(face => !entrance.includes(face));
feet = onGround.filter(v => v.faces().some(face => panels.includes(face)));

// graph(): how many hubs from the top, which is the order to build in, from the ground up
courses = new Map();
t.graph().walk(top, (hub, steps) => { courses.set(hub, steps); });
courseOf = (face, courses) => Math.min(...face.vertices().map(v => courses.get(v)));
panels.sort((a, b) => courseOf(b, courses) - courseOf(a, courses));

//// 3. THE PANELS: a frame of beams in every face

dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
plus = (p, a, f = 1) => p.map((x, i) => x + a[i] * f);
unit = (a) => a.map(x => x / Math.hypot(...a));
degrees = (radians) => Math.round(radians * 1800 / Math.PI) / 10;

// the point in a corner of a panel, so far in from its two sides
inCorner = (corner, sideA, sideB, a, b) => {
    const g = dot(sideA, sideB), f = 1 / (1 - g * g);
    return plus(plus(corner, sideA, (a - g * b) * f), sideB, (b - g * a) * f);
};

// How a panel is framed. A side leans in by half the angle to its neighbour, so two panels close
// against each other. On the ground there is no neighbour and it leans to the centre of the sphere, as
// all the others do: flat on the ground, but for 1V, which is cut below its centre
framePanel = (face, width, depth, gap) => {
    const normal = face.normal, corners = face.vertices().map(v => v.point);
    const sides = face.edges().map((edge, i) => {
        const inward = cross(normal, unit(plus(corners[(i + 1) % 3], corners[i], -1)));
        const toCenter = plus(CENTER, corners[i], -1);
        const bevel = edge.boundary ? Math.atan2(dot(toCenter, inward), -dot(toCenter, normal)) : edge.angle / 2 * Math.PI / 180;
        return { edge, inward, bevel };
    });
    // the outside of the beams (more = 0) or the inside (their width further), at a depth
    const ringAt = (deep, more) => corners.map((corner, i) => {
        const a = sides[(i + 2) % 3], b = sides[i];
        return plus(inCorner(corner, a.inward, b.inward, gap / 2 + deep * Math.tan(a.bevel) + more, gap / 2 + deep * Math.tan(b.bevel) + more), normal, -deep);
    });
    const rings = [[0, 0], [0, width], [depth, 0], [depth, width]].map(([deep, more]) => ringAt(deep, more));
    // the cut at a corner: its mitre in the plane of the panel, and how far the saw blade tilts
    const cuts = corners.map((corner, i) => {
        const along = unit(plus(rings[1][i], rings[0][i], -1)), down = unit(plus(rings[2][i], rings[0][i], -1));
        const mitre = Math.acos(Math.abs(dot(along, sides[i].inward)));
        return { mitre: degrees(mitre), tilt: degrees(Math.asin(Math.abs(dot(unit(cross(along, down)), normal)))) };
    });
    return sides.map(({ edge, bevel }, i) => {
        const j = (i + 1) % 3, quad = (outer, inner) => [outer[i], outer[j], inner[j], inner[i]];
        return {
            edge, lean: bevel, bevel: degrees(bevel), cuts: [cuts[i], cuts[j]],
            length: Math.round(Math.hypot(...plus(rings[0][j], rings[0][i], -1))),
            outside: quad(rings[0], rings[1]), inside: quad(rings[2], rings[3]),
        };
    });
};

// struts of one length are one type, and have one colour
lengths = [...new Set(t.edges().map(e => Math.round(e.length)))].sort((a, b) => a - b);
COLORS = ['#c8553d', '#e3a857', '#588157', '#3d6b99', '#7d5ba6', '#8a6a4a', '#5c6b73', '#d98e73'];
lengths.forEach((length, i) => t.edges(e => Math.round(e.length) === length).tag('strut ' + 'ABCDEFGH'[i]));

layer('frames');
beams = panels.flatMap((face, p) => framePanel(face, $BEAM_WIDTH, $BEAM_DEPTH, GAP).map((beam, i) => {
    const type = beam.edge.tags().find(tag => tag.startsWith('strut')).slice(-1);
    polyline(beam.outside).close().tmp().loft(polyline(beam.inside).close().tmp())
        .addToScene().color(COLORS['ABCDEFGH'.indexOf(type)]).name(`panel${p + 1}_${type}${i + 1}`);
    return { ...beam, type };
}));

layer('skin');
panels.forEach((face, p) => {
    const glass = face.tags().includes('skylight');
    if (glass || $CLADDING) {
        face.shape().extrude(SKIN).addToScene().color(glass ? '#a8d5e5' : '#d9cbb0').opacity(glass ? 0.5 : 1).name(`${glass ? 'glass' : 'cladding'}${p + 1}`);
    }
});

layer('ground');
// the lowest beams of 1V slope up from their outer edge: a sill fills the wedge under each
sills = SINGLE ? beams.filter(beam => beam.edge.boundary) : [];
sills.forEach(({ outside, inside }, i) => {
    const [start, end] = [0, 1].map(k => [outside[k], inside[k], [inside[k][0], inside[k][1], outside[k][2]]]);
    polyline(start).close().tmp().loft(polyline(end).close().tmp()).addToScene().color('#8a6a4a').name('sill' + (i + 1));
});
feet.forEach(foot => box(300, 300, 40).move(foot.x * 0.985, foot.y * 0.985, -20).color('#9a9a9a').name('footing' + foot.id));

//// 4. WHAT TO CUT

// beams with the same length, bevel and end cuts are one line in the list. Where the two ends differ
// a beam has a left and a right hand
same = new Map();
beams.forEach(beam => {
    const [end1, end2] = beam.cuts.map(c => `${c.mitre} / ${c.tilt}`);
    const ends = [end1, end2].sort();
    const key = [beam.type, beam.length, beam.bevel, ...ends].join();
    const kind = same.get(key) ?? { beam, ends, qty: 0, mirrored: 0 };
    same.set(key, { ...kind, qty: kind.qty + 1, mirrored: kind.mirrored + (end1 === `${kind.beam.cuts[0].mitre} / ${kind.beam.cuts[0].tilt}` ? 0 : 1) });
    beam.key = key;
});
kinds = [...same.entries()].map(([key, kind]) => ({ key, ...kind })).sort((a, b) => a.beam.type.localeCompare(b.beam.type) || b.qty - a.qty);
cutlist = kinds.map(({ beam, ends, qty }) => ({ type: beam.type, length: beam.length, bevel: beam.bevel, end1: ends[0], end2: ends[1], qty }));
calc.table('cutlist', cutlist);
cutlist.forEach(r => print(`${r.qty} x ${r.type}: ${r.length} mm, side ${r.bevel}°, ends (mitre / tilt) ${r.end1}° and ${r.end2}°`));

print(`${panels.length} panels, ${beams.length} beams, ${(beams.reduce((sum, b) => sum + b.length, 0) / 1000).toFixed(1)} m of timber`);
if (SINGLE) {
    const { outside, inside, length } = sills[0];
    const run = dot(plus(inside[0], outside[0], -1), unit(cross([0, 0, 1], unit(plus(outside[1], outside[0], -1)))));
    print(`${sills.length} sills: ${length} mm, a wedge ${Math.abs(run).toFixed(0)} wide and ${(inside[0][2] - outside[0][2]).toFixed(0)} high, ends mitred 36°`);
}
print(`Hubs: ${[...new Set(t.vertices().map(v => v.valence))].sort().map(n => `${t.vertices(v => v.valence === n).length} with ${n} struts`).join(', ')}`);
print(`Entrance: ${Math.round(Math.max(...entrance.flatMap(face => face.vertices().map(v => v.z))))} mm high`);
print(`On the ground: ${feet.length} feet, ${(base.reduce((sum, e) => sum + e.length, 0) / 1000).toFixed(1)} m round`);

//// 5. THE SPEC SHEET: every panel and beam to scale. A slanted cut has its angle, and the two square
//// sizes to set it out with: easier to draw and more precise than an angle

// A, B when there is one of a type, or else A1, A2
kinds.forEach((kind) => {
    const ofType = kinds.filter(k => k.beam.type === kind.beam.type);
    kind.name = kind.beam.type + (ofType.length > 1 ? ofType.indexOf(kind) + 1 : '');
});
nameOf = (beam) => kinds.find(k => k.key === beam.key).name;

// panels of the same beams are the same panel. With three different beams it has a left and a right hand
around = (names) => [0, 1, 2].map(i => names[(names.indexOf([...names].sort()[0]) + i) % 3]).join(' ');
panelKinds = [...panels.reduce((all, face, p) => {
    const frame = beams.slice(p * 3, p * 3 + 3), names = frame.map(nameOf);
    const key = [...names].sort().join(' ');
    const kind = all.get(key) ?? { frame, names, normal: face.normal, qty: 0, mirrored: 0 };
    const turned = new Set(names).size === 3 && around(names) !== around(kind.names);
    return all.set(key, { ...kind, qty: kind.qty + 1, mirrored: kind.mirrored + (turned ? 1 : 0) });
}, new Map()).values()].sort((a, b) => b.qty - a.qty);

// the struts between two panels, with half the angle they meet at
struts = [...new Map(beams.filter(beam => !beam.edge.boundary).map(beam => [beam.type, beam])).values()].sort((a, b) => a.type.localeCompare(b.type));

// one of every beam that stands on the ground
grounded = [...new Map(beams.filter(beam => beam.edge.boundary).map(beam => [beam.key, beam])).values()];

one = (x) => Math.round(x * 10) / 10;
// points in space as they lie in a plane, seen from an origin along two directions
lay = (points, origin, x, y) => points.map(p => [dot(plus(p, origin, -1), x), dot(plus(p, origin, -1), y)]);

$pipeline('spec', function()
{
    const END = 130, BREAK = 30;    // what a beam shows of its two ends, and the gap between them
    const out = { iso: all().onlyVisible().iso([-1, -1.4, 0.9], { dims: false }) };
    const draw = (points, kind = 'timber') => polyline(points.map(([x, y]) => [x, y, 0])).close().addClass(kind);
    const stroke = (a, b, kind = 'line') => line([...a, 0], [...b, 0]).addClass(kind);
    const note = (at, text) => annotator.label([...at, 0], text, { labelOnly: true, stroke: false });
    // a square size: along x or y only, whatever the slope between the two points
    const size = (a, b, axis, side, value) =>
    {
        const vec = axis === 'x' ? [0, side, 0] : [side, 0, 0];
        const dim = annotator.dimensionLine([...a, 0], [...b, 0], { ortho: axis, offsetVec: vec, offset: 20, roundDecimals: 1 });
        return value === undefined ? dim : dim.setValue(value);
    };
    const sheet = (name, shapes, notes) =>
    {
        const drawing = collection(shapes);
        drawing.addAnnotations(notes);
        out[name] = drawing;
    };

    // one face of a beam with its middle taken out: [start, end] of the long edge, then of the other
    const face = (name, [a, b, c, d], angles, kind = 'timber') =>
    {
        const cut = Math.max(0, b[0] - a[0] - 2 * END - BREAK), left = END, right = END + BREAK;
        const [b2, c2] = [b, c].map(([x, y]) => [x - cut, y]), h = d[1];
        const side = Math.sign(h);
        const torn = (x) => [[x, 0], [x + 5, h * 0.35], [x - 5, h * 0.65], [x, h]];
        sheet(name, [draw([a, ...torn(left), d], kind), draw([b2, ...torn(right), c2], kind)], [
            size(d, a, 'x', side, one(d[0] - a[0])), size(d, c2, 'x', side, one(c[0] - d[0])), size(c2, b2, 'x', side, one(b[0] - c[0])),
            size(a, b2, 'x', -side, one(b[0] - a[0])),
            size(a, d, 'y', -1, one(Math.abs(h))),
            note([d[0] + 22, h * 0.5], `${angles[0]}°`), note([c2[0] - 22, h * 0.5], `${angles[1]}°`),
        ]);
    };

    kinds.forEach(({ beam, name }) =>
    {
        const { outside: o, inside: n } = beam;
        const along = unit(plus(o[1], o[0], -1));
        const square = (v) => unit(plus(v, along, -dot(v, along)));
        const slope = (p, q) => degrees(Math.atan2(Math.abs(q[1] - p[1]), Math.abs(q[0] - p[0])));
        const top = lay(o, o[0], along, square(plus(o[3], o[0], -1)));
        const flank = lay([o[0], o[1], n[1], n[0]], o[0], along, square(plus(n[0], o[0], -1))).map(([x, y]) => [x, -y]);
        face(`${name}_outer`, top, [slope(top[0], top[3]), slope(top[1], top[2])]);
        face(`${name}_side`, flank, [slope(flank[0], flank[3]), slope(flank[1], flank[2])]);

        // the board it is ripped from, standing: the narrow edges cut at the bevel
        const angle = beam.lean;
        const deep = Math.abs(flank[3][1]), thick = $BEAM_WIDTH * Math.cos(angle), drop = $BEAM_WIDTH * Math.sin(angle);
        sheet(`${name}_board`, [
            draw([[0, 0], [thick, 0], [thick, deep + drop], [0, deep + drop]], 'dashed'),
            draw([[0, drop], [0, drop + deep], [thick, deep], [thick, 0]]),
        ], [
            size([0, deep + drop], [thick, deep], 'x', 1), size([thick, deep], [0, deep + drop], 'y', 1),
            size([thick, 0], [thick, deep], 'y', 1), size([0, 0], [0, deep + drop], 'y', -1),
            note([thick / 2, deep * 0.6], `${beam.bevel}°`),
        ]);
    });

    // a panel from outside, on its longest side
    panelKinds.forEach(({ frame, names, normal }, i) =>
    {
        const low = frame.reduce((a, b) => (b.edge.boundary && !a.edge.boundary) || (a.edge.boundary === b.edge.boundary && b.length > a.length + 1) ? b : a);
        const x = unit(plus(low.outside[1], low.outside[0], -1)), y = cross(normal, x);
        const quads = frame.map(beam => lay(beam.outside, low.outside[0], x, y));
        const [a, b] = quads[frame.indexOf(low)], top = quads[(frame.indexOf(low) + 1) % 3][1];
        const middle = [(a[0] + b[0] + top[0]) / 3, top[1] / 3];
        const corner = (p, q, r) => Math.acos(dot([...unit(plus(q, p, -1)), 0], [...unit(plus(r, p, -1)), 0]));
        sheet(`panel${i + 1}`, quads.map(q => draw(q)), [
            size(a, b, 'x', -1), size(a, top, 'x', 1), size(top, b, 'x', 1), size(b, top, 'y', 1),
            ...[[a, b, top], [b, top, a], [top, a, b]].map(([p, q, r]) => note(plus(p, plus(middle, p, -1), 0.3), `${degrees(corner(p, q, r))}°`)),
            ...quads.map((q, k) =>
            {
                const centre = [0, 1].map(m => (q[0][m] + q[1][m]) / 2);
                return note(plus(centre, plus(middle, centre, -1), 0.4), `${names[k]}: ${frame[k].length}`);
            }),
        ]);
    });

    // the beam as it stands in its panel: how far it leans in over its depth
    kinds.forEach(({ beam, name }) =>
    {
        const { outside: o, inside: n } = beam;
        const along = unit(plus(o[1], o[0], -1)), inward = unit(plus(o[3], o[0], -1));
        const level = unit(plus(inward, along, -dot(inward, along))), up = cross(along, level);
        const [a, b, c, d] = lay([o[0], o[3], n[3], n[0]], o[0], level, up);
        sheet(`${name}_section`, [draw([a, b, c, d])], [
            size(a, b, 'x', 1), size(a, d, 'x', -1), size(b, c, 'y', 1),
            note([(a[0] + b[0] + c[0] + d[0]) / 4, c[1] / 2], `${beam.bevel}°`),
        ]);
    });

    // how two panels meet at a strut, seen along it, with the slope of a panel over 100
    struts.forEach(({ type, lean }) =>
    {
        const REACH = 100;
        // a point of the panel on the right: so far along it from the joint, and so deep into the dome
        const at = (run, deep) =>
        {
            const r = GAP / 2 + run + deep * Math.tan(lean);
            return [r * Math.cos(lean) - deep * Math.sin(lean), -r * Math.sin(lean) - deep * Math.cos(lean)];
        };
        const other = (points) => points.map(([x, y]) => [-x, y]);
        const wood = [at(0, 0), at($BEAM_WIDTH, 0), at($BEAM_WIDTH, $BEAM_DEPTH), at(0, $BEAM_DEPTH)];
        const long = REACH / Math.cos(lean);
        const skin = [at(0, -SKIN), at(long, -SKIN), at(long, 0), at(0, 0)];
        sheet(`joint${type}`, [draw(wood), draw(other(wood)), draw(skin, 'skin'), draw(other(skin), 'skin')], [
            size(skin[0], skin[1], 'x', 1), size(skin[1], skin[0], 'y', 1),
            ...[1, -1].map(sign => note([sign * $BEAM_WIDTH / 2, -$BEAM_DEPTH / 2], `${degrees(lean)}°`)),
            note([0, -$BEAM_DEPTH - 30], `${degrees(Math.PI - 2 * lean)}°`),
        ]);
    });

    // the lowest beams, upright as they stand on the ground
    grounded.forEach((beam) =>
    {
        const { outside: o, inside: n } = beam;
        const inward = unit(cross([0, 0, 1], unit(plus(o[1], o[0], -1))));
        const [a, b, c, d] = lay([o[0], o[3], n[3], n[0]], o[0], inward, [0, 0, 1]);
        const wedge = d[1] > 1;     // not flat on the ground: a sill fills it
        const up = plus(a, unit(plus(b, a, -1)), 150);
        sheet(`${nameOf(beam)}_ground`, [
            draw([a, b, c, d]), stroke(a, up, 'dashed'), stroke([-30, 0], [Math.max(c[0], d[0]) + 30, 0], 'outline'),
            ...(wedge ? [draw([a, d, [d[0], 0]], 'sill')] : []),
        ], [
            size(a, up, 'x', 1), size(a, up, 'y', -1), note([(a[0] + b[0] + c[0] + d[0]) / 4, (a[1] + b[1] + c[1] + d[1]) / 4], `${beam.bevel}°`),
            ...(wedge ? [size(a, d, 'x', -1), size([d[0], 0], d, 'y', 1)] : []),
        ]);
    });
    sills.slice(0, 1).forEach(({ outside: o, inside: n }) =>
    {
        const along = unit(plus(o[1], o[0], -1));
        const top = lay([o[0], o[1], n[1], n[0]], o[0], along, cross([0, 0, 1], along));
        face('sill_top', top, [54, 54], 'sill');
    });
    return out;
});

styler.set('timber', { fill: '#f6dfae', weight: 0.35 });
styler.set('skin', { fill: '#dfe5e8' });
if (SINGLE) { styler.set('sill', { fill: '#d9bd8a' }); }

spec = docs.create('spec').pipeline('spec');
// the title block is in the corner on the right: the drawings go left of it and above
newPage = (name, title, description) => spec.page(name).size('A4').orientation('landscape').padding('1cm')
    .titleblock({ title: `Dome ${$FREQUENCY}V`, description, designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC' })
    .text(title, { size: '6mm' }).pivot('topleft').position(0, 1);
// a drawing with its heading, in a box from its top left corner
place = (name, title, [x, y, width, height], scale) => spec
    .text(title, { size: '3.2mm' }).pivot('topleft').position(x, y)
    .view(name, { scale }).shapes(name).pivot('topleft').position(x, y - 0.03).width(width).height(height - 0.03);
// how many, and how many of them mirrored
pieces = (qty, mirrored, drawn = '', all = '') => mirrored ? `${qty - mirrored}${drawn} + ${mirrored} mirrored` : `${qty}${all}`;
// the box of number i of so many drawings, in two columns beside the title block
cell = (i, count, highest) =>
{
    const rows = Math.ceil(count / 2), pitch = Math.min(highest, 0.92 / rows);
    return [(i % 2) * 0.38, 0.92 - Math.floor(i / 2) * pitch, 0.36, pitch - 0.02];
};
SCALES = ['1:2', '1:2.5', '1:3', '1:4', '1:5'];

newPage('dome', `Geodesic dome, radius ${$RADIUS} mm`, 'Beams and panels')
    .view('iso').shapes('iso').pivot('topleft').position(0, 0.92).width(0.42).height(0.55)
    .table(kinds.map(({ name, beam, qty, mirrored }) => ({ beam: name, pieces: pieces(qty, mirrored), length: beam.length, bevel: `${beam.bevel}°`,
        'end 1': `${beam.cuts[0].mitre}° / ${beam.cuts[0].tilt}°`, 'end 2': `${beam.cuts[1].mitre}° / ${beam.cuts[1].tilt}°` })),
        { title: 'Beams', caption: 'Ends: mitre from square / tilt of the blade' })
    .pivot('topright').position(1, 0.92).width(0.55).height(0.55)
    .table(panelKinds.map(({ names, qty, mirrored }, i) => ({ panel: `${i + 1}`, pieces: pieces(qty, mirrored), beams: names.join(' + ') })), { title: 'Panels' })
    .pivot('topleft').position(0, 0.34).width(0.42).height(0.34);

panelKinds.forEach((kind, i) => newPage(`panel ${i + 1}`, `Panel ${i + 1}: ${pieces(kind.qty, kind.mirrored, ' as drawn', ' pieces')}`, 'Seen from outside, over the outer edges')
    .view(`panel${i + 1}`).shapes(`panel${i + 1}`).pivot('topleft').position(0, 0.92).width(0.74).height(0.9));

kinds.forEach(({ beam, name, qty, mirrored }) =>
{
    newPage(`beam ${name}`, `Beam ${name}: ${pieces(qty, mirrored, ' as drawn', ' pieces')}`, 'Every slanted cut: angle and square sizes');
    place(`${name}_outer`, 'Outer face', [0, 0.92, 0.6, 0.27], SCALES);
    place(`${name}_side`, 'Side against the next panel, folded down', [0, 0.64, 0.6, 0.42], SCALES);
    place(`${name}_board`, 'Rip from a board', [0.62, 0.92, 0.16, 0.5], SCALES);
    place(`${name}_section`, 'In the panel, outside up', [0.79, 0.92, 0.21, 0.5], SCALES);
    spec.table(['left', 'right'].map((end, i) => ({ end, 'from square': `${beam.cuts[i].mitre}°`, 'from the edge': `${one(90 - beam.cuts[i].mitre)}°`, 'blade tilt': `${beam.cuts[i].tilt}°` })), { title: 'On the saw, standing on the outer face' })
        .pivot('topleft').position(0, 0.19).width(0.6).height(0.19);
});

newPage('joints', 'Between two panels', 'Along the strut; slope of a panel over 100');
struts.forEach(({ type, bevel }, i) => place(`joint${type}`, `Strut ${type}: both sides lean ${bevel}°`, cell(i, struts.length, 0.46), SCALES));

newPage('ground', 'On the ground', SINGLE ? `${sills.length} sills under the lowest beams` : 'The lowest beams lie flat');
grounded.forEach((beam, i) => place(`${nameOf(beam)}_ground`, `Beam ${nameOf(beam)}, slope of its panel over 150`, cell(i, grounded.length, 0.6), SCALES));
if (SINGLE)
{
    place('sill_top', 'The sill from above', [0.4, 0.92, 0.6, 0.4], SCALES);
}

// topo_hangar
// A big structure as a graph: a hangar of braced arches, thousands of members drawn as loose lines.
// Is it sound, how does the load of every joint come down to the ground, how many ways are there,
// and what is left hanging when members fail?
//
// Height, clear width and the distance between the arches are those of the airship hangars at
// Moffett Field (1943): 171 ft, 234 ft and 20 ft, 51 arches for 1000 ft. The form of the arch (half
// an ellipse), its depth and its panels are not theirs.

units('mm');

$PARAMS.define('ARCHES', 'number', { label: 'Arches', default: 11, min: 2, max: 51, step: 1 });
$PARAMS.define('PANELS', 'number', { label: 'Panels per arch', default: 32, min: 8, max: 64, step: 2 });
$PARAMS.define('BRACED', 'number', { label: 'Wind bracing every so many bays', default: 5, min: 1, max: 10, step: 1 });
$PARAMS.define('FAILED', 'number', { label: 'Members that fail, in %', default: 0, min: 0, max: 60, step: 5 });

FOOT = 304.8;
CLEAR = 234 * FOOT; HEIGHT = 171 * FOOT; STEP = 20 * FOOT; DEEP = 3000;

range = (n) => Array.from({ length: n }, (_, i) => i);

//// 1. LINES: nothing knows yet what it is joined to

// joint k of an arch: on its inner chord (out = 0) or its outer one (out = 1)
joint = (arch, k, out) => {
    const a = Math.PI * k / $PANELS, deep = out * DEEP;
    return [-(CLEAR / 2 + deep) * Math.cos(a), arch * STEP, (HEIGHT - DEEP + deep) * Math.sin(a)];
};
// the webs all lean to the top
web = (r, k) => k < $PANELS / 2 ? [joint(r, k, 1), joint(r, k + 1, 0)] : [joint(r, k + 1, 1), joint(r, k, 0)];
drawn = [
    ...range($ARCHES).flatMap(r => [
        ...range($PANELS + 1).map(k => ['post', joint(r, k, 0), joint(r, k, 1)]),
        ...range($PANELS).flatMap(k => [
            ['chord', joint(r, k, 1), joint(r, k + 1, 1)], ['chord', joint(r, k, 0), joint(r, k + 1, 0)], ['web', ...web(r, k)],
        ]),
    ]),
    ...range($ARCHES - 1).flatMap(r => [
        ...range($PANELS + 1).map(k => ['purlin', joint(r, k, 1), joint(r + 1, k, 1)]),
        ...(r % $BRACED ? [] : range($PANELS).flatMap(k => [['brace', joint(r, k, 1), joint(r + 1, k + 1, 1)], ['brace', joint(r + 1, k, 1), joint(r, k + 1, 1)]])),
    ]),
];
// some members fail: which ones is the same every time (a small random generator)
dice = (seed) => { const t = Math.imul(seed ^ (seed >>> 15), 2246822507) ^ Math.imul(seed + 77, 3266489909); return ((t ^ (t >>> 13)) >>> 0) / 4294967296; };
standing = drawn.filter((_, i) => dice(i + 1) * 100 >= $FAILED);
members = collection(standing.map(([kind, a, b]) => line(a, b).name(kind).tmp()));

//// 2. TOPOLOGY: braces cross halfway, and are joined there

t = members.topology({ splitAtCrossings: true });
g = t.graph();
ground = t.vertices(v => v.z < 1);
top = t.vertices().reduce((high, v) => v.z > high.z + 1 ? v : high);

print(`${standing.length} lines are ${t.vertices().length} joints and ${t.edges().length} members`);
print(`Issues: ${t.check().map(i => i.message).join('; ') || 'none'}`);

//// 3. RINGS: a frame of triangles is stiff, one of squares is not without stiff corners

rings = g.rings();
sizes = rings.reduce((all, ring) => ({ ...all, [ring.length]: (all[ring.length] ?? 0) + 1 }), {});
print(`${rings.length} rings: ${Object.entries(sizes).map(([n, count]) => `${count} of ${n} members`).join(', ')}`);

//// 4. THE WAY DOWN, of every joint at once

down = g.distances(ground);
loose = down.unreached();
far = down.farthest();
metres = (mm) => (mm / 1000).toFixed(1) + ' m';
print(`Farthest from the ground: ${metres(down.to(far))}, at ${metres(far.z)} high`);

// the load of every joint goes down the shortest way: how many come through each member
loads = down.loads();
busiest = loads.busiest();
print(`The busiest member is on the way of ${busiest ? loads.through(busiest) : 0} joints`);

ways = loose.includes(top) ? [] : g.separatePaths(top, ground);
print(`From the top there are ${ways.length} ways down that share no member: ${ways.map(way => metres(way.length)).join(', ')}`);

//// 5. WEAK POINTS: the fewest members to cut before the upper half comes down, and what falls when
//// one more goes

upper = t.vertices(v => v.z > HEIGHT / 2);
neck = g.bottleneck(upper, ground);
print(`The upper half stays up until ${neck.length} members fail together: ${neck.filter(e => e.source.name() === 'chord').length} of them chords`);

weak = g.bridges().tag('weak');
print(`${g.components().length} piece(s), ${weak.length} members and ${g.cutVertices().length} joints it hangs on alone, ${loose.length} joints fallen`);

//// 6. THE CONTOUR of the first arch: its two chords and its feet

first = (e) => e.start.y < 1 && e.end.y < 1;
contour = t.outline(first);
print(`Contour of the first arch: ${contour.map(ring => `${ring.length} members, ${metres(ring.reduce((sum, e) => sum + e.length, 0))} round`).join(' and ') || 'none'}`);

//// 7. TO SEE: members by how far the ground is, from blue to red

COLORS = ['#2b5c8a', '#4c8cb5', '#8fc1c9', '#d9d5a0', '#e8b25c', '#d97b3f', '#b8402f'];
reach = down.to(far) + 1;
band = (e) => {
    const d = Math.min(down.to(e.start), down.to(e.end));
    return d === Infinity ? 'fallen' : 'band' + Math.floor(d / reach * COLORS.length);
};
t.edges().forEach(e => e.tag(band(e)));
show = (edges, color, name) => edges.length && edges.shapes().addToScene().color(color).name(name);
COLORS.forEach((color, i) => show(t.edges('band' + i), color, 'band' + i));
show(t.edges('fallen'), '#bbbbbb', 'fallen');
// what the arches stand on: a strip under the feet that are left, on either side
layer('footings');
[-1, 1].map(side => ground.filter(v => v.x * side > 0)).filter(feet => feet.length).forEach(feet => {
    const xs = feet.map(v => v.x), ys = feet.map(v => v.y);
    boxBetween([Math.min(...xs) - 1000, Math.min(...ys) - 1000, -1000], [Math.max(...xs) + 1000, Math.max(...ys) + 1000, 0]).color('#bdb8ae').name('footing');
});
layer('ways');
show(weak, 'red', 'weak');
ways.forEach((way, i) => show(way.edges, 'black', 'way' + (i + 1)));

//// 8. THE DRAWING: all of it from a corner, and the first arch with its contour and the way down

$pipeline('hangar', function()
{
    const stroke = (a, b, kind) => line([a[0], a[1], 0], [b[0], b[1], 0]).addClass(kind);
    const seen = ([x, y, z]) => [x * 0.82 + y * 0.57, y * 0.27 - x * 0.19 + z * 0.94];
    const front = (v) => [v.x, v.z];
    const draw = (edges, kind, at) => [...edges].map(e => stroke(at(e.start), at(e.end), kind));
    const iso = collection(t.edges().map(e => stroke(seen(e.start.point), seen(e.end.point), e.tags().find(tag => tag.startsWith('band') || tag === 'fallen'))));

    // the way down from the highest joint of the first arch that still has one
    const own = t.vertices(v => v.y < 1 && down.to(v) < Infinity).reduce((high, v) => !high || v.z > high.z + 1 ? v : high, null);
    const way = own ? [...down.path(own).edges] : [];
    const arch = collection(draw(t.edges(first), 'member', front), contour.flatMap(ring => draw(ring, 'contour', front)), draw(way, 'way', front));
    const half = CLEAR / 2;
    arch.addAnnotations([
        annotator.dimensionLine([-half, -4000, 0], [half, -4000, 0], { ortho: 'x', offset: 0, roundDecimals: 0 }),
        annotator.dimensionLine([half + 8000, 0, 0], [half + 8000, HEIGHT, 0], { ortho: 'y', offset: 0, roundDecimals: 0 }),
    ]);
    return { iso, arch };
});

COLORS.forEach((color, i) => styler.set('band' + i, { color, weight: 0.18 }));
if (loose.length) { styler.set('fallen', { color: '#bbbbbb', weight: 0.13 }); }
styler.set('member', { color: '#888888', weight: 0.18 });
styler.set('contour', { weight: 0.5 });
styler.set('way', { color: '#b8402f', weight: 0.7 });

docs.create('hangar').pipeline('hangar').page('hangar').size('A3').orientation('landscape').padding('1cm')
    .titleblock({ title: 'Hangar', description: 'Colour: how far the ground is, from blue to red. One arch: contour and shortest way down', designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC' })
    .view('iso').shapes('iso').pivot('topleft').position(0, 1).width(0.62).height(0.82)
    .view('arch').shapes('arch').pivot('topright').position(1, 1).width(0.36).height(0.5)
    .table([
        { what: 'Joints', number: t.vertices().length }, { what: 'Members', number: t.edges().length },
        { what: 'Triangles', number: sizes[3] ?? 0 }, { what: 'Larger rings', number: rings.length - (sizes[3] ?? 0) },
        { what: 'Ways down from the top', number: ways.length }, { what: 'Members to cut below the upper half', number: neck.length }, { what: 'Members it hangs on alone', number: weak.length },
        { what: 'Joints fallen', number: loose.length },
    ], { title: 'The structure' }).pivot('topright').position(1, 0.48).width(0.3).height(0.23);

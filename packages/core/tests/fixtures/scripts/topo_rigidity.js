// topo_rigidity
// Is a flat frame stiff, and if not: how does it move? Six small frames that show what decides it.
// Triangles alone do not: one frame has two of them and leans over, another has none and is stiff.
//
// t.motions(held) takes every joint as a hinge. A line that runs on past a joint stays straight there,
// so it matters whether a post is drawn as one line or as two.

units('mm');

$PARAMS.define('WIDTH', 'number', { label: 'Width of a frame', units: 'mm', default: 3000, min: 2000, max: 5000, step: 100 });
$PARAMS.define('HEIGHT', 'number', { label: 'Height of a storey', units: 'mm', default: 2700, min: 2000, max: 4000, step: 100 });
$PARAMS.define('MOVE', 'number', { label: 'How far the motion is drawn', units: 'mm', default: 450, min: 100, max: 800, step: 50 });

W = $WIDTH; H = $HEIGHT;

//// 1. THE FRAMES: [x, z, x, z] for every line, standing on z = 0

portal = [[0, 0, 0, H], [0, H, W, H], [W, H, W, 0]];
storey = [[0, H, 0, 2 * H], [0, 2 * H, W, 2 * H], [W, 2 * H, W, H]];                // on top of a portal
through = [[0, 0, 0, 2 * H], [W, 0, W, 2 * H], [0, H, W, H], [0, 2 * H, W, 2 * H]];  // the same two, with posts in one length
below = [0, 0, W, H]; above = [0, H, W, 2 * H];                                       // braces
feet = [0, 0.5, 1].map(x => [x * W, 0]); tops = [[0.1, 0.85], [0.57, 1.07], [0.9, 0.7]].map(([x, z]) => [x * W, z * H]);

frames = [
    { name: 'Portal', lines: portal },
    { name: 'Portal with a brace', lines: [...portal, below] },
    { name: 'Braced upstairs only', lines: [...portal, ...storey, above] },
    { name: 'Braced below, posts in pieces', lines: [...portal, ...storey, below] },
    { name: 'Braced below, posts run through', lines: [...through, below] },
    { name: 'Without a triangle', lines: feet.flatMap(foot => tops.map(top => [...foot, ...top])) },
];

//// 2. THE QUESTION: held at the ground, what can still move?

tested = frames.map(({ name, lines }) => {
    const members = collection(lines.map(([a, b, c, d]) => line([a, 0, b], [c, 0, d]).tmp()));
    // the crossing members of the last frame pass each other, so they are not split there
    const t = members.topology({ splitAtJunctions: true });
    const motions = t.motions(t.vertices(v => v.z < 1));
    const triangles = t.graph().rings().filter(ring => ring.length === 3).length;
    return { name, t, motions, triangles, stiff: motions.length === 0 };
});
tested.forEach(({ name, motions, triangles, stiff }) =>
    print(`${name}: ${stiff ? 'stiff' : `moves in ${motions.length} way(s), ${motions[0].vertices.length} joints go along`}. Triangles: ${triangles}`));

//// 3. TO SEE: blue is stiff, grey can move and red is where it goes

// every line of a frame, at its place or moved along
linesOf = ({ t, motions }, i, place) => t.edges().map(e => {
    const at = (v) => { const [dx, , dz] = i < 0 ? [0, 0, 0] : motions[i].direction(v); return place(v.x + dx * $MOVE, v.z + dz * $MOVE); };
    return [at(e.start), at(e.end)];
});
STEP = W + 2600;
tested.forEach((frame, n) => {
    const place = (x, z) => [n * STEP + x, 0, z];
    layer(frame.name);
    linesOf(frame, -1, place).forEach(([a, b]) => line(a, b).color(frame.stiff ? '#2b5c8a' : '#aaaaaa').name('frame'));
    frame.motions.forEach((_, i) => linesOf(frame, i, place).forEach(([a, b]) => line(a, b).color('#b8402f').name('motion')));
    boxBetween([n * STEP - 500, -200, -200], [n * STEP + W + 500, 200, 0]).color('#bdb8ae').name('ground');
});

//// 4. THE DRAWING: three beside each other, in two rows

$pipeline('rigidity', function()
{
    const drawn = tested.map((frame, n) => {
        const x0 = (n % 3) * STEP, y0 = n < 3 ? 2 * H + 2200 : 0;
        const place = (x, z) => [x0 + x, y0 + z, 0];
        const draw = (i, kind) => linesOf(frame, i, place).map(([a, b]) => line(a, b).addClass(kind));
        const view = collection(
            draw(-1, frame.stiff ? 'stiff' : 'before'), frame.motions.map((_, i) => draw(i, 'motion')),
            line(place(-500, 0), place(W + 500, 0)).addClass('ground'),
            frame.t.vertices().map(v => circle(45, place(v.x, v.z)).addClass('hinge')),
        );
        const text = (z, words) => annotator.label(place(W / 2, z), words, { labelOnly: true, stroke: false });
        return view.addAnnotations([text(-450, frame.name), text(-850, frame.stiff ? 'stiff' : 'moves')]);
    });
    return { frames: collection(drawn) };
});

styler.set('before', { color: '#aaaaaa', weight: 0.35 });
styler.set('stiff', { color: '#2b5c8a', weight: 0.7 });
styler.set('motion', { color: '#b8402f', weight: 0.7 });
styler.set('ground', { color: '#222222', weight: 0.5 });
styler.set('hinge', { color: '#555555', fill: '#ffffff', weight: 0.25 });

docs.create('rigidity').pipeline('rigidity').page('rigidity').size('A3').orientation('landscape').padding('1cm')
    .titleblock({ title: 'Stiff or not', description: 'Every joint is a hinge. Blue: stiff. Red: the way it moves, enlarged', designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC' })
    .view('frames').shapes('frames').pivot('topleft').position(0, 1).width(0.72).height(0.98)
    .table(tested.map(({ name, triangles, motions, stiff }) => ({ frame: name, triangles, motions: motions.length, stiff: stiff ? 'yes' : 'no' })), { title: 'What decides it' })
    .pivot('topright').position(1, 1).width(0.27).height(0.3);

// carriage_bolt
// Bolt with a round head and a square neck that holds it in the wood while the nut is turned.
// The head bears on z = 0, the bolt points down.

//// SIZES ////
// size: [diameter, head diameter, head height, neck height, thread pitch]

EU = { // mm, DIN 603, middle of the tolerances
    M6:  [6,  16, 3.5, 4,  1],
    M8:  [8,  20, 4.5, 5,  1.25],
    M10: [10, 24, 5,   6,  1.5],
    M12: [12, 30, 6.5, 8,  1.75],
    M16: [16, 38, 8.5, 12, 2],
};
US = { // inch, ASME B18.5, middle of the tolerances
    '1/4':  [1/4,  0.578, 0.135, 0.14,  1/20],
    '5/16': [5/16, 0.703, 0.166, 0.172, 1/18],
    '3/8':  [3/8,  0.813, 0.198, 0.203, 1/16],
    '1/2':  [1/2,  1.063, 0.26,  0.265, 1/13],
    '5/8':  [5/8,  1.281, 0.328, 0.328, 1/11],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: 'Diameter', order: 1, default: us ? '3/8' : 'M10', options: Object.keys(sizes) });

[d, head, top, neck, pitch] = sizes[$SIZE].map(v => v * unit);

// only lengths that go with the diameter: 2.5 to 20 times as long
lengths = (us ? [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10] : [20, 30, 40, 50, 60, 70, 80, 90, 100, 120, 140, 160, 180, 200, 240])
    .filter(v => v * unit >= 2.5 * d && v * unit <= 20 * d);

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: us ? 4 : 100, options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('M8x80', { LOCALE: 'EU', SIZE: 'M8', LENGTH: 80 });
$PARAMS.preset('M8x100', { LOCALE: 'EU', SIZE: 'M8', LENGTH: 100 });
$PARAMS.preset('M10x100', { LOCALE: 'EU', SIZE: 'M10', LENGTH: 100 });
$PARAMS.preset('M10x120', { LOCALE: 'EU', SIZE: 'M10', LENGTH: 120 });
$PARAMS.preset('M12x160', { LOCALE: 'EU', SIZE: 'M12', LENGTH: 160 });
$PARAMS.preset('1/4 x 2', { LOCALE: 'US', SIZE: '1/4', LENGTH: 2 });
$PARAMS.preset('3/8 x 3', { LOCALE: 'US', SIZE: '3/8', LENGTH: 3 });
$PARAMS.preset('3/8 x 4', { LOCALE: 'US', SIZE: '3/8', LENGTH: 4 });
$PARAMS.preset('1/2 x 6', { LOCALE: 'US', SIZE: '1/2', LENGTH: 6 });
$PARAMS.preset('1/2 x 8', { LOCALE: 'US', SIZE: '1/2', LENGTH: 8 });

//// SIZES IN MM ////

length = $LENGTH * unit;
core = d - 1.23 * pitch;                          // root of the thread
threaded = 2 * d + (us ? 6.35 : length > 125 ? 12 : 6); // length of the thread, by the standards
start = -Math.max(neck, length - threaded);      // where it starts: a short bolt is threaded up to its neck

//// BODY ////

layer('body').color('#b8bcc2');

// half the outline of head and shank, to turn around the z axis
outline = polyline([0, 0, top], [head*0.3, 0, top*0.8], [head/2, 0, 0], [d/2, 0, 0], [d/2, 0, -length], [0, 0, -length], [0, 0, top]).hide();

if ($DETAIL === 'low')
{
    circle(head/2).name('head');
    line([0, 0, top], [0, 0, -length]).name('shank');
}

if ($DETAIL === 'medium')
{
    bolt = outline.revolve(360, [0, 0, 0], [0, 0, 1], 16);
    bolt.union(box(d, d, neck + 1).moveZ(1 - (neck + 1)/2).tmp());
}

if ($DETAIL === 'high')
{
    // the head is a slice of a ball: its radius follows from the width and height of the slice
    ball = (head*head/4 + top*top) / (2 * top);
    dome = [0, 0.2, 0.4, 0.6, 0.8, 0.9, 1].map(v => [v * head/2, 0, Math.sqrt(ball*ball - v*v*head*head/4) - ball + top]);

    // dome and shank, with the root of the thread instead of its outside
    bolt = polyline(dome.concat([[d/2, 0, 0], [d/2, 0, start], [core/2, 0, start - pitch/2], [core/2, 0, -length], [0, 0, -length], [0, 0, top]]))
        .revolve(360, [0, 0, 0], [0, 0, 1], 24);
    bolt.union(box(d, d, neck + 1).moveZ(1 - (neck + 1)/2).tmp());

    // the thread: a tooth swept along a helix, from the end up
    turns = Math.floor((start + length) / pitch) - 1;
    z = pitch * 0.6 - length;
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.47, 0, z - pitch*0.45], [d/2, 0, z], [core*0.47, 0, z + pitch*0.45], [core*0.47, 0, z - pitch*0.45]).tmp();
    bolt.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());
}

//// HOLE ////

// What to subtract from the wood: 1 mm (EU) or 1/16 inch (US) wider than the bolt. The square neck is pulled into the wood.
// A helper: hidden, no part of the model, and it comes along with it: post.subtract(bolt.hole)
wide = d + (us ? 25.4/16 : 1);
layer('hole').helper();
drill = polyline([0, 0, 0], [wide/2, 0, 0], [wide/2, 0, -length], [0, 0, -length], [0, 0, 0]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// Where place() puts it: bolt.place(beam.select('F||top'))
$anchor('entry', [0, 0, 0], { axis: '-z', default: true });
$anchor('head', [0, 0, top], { axis: 'z' });
$anchor('tip', [0, 0, -length], { axis: '-z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // the detail 'low' has no solid to draw: the sheet then shows the medium one
    solid = $DETAIL === 'low'
        ? outline.revolve(360, [0, 0, 0], [0, 0, 1], 16).tmp().union(box(d, d, neck + 1).moveZ(1 - (neck + 1)/2).tmp())
        : bolt;
    views = make.foldoutView(collection(solid), { views: ['front', 'right'], gap: head/2, featureAngle: 25, projectionLines: false });
    views.getAnnotations().forEach(dim => dim.roundDecimals = 1); // 2.5 and not 3
    return {
        views: views,
        iso: collection(solid).iso([-1, -1, 1], { dims: false, featureAngle: 25 }),
    };
});

docs.create('spec')
    .pipeline('spec')
    .page('spec').size('A4').orientation('landscape').padding('1cm')
    .titleblock({
        title: 'Carriage bolt',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, round head, square neck. Joins timber with a smooth outside.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

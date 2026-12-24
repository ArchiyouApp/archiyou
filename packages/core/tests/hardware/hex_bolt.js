// hex_bolt
// Hexagon head bolt with metric (EU) or unified coarse thread (US). Nut and washer are their own scripts.
// The head bears on z = 0, the bolt points down.

//// SIZES ////
// size: [diameter, head across flats, head height, thread pitch]

EU = { // mm, ISO 4014
    M6:  [6,  10, 4,    1],
    M8:  [8,  13, 5.3,  1.25],
    M10: [10, 16, 6.4,  1.5],
    M12: [12, 18, 7.5,  1.75],
    M16: [16, 24, 10,   2],
    M20: [20, 30, 12.5, 2.5],
};
US = { // inch, ASME B18.2.1
    '1/4':  [1/4,  7/16,  5/32,  1/20],
    '5/16': [5/16, 1/2,   13/64, 1/18],
    '3/8':  [3/8,  9/16,  15/64, 1/16],
    '1/2':  [1/2,  3/4,   5/16,  1/13],
    '5/8':  [5/8,  15/16, 25/64, 1/11],
    '3/4':  [3/4,  9/8,   15/32, 1/10],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: 'Diameter', order: 1, default: us ? '1/2' : 'M12', options: Object.keys(sizes) });

[d, flats, top, pitch] = sizes[$SIZE].map(v => v * unit);

// only lengths that go with the diameter: 2.5 to 20 times as long
lengths = (us ? [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10] : [20, 30, 40, 50, 60, 70, 80, 90, 100, 120, 140, 160, 180, 200, 240])
    .filter(v => v * unit >= 2.5 * d && v * unit <= 20 * d);

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: us ? 4 : 100, options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('M8x80', { LOCALE: 'EU', SIZE: 'M8', LENGTH: 80 });
$PARAMS.preset('M10x100', { LOCALE: 'EU', SIZE: 'M10', LENGTH: 100 });
$PARAMS.preset('M12x100', { LOCALE: 'EU', SIZE: 'M12', LENGTH: 100 });
$PARAMS.preset('M12x160', { LOCALE: 'EU', SIZE: 'M12', LENGTH: 160 });
$PARAMS.preset('M16x200', { LOCALE: 'EU', SIZE: 'M16', LENGTH: 200 });
$PARAMS.preset('1/4 x 2', { LOCALE: 'US', SIZE: '1/4', LENGTH: 2 });
$PARAMS.preset('3/8 x 4', { LOCALE: 'US', SIZE: '3/8', LENGTH: 4 });
$PARAMS.preset('1/2 x 4', { LOCALE: 'US', SIZE: '1/2', LENGTH: 4 });
$PARAMS.preset('1/2 x 6', { LOCALE: 'US', SIZE: '1/2', LENGTH: 6 });
$PARAMS.preset('5/8 x 8', { LOCALE: 'US', SIZE: '5/8', LENGTH: 8 });

//// SIZES IN MM ////

length = $LENGTH * unit;
corner = flats / Math.sqrt(3);                   // middle of the hexagon to a corner
core = d - 1.23 * pitch;                          // root of the thread
threaded = 2 * d + (us ? 6.35 : length > 125 ? 12 : 6); // length of the thread, by the standards
start = -Math.max(0, length - threaded);         // where it starts: a short bolt is threaded up to its head

//// BODY ////

layer('body').color('#b8bcc2');

hexagon = polyline([0, 60, 120, 180, 240, 300, 0]
    .map(a => [corner * Math.cos(a * Math.PI/180), corner * Math.sin(a * Math.PI/180), 0])).hide();

// half the outline of the shank, to turn around the z axis. It runs 1 mm into the head, to merge well
outline = polyline([0, 0, 1], [d/2, 0, 1], [d/2, 0, -length], [0, 0, -length], [0, 0, 1]).hide();

if ($DETAIL === 'low')
{
    hexagon.copy().show().name('head');
    hexagon.copy().show().moveZ(top).name('top');
    line([0, 0, top], [0, 0, -length]).name('shank');
}

if ($DETAIL === 'medium')
{
    bolt = hexagon.extrude(top, [0, 0, 1]);
    bolt.union(outline.revolve(360, [0, 0, 0], [0, 0, 1], 16).tmp());
}

if ($DETAIL === 'high')
{
    // the head, with its top corners turned off by a cone of 30 degrees
    bolt = hexagon.extrude(top, [0, 0, 1]);
    round = 0.47 * flats;
    drop = (corner * 1.02 - round) * Math.tan(Math.PI/6);
    bolt.intersect(polyline([0, 0, 0], [corner * 1.02, 0, 0], [corner * 1.02, 0, top - drop], [round, 0, top], [0, 0, top], [0, 0, 0])
        .revolve(360, [0, 0, 0], [0, 0, 1], 24).tmp());

    // the shank, with the root of the thread instead of its outside
    bolt.union(polyline([0, 0, 1], [d/2, 0, 1], [d/2, 0, start - 0.01], [core/2, 0, start - pitch/2], [core/2, 0, -length], [0, 0, -length], [0, 0, 1])
        .revolve(360, [0, 0, 0], [0, 0, 1], 24).tmp());

    // the thread: a tooth swept along a helix, from the end up
    turns = Math.floor((start + length) / pitch) - 1;
    z = pitch * 0.6 - length;
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.47, 0, z - pitch*0.45], [d/2, 0, z], [core*0.47, 0, z + pitch*0.45], [core*0.47, 0, z - pitch*0.45]).tmp();
    bolt.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());
}

//// HOLE ////

// What to subtract from the wood: 1 mm (EU) or 1/16 inch (US) wider than the bolt.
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
        ? hexagon.extrude(top, [0, 0, 1]).tmp().union(outline.revolve(360, [0, 0, 0], [0, 0, 1], 16).tmp())
        : bolt;
    views = make.foldoutView(collection(solid), { views: ['front', 'right'], gap: flats, featureAngle: 25, projectionLines: false });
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
        title: 'Hex bolt',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, hexagon head. Clamps timber and steel together with a nut and washers.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

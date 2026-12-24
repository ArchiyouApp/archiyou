// coach_screw
// Hexagon head wood screw: coach screw in mm (EU) or lag screw in inch (US).
// The head bears on z = 0, the screw points down.

//// SIZES ////
// size: [diameter, head across flats, head height, thread pitch]

EU = { // mm, DIN 571. Pitch as commonly made, not in that standard
    M6:  [6,  10, 4,   2.6],
    M8:  [8,  13, 5.5, 3.6],
    M10: [10, 17, 7,   4.5],
    M12: [12, 19, 8,   5],
    M16: [16, 24, 10,  6],
};
US = { // inch, ASME B18.2.1
    '1/4':  [1/4,  7/16,  11/64, 1/10],
    '5/16': [5/16, 1/2,   7/32,  1/9],
    '3/8':  [3/8,  9/16,  1/4,   1/7],
    '1/2':  [1/2,  3/4,   11/32, 1/6],
    '5/8':  [5/8,  15/16, 27/64, 1/5],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;

$PARAMS.define('SIZE', 'options', { label: 'Diameter', order: 1, default: us ? '3/8' : 'M10', options: Object.keys(sizes) });

unit = us ? 25.4 : 1; // the tables are in mm or inch
[d, flats, top, pitch] = sizes[$SIZE].map(v => v * unit);

// only lengths that go with the diameter: 4 to 20 times as long
lengths = (us ? [1.5, 2, 2.5, 3, 4, 5, 6, 8, 10] : [30, 40, 50, 60, 70, 80, 100, 120, 140, 160, 180, 200, 240])
    .filter(v => v * unit >= 4 * d && v * unit <= 20 * d);

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: us ? 4 : 100, options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('M8x60', { LOCALE: 'EU', SIZE: 'M8', LENGTH: 60 });
$PARAMS.preset('M8x80', { LOCALE: 'EU', SIZE: 'M8', LENGTH: 80 });
$PARAMS.preset('M10x80', { LOCALE: 'EU', SIZE: 'M10', LENGTH: 80 });
$PARAMS.preset('M10x100', { LOCALE: 'EU', SIZE: 'M10', LENGTH: 100 });
$PARAMS.preset('M12x120', { LOCALE: 'EU', SIZE: 'M12', LENGTH: 120 });
$PARAMS.preset('1/4 x 2', { LOCALE: 'US', SIZE: '1/4', LENGTH: 2 });
$PARAMS.preset('5/16 x 3', { LOCALE: 'US', SIZE: '5/16', LENGTH: 3 });
$PARAMS.preset('3/8 x 3', { LOCALE: 'US', SIZE: '3/8', LENGTH: 3 });
$PARAMS.preset('3/8 x 4', { LOCALE: 'US', SIZE: '3/8', LENGTH: 4 });
$PARAMS.preset('1/2 x 6', { LOCALE: 'US', SIZE: '1/2', LENGTH: 6 });

//// SIZES IN MM ////

length = $LENGTH * unit;
corner = flats / Math.sqrt(3);                       // middle of the hexagon to a corner
core = 0.72 * d;                                     // root of the thread, about 72% of the diameter
tip = d;                                             // length of the point
start = us ? -(length/2 - 12.7) : -0.4 * length;     // where the thread starts: 60% (EU), half + 1/2 inch (US)

//// BODY ////

layer('body').color('#b8bcc2');

hexagon = polyline([0, 60, 120, 180, 240, 300, 0]
    .map(a => [corner * Math.cos(a * Math.PI/180), corner * Math.sin(a * Math.PI/180), 0])).hide();

// half the outline of the shank, to turn around the z axis. It runs 1 mm into the head, to merge well
outline = polyline([0, 0, 1], [d/2, 0, 1], [d/2, 0, tip - length], [0, 0, -length], [0, 0, 1]).hide();

if ($DETAIL === 'low')
{
    hexagon.copy().show().name('head');
    hexagon.copy().show().moveZ(top).name('top');
    line([0, 0, top], [0, 0, -length]).name('shank');
}

if ($DETAIL === 'medium')
{
    screw = hexagon.extrude(top, [0, 0, 1]);
    screw.union(outline.revolve(360, [0, 0, 0], [0, 0, 1], 16).tmp());
}

if ($DETAIL === 'high')
{
    // the head, with its top corners turned off by a cone of 30 degrees
    screw = hexagon.extrude(top, [0, 0, 1]);
    round = 0.47 * flats;
    drop = (corner * 1.02 - round) * Math.tan(Math.PI/6);
    screw.intersect(polyline([0, 0, 0], [corner * 1.02, 0, 0], [corner * 1.02, 0, top - drop], [round, 0, top], [0, 0, top], [0, 0, 0])
        .revolve(360, [0, 0, 0], [0, 0, 1], 24).tmp());

    // the shank, with the root of the thread instead of its outside
    screw.union(polyline([0, 0, 1], [d/2, 0, 1], [d/2, 0, start], [core/2, 0, start - pitch/2], [core/2, 0, tip - length], [0, 0, -length], [0, 0, 1])
        .revolve(360, [0, 0, 0], [0, 0, 1], 24).tmp());

    // the thread: a tooth swept along a helix, from the point up
    turns = Math.floor((start - tip + length) / pitch) - 1;
    z = tip - length;
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.45, 0, z - pitch*0.25], [d/2, 0, z], [core*0.45, 0, z + pitch*0.25], [core*0.45, 0, z - pitch*0.25]).tmp();
    screw.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());
}

//// HOLE ////

// What to subtract from the wood: as wide as the shank along the smooth part, as the root along the thread.
// A helper: hidden, no part of the model, and it comes along with it: post.subtract(screw.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [d/2, 0, 0], [d/2, 0, start], [core/2, 0, start], [core/2, 0, -length], [0, 0, -length], [0, 0, 0]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// Where place() puts it: screw.place(beam.select('F||top'))
$anchor('entry', [0, 0, 0], { axis: '-z', default: true });
$anchor('head', [0, 0, top], { axis: 'z' });
$anchor('tip', [0, 0, -length], { axis: '-z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // the detail 'low' has no solid to draw: the sheet then shows the medium one
    solid = $DETAIL === 'low'
        ? hexagon.extrude(top, [0, 0, 1]).tmp().union(outline.revolve(360, [0, 0, 0], [0, 0, 1], 16).tmp())
        : screw;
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
        title: 'Coach screw',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, hexagon head. Fixes heavy timber and connectors; drill a pilot hole first.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

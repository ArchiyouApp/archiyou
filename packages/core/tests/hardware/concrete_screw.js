// concrete_screw
// Hexagon screw with a flange that cuts its own thread in a hole drilled in concrete or brick.
// The flange bears on z = 0, the screw points down.

//// SIZES ////
// size: [thread diameter, drill diameter, thread root, across flats, flange diameter, thickness of the flange, height of the head, pitch, [lengths]]
// Thickness, height and pitch are chosen, but for the two light US sizes (3/16 and 1/4)

EU = { // mm, by drill diameter
    6:  [7.45, 6,  5.55, 13, 16.5, 1.5, 6,    4.5, [50, 60, 80, 100, 120]],
    8:  [10.5, 8,  7.3,  13, 17.5, 2,   7.5,  6.3, [55, 70, 80, 100, 120, 140]],
    10: [12.7, 10, 9.15, 15, 20.5, 2.5, 9,    7.6, [60, 80, 100, 120, 140, 160]],
    14: [16.55, 14, 13,  21, 28,   3,   12.5, 9.9, [75, 100, 130, 150]],
};
US = { // inch, by thread diameter
    '3/16': [0.1875, 0.15625, 0.130, 0.25,   0.344,  0.031, 0.109, 1/16, [1.25, 1.75, 2.25, 2.75, 3.25]],
    '1/4':  [0.25,   0.1875,  0.165, 0.3125, 0.406,  0.031, 0.141, 1/15, [1.25, 1.75, 2.25, 2.75, 3.25, 4]],
    '3/8':  [0.375,  0.3125,  0.29,  0.5625, 0.8125, 0.08,  0.34,  0.25, [1.75, 2.5, 3, 4, 5]],
    '1/2':  [0.5,    0.4375,  0.40,  0.75,   1,      0.1,   0.45,  0.33, [3, 4, 5, 6]],
    '5/8':  [0.625,  0.5,     0.46,  0.8125, 1.1875, 0.12,  0.56,  0.4,  [3, 4, 5, 6]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Diameter (inch)' : 'Drill diameter (mm)', order: 1, default: us ? '1/4' : 8, options: us ? Object.keys(US) : [6, 8, 10, 14] });

lengths = sizes[$SIZE][8];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: lengths[2], options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('6x60', { LOCALE: 'EU', SIZE: 6, LENGTH: 60 });
$PARAMS.preset('8x80', { LOCALE: 'EU', SIZE: 8, LENGTH: 80 });
$PARAMS.preset('8x100', { LOCALE: 'EU', SIZE: 8, LENGTH: 100 });
$PARAMS.preset('10x100', { LOCALE: 'EU', SIZE: 10, LENGTH: 100 });
$PARAMS.preset('10x120', { LOCALE: 'EU', SIZE: 10, LENGTH: 120 });
$PARAMS.preset('3/16 x 1-3/4', { LOCALE: 'US', SIZE: '3/16', LENGTH: 1.75 });
$PARAMS.preset('1/4 x 2-1/4', { LOCALE: 'US', SIZE: '1/4', LENGTH: 2.25 });
$PARAMS.preset('1/4 x 2-3/4', { LOCALE: 'US', SIZE: '1/4', LENGTH: 2.75 });
$PARAMS.preset('3/8 x 3', { LOCALE: 'US', SIZE: '3/8', LENGTH: 3 });
$PARAMS.preset('1/2 x 4', { LOCALE: 'US', SIZE: '1/2', LENGTH: 4 });

//// SIZES IN MM ////

[d, bit, core, flats, flange, plate, top, pitch] = sizes[$SIZE].slice(0, 8).map(v => v * unit);
length = $LENGTH * unit;
corner = flats / Math.sqrt(3);                // middle of the hexagon to a corner
threaded = Math.min(0.85 * length, 10 * d);   // length of the thread (chosen)

//// BODY ////

layer('body').color('#b8bcc2');

high = $DETAIL === 'high';
out = high ? core/2 : d/2; // without the thread itself, the medium screw is as thick as the thread

// the flange and the shank in one outline, with a blunt end
screw = polyline([0, 0, plate], [flange/2, 0, plate], [flange/2, 0, 0], [core/2, 0, 0], [core/2, 0, threaded - length], [out, 0, threaded - length - 0.01],
    [out, 0, 0.2 * d - length], [0.3 * d, 0, -length], [0, 0, -length], [0, 0, plate])
    .revolve(360, [0, 0, 0], [0, 0, 1], 16);

// the hexagon, a little into the flange to merge well
hexagon = polyline([0, 60, 120, 180, 240, 300, 0]
    .map(a => [corner * Math.cos(a * Math.PI/180), corner * Math.sin(a * Math.PI/180), plate/2])).hide();
screw.union(hexagon.extrude(top - plate/2, [0, 0, 1]).tmp());

if (high)
{
    turns = Math.floor(threaded / pitch) - 1.5;
    z = pitch - length;
    // the thread: a tooth swept along a helix, from the point up
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.45, 0, z - pitch*0.3], [d/2, 0, z], [core*0.45, 0, z + pitch*0.3], [core*0.45, 0, z - pitch*0.3]).tmp();
    screw.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());
}

parts = collection(screw);

if ($DETAIL === 'low')
{
    parts.hide();
    circle(flange/2).name('flange');
    hexagon.copy().show().moveZ(top - plate/2).name('head');
    line([0, 0, top], [0, 0, -length]).name('shank');
}

//// HOLE ////

// The hole to drill in the concrete, deeper than the screw by its diameter to leave room for dust.
// A helper: hidden, no part of the model, and it comes along with it: wall.subtract(screw.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [bit/2, 0, 0], [bit/2, 0, -length - d], [0, 0, -length - d], [0, 0, 0]); // half its outline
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
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: flange, featureAngle: 25, projectionLines: false });
    views.getAnnotations().forEach(dim => dim.roundDecimals = 1); // 2.5 and not 3
    return {
        views: views,
        iso: solids.iso([-1, -1, 1], { dims: false, featureAngle: 25 }),
    };
});

docs.create('spec')
    .pipeline('spec')
    .page('spec').size('A4').orientation('landscape').padding('1cm')
    .titleblock({
        title: 'Concrete screw',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, hexagon flange head${us ? '' : ', by drill diameter'}. Fixes timber and steel to concrete without a plug.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

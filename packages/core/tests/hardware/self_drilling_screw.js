// self_drilling_screw
// Hexagon screw with a washer in one piece with its head, and a drill as its point: for metal sheets on steel or timber.
// The washer bears on z = 0, the screw points down.

//// SIZES ////
// size: [thread diameter, across flats, washer diameter, height of the head with washer, thickness of the washer, pitch, drill diameter, length of the drill, [lengths]]

EU = { // mm, DIN 7504 K. Length of the drill derived from the length of the thread
    'ST4.2': [4.2, 7,  8.5,  4.1, 0.9, 1.4, 3.6, 5.9, [13, 16, 19, 25, 32, 38]],
    'ST4.8': [4.8, 8,  10.2, 4.3, 0.9, 1.6, 4.1, 7.1, [16, 19, 25, 32, 38, 50]],
    'ST5.5': [5.5, 8,  10.5, 5.3, 1,   1.8, 4.8, 7.4, [19, 25, 32, 38, 50]],
    'ST6.3': [6.3, 10, 12.8, 6.3, 1,   1.8, 5.8, 8.4, [19, 25, 32, 38, 50]],
};
US = { // inch, ASTM C1513. Diameter of the drill (0.85) and its length (1.35 times the diameter) are chosen
    '#8-18':  [0.163, 0.25,   0.335, 0.103, 0.025, 1/18, 0.139, 0.21, [0.5, 0.75, 1, 1.25, 1.5]],
    '#10-16': [0.186, 0.3125, 0.399, 0.113, 0.025, 1/16, 0.158, 0.25, [0.5, 0.75, 1, 1.25, 1.5]],
    '#12-14': [0.212, 0.3125, 0.415, 0.147, 0.031, 1/14, 0.180, 0.29, [0.75, 1, 1.5, 2, 3]],
    '1/4-14': [0.246, 0.375,  0.5,   0.181, 0.04,  1/14, 0.209, 0.34, [0.75, 1, 1.5, 2, 3]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: 'Diameter', order: 1, default: us ? '#10-16' : 'ST5.5', options: Object.keys(sizes) });

lengths = sizes[$SIZE][8];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: lengths[2], options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('ST4.2x16', { LOCALE: 'EU', SIZE: 'ST4.2', LENGTH: 16 });
$PARAMS.preset('ST4.8x19', { LOCALE: 'EU', SIZE: 'ST4.8', LENGTH: 19 });
$PARAMS.preset('ST4.8x25', { LOCALE: 'EU', SIZE: 'ST4.8', LENGTH: 25 });
$PARAMS.preset('ST5.5x25', { LOCALE: 'EU', SIZE: 'ST5.5', LENGTH: 25 });
$PARAMS.preset('ST6.3x32', { LOCALE: 'EU', SIZE: 'ST6.3', LENGTH: 32 });
$PARAMS.preset('#8 x 3/4', { LOCALE: 'US', SIZE: '#8-18', LENGTH: 0.75 });
$PARAMS.preset('#10 x 3/4', { LOCALE: 'US', SIZE: '#10-16', LENGTH: 0.75 });
$PARAMS.preset('#10 x 1', { LOCALE: 'US', SIZE: '#10-16', LENGTH: 1 });
$PARAMS.preset('#12 x 1-1/2', { LOCALE: 'US', SIZE: '#12-14', LENGTH: 1.5 });
$PARAMS.preset('1/4 x 1', { LOCALE: 'US', SIZE: '1/4-14', LENGTH: 1 });

//// SIZES IN MM ////

[d, flats, washer, top, plate, pitch, bit, drillLength] = sizes[$SIZE].slice(0, 8).map(v => v * unit);
length = $LENGTH * unit;
corner = flats / Math.sqrt(3);  // middle of the hexagon to a corner
core = 0.75 * d;                // root of the thread (chosen)
start = drillLength - length;   // the thread ends above the drill

//// BODY ////

layer('body').color('#b8bcc2');

high = $DETAIL === 'high';
out = high ? core/2 : d/2; // without the thread itself, the medium screw is as thick as the thread

// the washer, the shank and the drill in one outline, to turn around the z axis
screw = polyline([0, 0, plate], [washer/2, 0, plate], [washer/2, 0, 0], [out, 0, 0], [out, 0, start], [bit/2, 0, start - 0.01],
    [bit/2, 0, bit * 0.3 - length], [0, 0, -length], [0, 0, plate])
    .revolve(360, [0, 0, 0], [0, 0, 1], 16);

// the hexagon, a little into the washer to merge well
hexagon = polyline([0, 60, 120, 180, 240, 300, 0]
    .map(a => [corner * Math.cos(a * Math.PI/180), corner * Math.sin(a * Math.PI/180), plate/2])).hide();
screw.union(hexagon.extrude(top - plate/2, [0, 0, 1]).tmp());

if (high)
{
    turns = Math.floor(-start / pitch) - 0.6;
    z = start + pitch * 0.3;
    // the thread: a tooth swept along a helix, from the point up
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.45, 0, z - pitch*0.3], [d/2, 0, z], [core*0.45, 0, z + pitch*0.3], [core*0.45, 0, z - pitch*0.3]).tmp();
    screw.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());

    // the two flutes of the drill: a corner taken out on both sides
    screw.subtract(boxBetween([0.05 * bit, 0.05 * bit, -length - 1], [bit, bit, start - 0.1 * bit]).tmp());
    screw.subtract(boxBetween([-bit, -bit, -length - 1], [-0.05 * bit, -0.05 * bit, start - 0.1 * bit]).tmp());
}

parts = collection(screw);

if ($DETAIL === 'low')
{
    parts.hide();
    circle(washer/2).name('washer');
    hexagon.copy().show().moveZ(top - plate/2).name('head');
    line([0, 0, top], [0, 0, -length]).name('shank');
}

//// HOLE ////

// The screw drills its own hole. This one is what the drill takes away.
// A helper: hidden, no part of the model, and it comes along with it: sheet.subtract(screw.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [bit/2, 0, 0], [bit/2, 0, -length], [0, 0, -length], [0, 0, 0]); // half its outline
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
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: washer, featureAngle: 25, projectionLines: false });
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
        title: 'Self-drilling screw',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, hexagon washer head, drill point. Fixes metal sheets without drilling first.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

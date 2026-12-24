// wood_screw
// Countersunk wood screw: chipboard screw in mm (EU) or wood screw by gauge and inch (US).
// The top of the head is at z = 0, the screw points down.

//// SIZES ////
// size: [thread diameter, head diameter, thread root diameter, pitch]

EU = { // mm, DIN 7505 type B
    3:   [3,   6,  1.9, 1.35],
    3.5: [3.5, 7,  2.2, 1.6],
    4:   [4,   8,  2.5, 1.8],
    4.5: [4.5, 9,  2.7, 2],
    5:   [5,   10, 3,   2.2],
    6:   [6,   12, 3.7, 2.6],
};
US = { // inch, ASME B18.6.1
    '#6':  [0.138, 0.262, 0.094, 1/18],
    '#8':  [0.164, 0.312, 0.112, 1/15],
    '#10': [0.190, 0.362, 0.130, 1/13],
    '#12': [0.216, 0.414, 0.148, 1/11],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? ['#6', '#8', '#10', '#12'] : [3, 3.5, 4, 4.5, 5, 6];

$PARAMS.define('SIZE', 'options', { label: us ? 'Gauge' : 'Diameter (mm)', order: 1, default: us ? '#8' : 5, options: sizes });

unit = us ? 25.4 : 1; // the tables are in mm or inch
[d, head, core, pitch] = (us ? US : EU)[$SIZE].map(v => v * unit);

// only lengths that go with the diameter: 4 to 20 times as long
lengths = (us ? [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4] : [16, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 120])
    .filter(v => v * unit >= 4 * d && v * unit <= 20 * d);

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: us ? 2 : 60, options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('4x40', { LOCALE: 'EU', SIZE: 4, LENGTH: 40 });
$PARAMS.preset('4.5x50', { LOCALE: 'EU', SIZE: 4.5, LENGTH: 50 });
$PARAMS.preset('5x60', { LOCALE: 'EU', SIZE: 5, LENGTH: 60 });
$PARAMS.preset('5x80', { LOCALE: 'EU', SIZE: 5, LENGTH: 80 });
$PARAMS.preset('6x100', { LOCALE: 'EU', SIZE: 6, LENGTH: 100 });
$PARAMS.preset('#6 x 1-1/4', { LOCALE: 'US', SIZE: '#6', LENGTH: 1.25 });
$PARAMS.preset('#8 x 1-1/4', { LOCALE: 'US', SIZE: '#8', LENGTH: 1.25 });
$PARAMS.preset('#8 x 2', { LOCALE: 'US', SIZE: '#8', LENGTH: 2 });
$PARAMS.preset('#8 x 2-1/2', { LOCALE: 'US', SIZE: '#8', LENGTH: 2.5 });
$PARAMS.preset('#10 x 3', { LOCALE: 'US', SIZE: '#10', LENGTH: 3 });

//// SIZES IN MM ////

length = $LENGTH * unit;

neck = (d + core) / 2;          // the smooth part under the head is thinner than the thread
sink = (head - neck) / 2;       // height of the countersunk head, at 45 degrees
tip = Math.min(1.5 * d, 0.2 * length); // length of the point
start = -0.4 * length;          // the thread covers the lower 60%

//// BODY ////

layer('body').color('#b8bcc2');

// half the outline, to turn around the z axis
outline = polyline(
    [0, 0, 0], [head/2, 0, 0], [neck/2, 0, -sink], [neck/2, 0, start], [d/2, 0, start],
    [d/2, 0, tip - length], [0, 0, -length], [0, 0, 0]).hide();

if ($DETAIL === 'low')
{
    circle(head/2).name('head');
    line([0, 0, 0], [0, 0, -length]).name('shank');
}

if ($DETAIL === 'medium')
{
    screw = outline.revolve(360, [0, 0, 0], [0, 0, 1], 16);
}

if ($DETAIL === 'high')
{
    // the same outline, with the root of the thread instead of its outside
    screw = polyline(
        [0, 0, 0], [head/2, 0, 0], [neck/2, 0, -sink], [neck/2, 0, start], [core/2, 0, start - pitch],
        [core/2, 0, tip - length], [0, 0, -length], [0, 0, 0])
        .revolve(360, [0, 0, 0], [0, 0, 1], 24);

    // the thread: a tooth swept along a helix, from the point up
    turns = Math.floor((start - tip + length) / pitch) - 1;
    z = tip - length;
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.45, 0, z - pitch*0.3], [d/2, 0, z], [core*0.45, 0, z + pitch*0.3], [core*0.45, 0, z - pitch*0.3]).tmp();
    screw.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());

    // cross recess in the head
    slot = box(head * 0.55, head * 0.12, sink * 1.6).tmp();
    screw.subtract(slot).subtract(slot.copy().rotateZ(90).tmp());
}

//// HOLE ////

// What to subtract from the wood: a pilot hole with a countersink.
// A helper: hidden, no part of the model, and it comes along with it: post.subtract(screw.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [head/2, 0, 0], [core/2, 0, -(head - core)/2], [core/2, 0, -length], [0, 0, -length], [0, 0, 0]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// Where place() puts it: screw.place(beam.select('F||top'))
$anchor('entry', [0, 0, 0], { axis: '-z', default: true });
$anchor('head', [0, 0, 0], { axis: 'z' });
$anchor('tip', [0, 0, -length], { axis: '-z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // the detail 'low' has no solid to draw: the sheet then shows the medium one
    solid = $DETAIL === 'low' ? outline.revolve(360, [0, 0, 0], [0, 0, 1], 16).tmp() : screw;
    views = make.foldoutView(collection(solid), { views: ['front', 'right'], gap: head, featureAngle: 25, projectionLines: false });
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
        title: 'Wood screw',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, countersunk, partly threaded. Joins wood and boards.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

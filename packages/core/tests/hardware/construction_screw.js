// construction_screw
// Long timber screw with a wide head like a washer, that pulls two beams together without drilling first.
// The head bears on z = 0, the screw points down.

//// SIZES ////
// size: [thread diameter, head diameter, thickness of its edge, height of the head, diameter under the head, shank, thread root, pitch, [lengths], [length of the thread, by length]]

EU = { // mm, EN 14592
    6:  [6,  14, 1.1, 2.75, 7.8,  4.4, 4.05, 4.8, [60, 80, 100, 120, 160, 200],       [40, 48, 70, 70, 70, 70]],
    8:  [8,  22, 1.8, 3.4,  10,   5.8, 5.35, 5.7, [80, 100, 120, 160, 200, 240, 300], [48, 60, 80, 80, 100, 100, 100]],
    10: [10, 25, 2,   4,    11.7, 7,   6.25, 6.6, [100, 120, 160, 200, 240, 300],     [60, 80, 80, 100, 100, 100]],
};
US = { // inch. The thread is thinner than the size says. Thickness of the edge chosen: half of the head
    '1/4':  [0.236, 0.533, 0.055, 0.110, 0.244, 0.169, 0.152, 1/7, [2.5, 3.125, 3.5],         [1.5, 2, 2.375]],
    '5/16': [0.276, 0.620, 0.079, 0.157, 0.301, 0.195, 0.167, 1/7, [2.5, 3.125, 4, 5.125, 6], [1.5, 2, 2.5, 3.375, 3.875]],
    '3/8':  [0.313, 0.689, 0.090, 0.181, 0.364, 0.219, 0.191, 1/7, [4, 6, 8, 10, 12],         [2.5, 3.875, 4.375, 5, 5.875]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Diameter (inch)' : 'Diameter (mm)', order: 1, default: us ? '5/16' : 8, options: us ? ['1/4', '5/16', '3/8'] : [6, 8, 10] });

lengths = sizes[$SIZE][8];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: lengths[2], options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('6x100', { LOCALE: 'EU', SIZE: 6, LENGTH: 100 });
$PARAMS.preset('8x120', { LOCALE: 'EU', SIZE: 8, LENGTH: 120 });
$PARAMS.preset('8x160', { LOCALE: 'EU', SIZE: 8, LENGTH: 160 });
$PARAMS.preset('8x200', { LOCALE: 'EU', SIZE: 8, LENGTH: 200 });
$PARAMS.preset('10x200', { LOCALE: 'EU', SIZE: 10, LENGTH: 200 });
$PARAMS.preset('1/4 x 3-1/2', { LOCALE: 'US', SIZE: '1/4', LENGTH: 3.5 });
$PARAMS.preset('5/16 x 4', { LOCALE: 'US', SIZE: '5/16', LENGTH: 4 });
$PARAMS.preset('5/16 x 6', { LOCALE: 'US', SIZE: '5/16', LENGTH: 6 });
$PARAMS.preset('3/8 x 8', { LOCALE: 'US', SIZE: '3/8', LENGTH: 8 });

//// SIZES IN MM ////

[d, head, edge, top, collar, shank, core, pitch] = sizes[$SIZE].slice(0, 8).map(v => v * unit);
length = $LENGTH * unit;
threaded = sizes[$SIZE][9][lengths.indexOf($LENGTH)] * unit;
start = threaded - length;   // where the thread starts
tip = 1.8 * d;               // length of the point

//// BODY ////

layer('body').color('#b8bcc2');

high = $DETAIL === 'high';
out = high ? core/2 : d/2; // without the thread itself, the medium screw is as thick as the thread

// Under the head the screw is thicker: a cone of 60 degrees (EU) or a short cylinder (US)
under = us ? [[collar/2, 0, 0], [collar/2, 0, -0.75 * d], [shank/2, 0, -0.75 * d - 0.01]] : [[collar/2, 0, 0], [shank/2, 0, -0.866 * (collar - shank)]];

screw = polyline([[0, 0, top], [0.35 * head, 0, top], [0.4 * head, 0, edge], [head/2, 0, edge], [head/2, 0, 0]]
    .concat(under, [[shank/2, 0, start], [out, 0, start - 0.01], [out, 0, tip - length], [0, 0, -length], [0, 0, top]]))
    .revolve(360, [0, 0, 0], [0, 0, 1], 16);

if (high)
{
    turns = Math.floor((threaded - tip) / pitch) - 0.5;
    z = tip - length;
    // the thread: a tooth swept along a helix, from the point up
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.45, 0, z - pitch*0.3], [d/2, 0, z], [core*0.45, 0, z + pitch*0.3], [core*0.45, 0, z - pitch*0.3]).tmp();
    screw.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());

    // star recess in the head: the corners of a star, stretched
    recess = 0.9 * d; // from corner to corner
    star = polyline(Array(13).fill(0).map((v, i) => [(i % 2 ? 0.34 : 0.5) * recess * Math.cos(i * Math.PI/6), (i % 2 ? 0.34 : 0.5) * recess * Math.sin(i * Math.PI/6), 0.2 * top])).tmp();
    screw.subtract(star.extrude(top, [0, 0, 1]).tmp());
}

parts = collection(screw);

if ($DETAIL === 'low')
{
    parts.hide();
    circle(head/2).name('head');
    line([0, 0, top], [0, 0, -length]).name('shank');
}

//// HOLE ////

// What to subtract from the wood: a pilot hole as wide as the shank along the smooth part, as the root along the thread.
// A helper: hidden, no part of the model, and it comes along with it: beam.subtract(screw.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [collar/2, 0, 0], [shank/2, 0, -0.866 * (collar - shank)], [shank/2, 0, start], [core/2, 0, start], [core/2, 0, -length], [0, 0, -length], [0, 0, 0]); // half its outline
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
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: head, featureAngle: 25, projectionLines: false });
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
        title: 'Timber screw',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, wide washer head, star recess. Joins beams and rafters without drilling first.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

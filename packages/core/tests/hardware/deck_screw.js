// deck_screw
// Countersunk screw for decking boards, in stainless or coated steel, with a star recess. The shank turns freely in the board.
// The top of the head is at z = 0, the screw points down.

//// SIZES ////
// size: [thread diameter, head diameter, thread root diameter, shank diameter, pitch, [lengths], [length of the thread, by length]]

EU = { // mm. Pitch, and most lengths of the thread, are chosen: 0.6 times the length
    4.5: [4.5, 8,   2.9, 3.3, 2.4, [50, 57, 63],     [30, 34, 38]],
    5:   [5,   8.2, 3.5, 4.2, 2.6, [50, 60, 70, 80], [30, 36, 42, 48]],
};
US = { // inch, measured without coating
    '#8':  [0.163, 0.305, 0.100, 0.115, 1/11,  [1.625, 2, 2.5], [0.7, 1.24, 1.34]],
    '#9':  [0.180, 0.340, 0.115, 0.125, 1/9.5, [2, 2.5, 3.25],  [1.28, 1.655, 1.81]],
    '#10': [0.200, 0.390, 0.125, 0.142, 1/8.5, [2, 2.5, 3, 3.5], [1.25, 1.6, 1.6, 2.375]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Gauge' : 'Diameter (mm)', order: 1, default: us ? '#9' : 5, options: us ? ['#8', '#9', '#10'] : [4.5, 5] });

lengths = sizes[$SIZE][5];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: lengths[1], options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('4.5x50', { LOCALE: 'EU', SIZE: 4.5, LENGTH: 50 });
$PARAMS.preset('4.5x57', { LOCALE: 'EU', SIZE: 4.5, LENGTH: 57 });
$PARAMS.preset('5x60', { LOCALE: 'EU', SIZE: 5, LENGTH: 60 });
$PARAMS.preset('5x70', { LOCALE: 'EU', SIZE: 5, LENGTH: 70 });
$PARAMS.preset('#8 x 2', { LOCALE: 'US', SIZE: '#8', LENGTH: 2 });
$PARAMS.preset('#9 x 2-1/2', { LOCALE: 'US', SIZE: '#9', LENGTH: 2.5 });
$PARAMS.preset('#10 x 2-1/2', { LOCALE: 'US', SIZE: '#10', LENGTH: 2.5 });
$PARAMS.preset('#10 x 3', { LOCALE: 'US', SIZE: '#10', LENGTH: 3 });
$PARAMS.preset('#10 x 3-1/2', { LOCALE: 'US', SIZE: '#10', LENGTH: 3.5 });

//// SIZES IN MM ////

[d, head, core, shank, pitch] = sizes[$SIZE].slice(0, 5).map(v => v * unit);
length = $LENGTH * unit;
threaded = sizes[$SIZE][6][lengths.indexOf($LENGTH)] * unit;
start = threaded - length;     // where the thread starts
sink = (head - shank) / 2;     // height of the countersunk head, at 45 degrees
tip = 1.5 * d;                 // length of the point

//// BODY ////

layer('body').color('#b8bcc2');

high = $DETAIL === 'high';
out = high ? core/2 : d/2; // without the thread itself, the medium screw is as thick as the thread

screw = polyline([0, 0, 0], [head/2, 0, 0], [shank/2, 0, -sink], [shank/2, 0, start], [out, 0, start - 0.01],
    [out, 0, tip - length], [0, 0, -length], [0, 0, 0])
    .revolve(360, [0, 0, 0], [0, 0, 1], 16);

if (high)
{
    turns = Math.floor((threaded - tip) / pitch) - 0.6;
    z = tip - length;
    // the thread: a tooth swept along a helix, from the point up
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.45, 0, z - pitch*0.3], [d/2, 0, z], [core*0.45, 0, z + pitch*0.3], [core*0.45, 0, z - pitch*0.3]).tmp();
    screw.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());

    // star recess in the head: the corners of a star, stretched
    recess = head/2; // from corner to corner
    star = polyline(Array(13).fill(0).map((v, i) => [(i % 2 ? 0.34 : 0.5) * recess * Math.cos(i * Math.PI/6), (i % 2 ? 0.34 : 0.5) * recess * Math.sin(i * Math.PI/6), -0.8 * sink])).tmp();
    screw.subtract(star.extrude(sink, [0, 0, 1]).tmp());
}

parts = collection(screw);

if ($DETAIL === 'low')
{
    parts.hide();
    circle(head/2).name('head');
    line([0, 0, 0], [0, 0, -length]).name('shank');
}

//// HOLE ////

// What to subtract from the wood: a pilot hole with a countersink, as wide as the shank along the smooth part.
// A helper: hidden, no part of the model, and it comes along with it: deck.subtract(screw.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [head/2, 0, 0], [shank/2, 0, -sink], [shank/2, 0, start], [core/2, 0, start], [core/2, 0, -length], [0, 0, -length], [0, 0, 0]); // half its outline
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
        title: 'Deck screw',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, countersunk, star recess. Fixes decking boards to joists.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

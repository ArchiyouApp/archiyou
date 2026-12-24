// drywall_screw
// Screw for plasterboard, with a bugle head: a trumpet shape that presses into the board without tearing the paper.
// The top of the head is at z = 0, the screw points down. Coarse thread, for timber studs.

//// SIZES ////
// size: [thread diameter, head diameter, thread root diameter, pitch, [lengths]]

EU = { // mm, EN 14566. Head, root and pitch are not in the data sheets: those of the US screw
    3.5: [3.5, 8.2, 2.3, 2.8, [25, 35, 45, 55]],
    3.9: [3.9, 8.2, 2.4, 2.8, [25, 30, 35, 45, 55]],
    4.2: [4.2, 8.2, 2.8, 2.8, [65, 75]],
    4.8: [4.8, 8.2, 3.2, 2.8, [90, 100, 120]],
};
US = { // inch, ASTM C1002 type W, middle of the tolerances
    '#6': [0.151, 0.323, 0.091, 1/9, [1, 1.25, 1.625, 2]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Gauge' : 'Diameter (mm)', order: 1, default: us ? '#6' : 3.5, options: us ? ['#6'] : [3.5, 3.9, 4.2, 4.8] });

lengths = sizes[$SIZE][4];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: lengths[1], options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('3.5x25', { LOCALE: 'EU', SIZE: 3.5, LENGTH: 25 });
$PARAMS.preset('3.5x35', { LOCALE: 'EU', SIZE: 3.5, LENGTH: 35 });
$PARAMS.preset('3.5x45', { LOCALE: 'EU', SIZE: 3.5, LENGTH: 45 });
$PARAMS.preset('3.9x55', { LOCALE: 'EU', SIZE: 3.9, LENGTH: 55 });
$PARAMS.preset('#6 x 1-1/4', { LOCALE: 'US', SIZE: '#6', LENGTH: 1.25 });
$PARAMS.preset('#6 x 1-5/8', { LOCALE: 'US', SIZE: '#6', LENGTH: 1.625 });
$PARAMS.preset('#6 x 2', { LOCALE: 'US', SIZE: '#6', LENGTH: 2 });

//// SIZES IN MM ////

[d, head, core, pitch] = sizes[$SIZE].slice(0, 4).map(v => v * unit);
length = $LENGTH * unit;
rim = 0.06 * head;    // edge of the head
sink = 0.6 * head;    // height of the head
tip = 2 * d;          // length of the sharp point

//// BODY ////

layer('body').color('#3d4045');

// the outline of the head: a hollow curve from the rim down to the root of the thread
bugle = [0, 0.25, 0.5, 0.75, 1].map(t => [core/2 + (head - core)/2 * (1 - t) ** 2, 0, -rim - t * (sink - rim)]);
high = $DETAIL === 'high';
out = high ? core/2 : d/2; // without the thread itself, the medium screw is as thick as the thread

screw = polyline([[0, 0, 0], [head/2, 0, 0]].concat(bugle, [[out, 0, -sink - 0.01], [out, 0, tip - length], [0, 0, -length], [0, 0, 0]]))
    .revolve(360, [0, 0, 0], [0, 0, 1], 16);

if (high)
{
    turns = Math.floor((length - sink - tip) / pitch) - 0.5;
    z = tip - length;
    // the thread: a tooth swept along a helix, from the point up
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.45, 0, z - pitch*0.3], [d/2, 0, z], [core*0.45, 0, z + pitch*0.3], [core*0.45, 0, z - pitch*0.3]).tmp();
    screw.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());

    // cross recess in the head
    slot = box(head * 0.55, head * 0.12, sink * 0.9).tmp();
    screw.subtract(slot).subtract(slot.copy().rotateZ(90).tmp());
}

parts = collection(screw);

if ($DETAIL === 'low')
{
    parts.hide();
    circle(head/2).name('head');
    line([0, 0, 0], [0, 0, -length]).name('shank');
}

//// HOLE ////

// The screw needs no drilled hole. This one has the size of its root and head, to keep it apart from the board in a model.
// A helper: hidden, no part of the model, and it comes along with it: board.subtract(screw.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [head/2, 0, 0], [core/2, 0, -sink], [core/2, 0, -length], [0, 0, -length], [0, 0, 0]); // half its outline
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
        title: 'Drywall screw',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, bugle head, coarse thread. Fixes plasterboard to timber studs.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

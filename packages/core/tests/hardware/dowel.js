// dowel
// Round beech pin with grooves, that joins two panels or rails with glue: half of it in each.
// The joint is at z = 0, the dowel stands half above and half below it.

//// SIZES ////
// size: [diameter, length, length of the chamfer, number of grooves, glue room at each end]
// Grooves scaled from the 20 of the 8 mm one, their depth is chosen: 0.05 times the diameter

EU = { // mm, DIN 68150
    '6x30':  [6,  30, 1.2, 16, 1],
    '6x35':  [6,  35, 1.2, 16, 1],
    '8x30':  [8,  30, 1.6, 20, 1],
    '8x35':  [8,  35, 1.6, 20, 1],
    '8x40':  [8,  40, 1.6, 20, 1],
    '10x40': [10, 40, 2,   24, 1],
};
US = { // inch
    '1/4 x 1-1/2':  [0.25,   1.5, 0.05,  16, 0.0625],
    '5/16 x 1-1/2': [0.3125, 1.5, 0.063, 20, 0.0625],
    '3/8 x 1-1/2':  [0.375,  1.5, 0.075, 24, 0.0625],
    '3/8 x 2':      [0.375,  2,   0.075, 24, 0.0625],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Size (inch)' : 'Size (mm)', order: 1, default: us ? '5/16 x 1-1/2' : '8x35', options: Object.keys(sizes) });
$PARAMS.define('DEPTH', 'number', { label: us ? 'Depth in the first part (inch)' : 'Depth in the first part (mm)', order: 2, default: us ? 0.75 : sizes[$SIZE][1] / 2, min: us ? 0.375 : 8, max: us ? 1 : 25, step: us ? 0.125 : 0.5 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('6x30', { LOCALE: 'EU', SIZE: '6x30', DEPTH: 15 });
$PARAMS.preset('8x30', { LOCALE: 'EU', SIZE: '8x30', DEPTH: 10 });
$PARAMS.preset('8x35', { LOCALE: 'EU', SIZE: '8x35', DEPTH: 11 });
$PARAMS.preset('8x40', { LOCALE: 'EU', SIZE: '8x40', DEPTH: 20 });
$PARAMS.preset('10x40', { LOCALE: 'EU', SIZE: '10x40', DEPTH: 20 });
$PARAMS.preset('1/4 x 1-1/2', { LOCALE: 'US', SIZE: '1/4 x 1-1/2', DEPTH: 0.5 });
$PARAMS.preset('5/16 x 1-1/2', { LOCALE: 'US', SIZE: '5/16 x 1-1/2', DEPTH: 0.5 });
$PARAMS.preset('3/8 x 1-1/2', { LOCALE: 'US', SIZE: '3/8 x 1-1/2', DEPTH: 0.75 });
$PARAMS.preset('3/8 x 2', { LOCALE: 'US', SIZE: '3/8 x 2', DEPTH: 1 });

//// SIZES IN MM ////

[d, length, chamfer] = sizes[$SIZE].slice(0, 3).map(v => v * unit);
grooves = sizes[$SIZE][3];
room = sizes[$SIZE][4] * unit;
depth = $DEPTH * unit;
top = length - depth;

//// BODY ////

layer('body').color('#d9b98a');

if ($DETAIL === 'high')
{
    // the section with its grooves: a point on the outside and one inside, in turns, as many as there are grooves
    section = Array(2 * grooves + 1).fill(0).map((v, i) => [(i % 2 ? 0.45 : 0.5) * d * Math.cos(i * Math.PI / grooves), (i % 2 ? 0.45 : 0.5) * d * Math.sin(i * Math.PI / grooves), -depth]);
    dowel = polyline(section).hide().extrude(length, [0, 0, 1]).show();
    // the chamfers: what lies inside a pin with cones at its ends, a little wider than the dowel along the middle
    wide = d/2 + 0.1;
    dowel.intersect(polyline([0, 0, top], [d/2 - 0.58 * chamfer, 0, top], [wide, 0, top - chamfer - 0.17], [wide, 0, chamfer + 0.17 - depth], [d/2 - 0.58 * chamfer, 0, -depth], [0, 0, -depth], [0, 0, top])
        .tmp().revolve(360, [0, 0, 0], [0, 0, 1], 24).tmp());
}
else
{
    dowel = polyline([0, 0, top], [d/2 - 0.58 * chamfer, 0, top], [d/2, 0, top - chamfer], [d/2, 0, chamfer - depth], [d/2 - 0.58 * chamfer, 0, -depth], [0, 0, -depth], [0, 0, top])
        .revolve(360, [0, 0, 0], [0, 0, 1], 16);
}

parts = collection(dowel);

if ($DETAIL === 'low')
{
    parts.hide();
    circle(d/2).name('joint');
    line([0, 0, top], [0, 0, -depth]).name('pin');
}

//// HOLE ////

// The hole through the joint, in both parts, with some room for the glue at each end.
// A helper: hidden, no part of the model, and it comes along with it: panel.subtract(dowel.hole)
layer('hole').helper();
drill = polyline([0, 0, top + room], [d/2, 0, top + room], [d/2, 0, -depth - room], [0, 0, -depth - room], [0, 0, top + room]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// Where place() puts it: on the face of the first part. The second part comes on 'joint'
$anchor('entry', [0, 0, 0], { axis: '-z', default: true });
$anchor('joint', [0, 0, 0], { axis: 'z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: 2 * d, featureAngle: 25, projectionLines: false });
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
        title: 'Dowel',
        description: `${$SIZE} ${us ? 'in' : 'mm'}, beech with ${grooves} grooves. Joins panels and rails with glue, drill ${us ? $SIZE.split(' ')[0] + ' in' : d + ' mm'}.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

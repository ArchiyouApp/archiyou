// finish_nail
// Thin nail with a small head that disappears in the wood: brad (18 gauge) and finish nail (16 and 15 gauge).
// The top of the head is at z = 0, the nail points down.

//// SIZES ////
// size: [width of the wire, its thickness, width of the head, thickness of the head, [lengths]]
// 18 and 16 gauge are flat wire, 15 gauge is round. Thickness of the heads and all of 16 gauge but its lengths are chosen

EU = { // mm
    '18 ga': [1.25, 1.05, 2,   0.8, [15, 25, 30, 32, 45, 50]],
    '16 ga': [1.6,  1.4,  2.8, 1,   [25, 32, 38, 50, 64]],
    '15 ga': [1.8,  1.8,  3.2, 1.2, [32, 50, 64]],
};
US = { // inch, ASTM F1667
    '18 ga': [0.049, 0.041, 0.079, 0.031, [0.625, 1, 1.25, 1.5, 2]],
    '16 ga': [0.063, 0.055, 0.110, 0.039, [1, 1.5, 2, 2.5]],
    '15 ga': [0.072, 0.072, 0.126, 0.047, [1.25, 1.5, 2, 2.5]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: 'Gauge', order: 1, default: '16 ga', options: Object.keys(sizes) });

lengths = sizes[$SIZE][4];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: lengths[2], options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('18 ga x 25', { LOCALE: 'EU', SIZE: '18 ga', LENGTH: 25 });
$PARAMS.preset('18 ga x 32', { LOCALE: 'EU', SIZE: '18 ga', LENGTH: 32 });
$PARAMS.preset('16 ga x 38', { LOCALE: 'EU', SIZE: '16 ga', LENGTH: 38 });
$PARAMS.preset('16 ga x 50', { LOCALE: 'EU', SIZE: '16 ga', LENGTH: 50 });
$PARAMS.preset('15 ga x 50', { LOCALE: 'EU', SIZE: '15 ga', LENGTH: 50 });
$PARAMS.preset('18 ga x 1-1/4', { LOCALE: 'US', SIZE: '18 ga', LENGTH: 1.25 });
$PARAMS.preset('18 ga x 2', { LOCALE: 'US', SIZE: '18 ga', LENGTH: 2 });
$PARAMS.preset('16 ga x 2', { LOCALE: 'US', SIZE: '16 ga', LENGTH: 2 });
$PARAMS.preset('16 ga x 2-1/2', { LOCALE: 'US', SIZE: '16 ga', LENGTH: 2.5 });
$PARAMS.preset('15 ga x 2-1/2', { LOCALE: 'US', SIZE: '15 ga', LENGTH: 2.5 });

//// SIZES IN MM ////

[wide, thick, head, top] = sizes[$SIZE].slice(0, 4).map(v => v * unit);
length = $LENGTH * unit;
tip = 2 * wide;             // length of the point
round = $SIZE === '15 ga';

//// BODY ////

layer('body').color('#b8bcc2');

// half the outline, from the head to the point
half = [[head/2, 0], [head/2, -top], [wide/2, -top - 0.01], [wide/2, tip - length], [0, -length]];

if (round)
{
    nail = polyline([[0, 0, 0]].concat(half.map(([x, z]) => [x, 0, z]), [[0, 0, 0]]))
        .revolve(360, [0, 0, 0], [0, 0, 1], $DETAIL === 'high' ? 24 : 16);
}
else
{
    // Flat wire: the head is wider over the width only. Both halves of the outline, stretched over the thickness
    nail = polyline(half.map(([x, z]) => [x, -thick/2, z])
        .concat([...half].reverse().slice(1).map(([x, z]) => [-x, -thick/2, z]), [[head/2, -thick/2, 0]]))
        .extrude(thick, [0, 1, 0]);
}

if ($DETAIL === 'high' && !round)
{
    // the point is ground from the other side too: what lies inside a chisel
    nail.intersect(polyline([-head, -thick/2, 0], [-head, thick/2, 0], [-head, thick/2, tip - length], [-head, thick * 0.1, -length],
        [-head, -thick * 0.1, -length], [-head, -thick/2, tip - length], [-head, -thick/2, 0]).tmp().extrude(2 * head, [1, 0, 0]).tmp());
}

parts = collection(nail);

if ($DETAIL === 'low')
{
    parts.hide();
    deep = round ? head : thick;
    rectBetween([-head/2, -deep/2, 0], [head/2, deep/2, 0]).name('head');
    line([0, 0, 0], [0, 0, -length]).name('shank');
}

//// HOLE ////

// A nail gun needs no hole. This one keeps the nail apart from the wood in a model: 0.8 times the wire.
// A helper: hidden, no part of the model, and it comes along with it: trim.subtract(nail.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [thick*0.4, 0, 0], [thick*0.4, 0, -length], [0, 0, -length], [0, 0, 0]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// Where place() puts it: nail.place(beam.select('F||top'))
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
        title: 'Finish nail',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, small head. For trim, skirting boards and furniture, where the nail should not show.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

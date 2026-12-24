// roofing_nail
// Short thick nail with a large flat head that holds down roofing felt, shingles and underlay.
// The top of the head is at z = 0, the nail points down.

//// SIZES ////
// size: [diameter, head diameter, thickness of the head, [lengths]]. Thickness of the head chosen: 0.4 times the diameter

EU = { // mm, clout nails, heads by EN 10230-1
    2.65: [2.65, 8.7,  1.1, [30, 40, 50]],
    3:    [3,    9.9,  1.2, [30, 40]],
    3.35: [3.35, 11,   1.3, [50, 65]],
    3.75: [3.75, 11.7, 1.5, [75]],
};
US = { // inch. 12 gauge is the least the building code allows
    '11 ga': [0.120, 0.4375, 0.045, [0.875, 1, 1.25, 1.5, 1.75, 2]],
    '12 ga': [0.105, 0.375,  0.045, [1, 1.25]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Gauge' : 'Diameter (mm)', order: 1, default: us ? '11 ga' : 3, options: us ? ['11 ga', '12 ga'] : [2.65, 3, 3.35, 3.75] });

lengths = sizes[$SIZE][3];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: us ? 1.25 : lengths[0], options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('2.65x40', { LOCALE: 'EU', SIZE: 2.65, LENGTH: 40 });
$PARAMS.preset('3.0x30', { LOCALE: 'EU', SIZE: 3, LENGTH: 30 });
$PARAMS.preset('3.0x40', { LOCALE: 'EU', SIZE: 3, LENGTH: 40 });
$PARAMS.preset('3.35x50', { LOCALE: 'EU', SIZE: 3.35, LENGTH: 50 });
$PARAMS.preset('11 ga x 1', { LOCALE: 'US', SIZE: '11 ga', LENGTH: 1 });
$PARAMS.preset('11 ga x 1-1/4', { LOCALE: 'US', SIZE: '11 ga', LENGTH: 1.25 });
$PARAMS.preset('11 ga x 1-3/4', { LOCALE: 'US', SIZE: '11 ga', LENGTH: 1.75 });
$PARAMS.preset('12 ga x 1-1/4', { LOCALE: 'US', SIZE: '12 ga', LENGTH: 1.25 });

//// SIZES IN MM ////

[d, head, top] = sizes[$SIZE].slice(0, 3).map(v => v * unit);
length = $LENGTH * unit;
tip = 1.4 * d; // length of the point

//// BODY ////

layer('body').color('#b8bcc2');

// Half the outline, to turn around the z axis. At the detail 'high' the edge of the head is round
high = $DETAIL === 'high';
rim = high ? [[0.46 * head, 0, 0], [head/2, 0, -0.3 * top], [head/2, 0, -0.7 * top], [0.46 * head, 0, -top]] : [[head/2, 0, 0], [head/2, 0, -top]];

nail = polyline([[0, 0, 0]].concat(rim, [[d/2, 0, -top - 0.01], [d/2, 0, tip - length], [0, 0, -length], [0, 0, 0]]))
    .revolve(360, [0, 0, 0], [0, 0, 1], high ? 24 : 16);

parts = collection(nail);

if ($DETAIL === 'low')
{
    parts.hide();
    circle(head/2).name('head');
    line([0, 0, 0], [0, 0, -length]).name('shank');
}

//// HOLE ////

// The nail needs no hole. This one keeps it apart from the wood in a model: 0.8 times the diameter.
// A helper: hidden, no part of the model, and it comes along with it: deck.subtract(nail.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [d*0.4, 0, 0], [d*0.4, 0, -length], [0, 0, -length], [0, 0, 0]); // half its outline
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
        title: 'Roofing nail',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, large flat head. Holds down felt, shingles and underlay.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

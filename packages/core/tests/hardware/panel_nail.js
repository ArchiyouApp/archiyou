// panel_nail
// Small nail with a flat head that fixes the thin back panel of a cabinet. For staples see staple.
// The top of the head is at z = 0, the nail points down.

//// SIZES ////
// size: [diameter, length, head diameter, thickness of the head]
// Only the head of 1.4x25 and the US heads come from a data sheet, the others are chosen: 2.5 times the diameter

EU = { // mm
    '1.2x20': [1.2, 20, 3,   0.5],
    '1.4x20': [1.4, 20, 3.5, 0.6],
    '1.4x25': [1.4, 25, 3.5, 0.6],
    '1.6x30': [1.6, 30, 4,   0.6],
};
US = { // inch, diameter by the usual wire gauge
    '18 ga x 5/8': [0.0475, 0.625, 0.13, 0.02],
    '18 ga x 3/4': [0.0475, 0.75,  0.13, 0.02],
    '18 ga x 1':   [0.0475, 1,     0.13, 0.02],
    '17 ga x 1':   [0.054,  1,     0.138, 0.024],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Size (inch)' : 'Size (mm)', order: 1, default: us ? '18 ga x 3/4' : '1.4x25', options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('1.2x20', { LOCALE: 'EU', SIZE: '1.2x20' });
$PARAMS.preset('1.4x20', { LOCALE: 'EU', SIZE: '1.4x20' });
$PARAMS.preset('1.4x25', { LOCALE: 'EU', SIZE: '1.4x25' });
$PARAMS.preset('1.6x30', { LOCALE: 'EU', SIZE: '1.6x30' });
$PARAMS.preset('18 ga x 5/8', { LOCALE: 'US', SIZE: '18 ga x 5/8' });
$PARAMS.preset('18 ga x 3/4', { LOCALE: 'US', SIZE: '18 ga x 3/4' });
$PARAMS.preset('18 ga x 1', { LOCALE: 'US', SIZE: '18 ga x 1' });
$PARAMS.preset('17 ga x 1', { LOCALE: 'US', SIZE: '17 ga x 1' });

//// SIZES IN MM ////

[d, length, head, top] = sizes[$SIZE].map(v => v * unit);
tip = 1.5 * d; // length of the point

//// BODY ////

layer('body').color('#b8bcc2');

// Half the outline, to turn around the z axis. At the detail 'high' the head has a cone below it and a round edge
high = $DETAIL === 'high';
rim = high ? [[0.46 * head, 0, 0], [head/2, 0, -0.4 * top], [head/2, 0, -0.7 * top], [d/2, 0, -1.6 * top]] : [[head/2, 0, 0], [head/2, 0, -top], [d/2, 0, -top - 0.01]];

nail = polyline([[0, 0, 0]].concat(rim, [[d/2, 0, tip - length], [0, 0, -length], [0, 0, 0]]))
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
// A helper: hidden, no part of the model, and it comes along with it: panel.subtract(nail.hole)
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
        title: 'Panel nail',
        description: `${$SIZE} ${us ? 'in' : 'mm'}, small flat head. Fixes the back panel of a cabinet.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

// knob
// Round knob for drawers and cabinet doors, on one screw from behind.
// It stands on z = 0.

//// SIZES ////
// diameter: [diameter, height, diameter of the base, diameter of the neck, screw]
// Base and neck are chosen, but for the US base of 1-1/4. The sizes 25, 35 and 1 are scaled from the middle one

EU = { // mm
    25: [25, 23, 12, 10, 4],
    30: [30, 27, 14, 12, 4],
    35: [35, 30, 16, 14, 4],
};
US = { // inch
    '1':     [1,    0.875, 0.625, 0.4, 0.164],
    '1-1/4': [1.25, 1,     0.75,  0.5, 0.164],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Diameter (inch)' : 'Diameter (mm)', order: 1, default: us ? '1-1/4' : 30, options: us ? ['1', '1-1/4'] : [25, 30, 35] });
$PARAMS.define('TYPE', 'options', { label: 'Type', order: 2, default: 'mushroom', options: ['mushroom', 'flat'] });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Mushroom 25', { LOCALE: 'EU', SIZE: 25, TYPE: 'mushroom' });
$PARAMS.preset('Mushroom 30', { LOCALE: 'EU', SIZE: 30, TYPE: 'mushroom' });
$PARAMS.preset('Flat 30', { LOCALE: 'EU', SIZE: 30, TYPE: 'flat' });
$PARAMS.preset('Mushroom 35', { LOCALE: 'EU', SIZE: 35, TYPE: 'mushroom' });
$PARAMS.preset('Mushroom 1 in', { LOCALE: 'US', SIZE: '1', TYPE: 'mushroom' });
$PARAMS.preset('Mushroom 1-1/4 in', { LOCALE: 'US', SIZE: '1-1/4', TYPE: 'mushroom' });
$PARAMS.preset('Flat 1-1/4 in', { LOCALE: 'US', SIZE: '1-1/4', TYPE: 'flat' });

//// SIZES IN MM ////

[d, height, base, neck, screw] = sizes[$SIZE].map(v => v * unit);
under = 0.6 * height;     // the head starts here
high = $DETAIL === 'high';

//// BODY ////

layer('body').color('#b8bcc2');

// The head from its edge to the middle of its top: a flat disc with a small bevel, or a part of a ball
head = $TYPE === 'flat' ? [[d/2, under], [d/2, height - 1], [d/2 - 1, height]]
    : (high ? [0, 15, 30, 45, 60, 75] : [0, 30, 60]).map(a => [d/2 * Math.cos(a * Math.PI/180), under + 0.1 * height + 0.3 * height * Math.sin(a * Math.PI/180)]);

// half the outline, to turn around the z axis: a base on the wood, a neck, and the head
knob = polyline([[0, 0], [base/2, 0], [base/2, 0.1 * height], [neck/2, 0.25 * height], [neck/2, 0.5 * height]].concat(head, [[0, height], [0, 0]]).map(([r, z]) => [r, 0, z]))
    .revolve(360, [0, 0, 0], [0, 0, 1], high ? 32 : 16);

if (high)
{
    // the hole with thread for the screw, 12 mm deep
    knob.subtract(cylinder(screw/2, 22).moveZ(-10).tmp());
}

parts = collection(knob);

if ($DETAIL === 'low')
{
    parts.hide();
    circle(d/2).moveZ(height).name('head');
    line([0, 0, 0], [0, 0, height]).name('axis');
}

//// HOLE ////

// The hole for the screw, through a front of at most 25 mm.
// A helper: hidden, no part of the model, and it comes along with it: front.subtract(knob.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [screw/2 + 0.3, 0, 0], [screw/2 + 0.3, 0, -25], [0, 0, -25], [0, 0, 0]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// Where place() puts it: knob.place({ at: [x, y, z], axis: 'y' })
$anchor('seat', [0, 0, 0], { axis: '-z', default: true });
$anchor('head', [0, 0, height], { axis: 'z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: d, featureAngle: 25, projectionLines: false });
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
        title: 'Knob',
        description: `${$SIZE} ${us ? 'in' : 'mm'}, ${$TYPE}, on one screw (${us ? '#8-32' : 'M4'}). For drawers and cabinet doors.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

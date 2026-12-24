// corner_brace
// Narrow steel strip bent to a corner, that stiffens the inside corner of furniture and shelves.
// One leg lies on z = 0 along x, the other stands against x = 0. The strip is centred on y = 0.

//// SIZES ////
// size: [leg, width, thickness, hole diameter, [holes from the free end]]. All positions of the holes are chosen

EU = { // mm
    25:  [25,  14, 1.5,  4,   [5, 14]],
    40:  [40,  15, 1.75, 4.5, [6, 26]],
    60:  [60,  16, 1.75, 5,   [7, 42]],
    75:  [75,  16, 2,    5.5, [8, 54]],
    100: [100, 19, 2,    5.3, [8, 42, 76]],
    125: [125, 22, 2,    6,   [9, 53, 97]],
};
US = { // inch
    '1':     [1,   0.5,   0.07, 0.17, [0.19, 0.60]],
    '1-1/2': [1.5, 0.625, 0.07, 0.17, [0.25, 0.95]],
    '2':     [2,   0.625, 0.07, 0.19, [0.25, 1.35]],
    '2-1/2': [2.5, 0.625, 0.10, 0.19, [0.31, 1.70]],
    '3':     [3,   0.75,  0.11, 0.19, [0.31, 2.10]],
    '4':     [4,   0.875, 0.12, 0.22, [0.375, 2.80]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Leg (inch)' : 'Leg (mm)', order: 1, default: us ? '2' : 40, options: us ? ['1', '1-1/2', '2', '2-1/2', '3', '4'] : [25, 40, 60, 75, 100, 125] });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('25 mm', { LOCALE: 'EU', SIZE: 25 });
$PARAMS.preset('40 mm', { LOCALE: 'EU', SIZE: 40 });
$PARAMS.preset('60 mm', { LOCALE: 'EU', SIZE: 60 });
$PARAMS.preset('75 mm', { LOCALE: 'EU', SIZE: 75 });
$PARAMS.preset('100 mm', { LOCALE: 'EU', SIZE: 100 });
$PARAMS.preset('1-1/2 in', { LOCALE: 'US', SIZE: '1-1/2' });
$PARAMS.preset('2 in', { LOCALE: 'US', SIZE: '2' });
$PARAMS.preset('3 in', { LOCALE: 'US', SIZE: '3' });
$PARAMS.preset('4 in', { LOCALE: 'US', SIZE: '4' });

//// SIZES IN MM ////

[leg, width, thick, bore] = sizes[$SIZE].slice(0, 4).map(v => v * unit);
spots = sizes[$SIZE][4].map(v => leg - v * unit);   // from the corner

//// BODY ////

layer('body').color('#b8bcc2');

high = $DETAIL === 'high';

// The corner seen from the side. At the detail 'high' it is bent: the inside radius is the thickness
arc = high ? [90, 60, 30, 0].map(a => [Math.cos(a * Math.PI/180), Math.sin(a * Math.PI/180)]) : [];
outside = high ? arc.map(([x, z]) => [2 * thick * (1 - z), 2 * thick * (1 - x)]).reverse() : [[0, 0]];
inside = high ? arc.map(([x, z]) => [2 * thick - thick * z, 2 * thick - thick * x]) : [[thick, thick]];

brace = polyline([[0, leg]].concat([...outside].reverse(), [[leg, 0], [leg, thick]], [...inside].reverse(), [[thick, leg], [0, leg]])
    .map(([x, z]) => [x, -width/2, z])).hide().extrude(width, [0, 1, 0]).show();

// The holes: a drill through the lying leg, and the same drill turned over to the standing one
drill = cylinder(bore/2, 3 * thick).moveZ(-thick).tmp();
if (high)
{
    // the countersink, on the inside of the corner
    drill = polyline([0, 0, thick + 0.01], [bore * 0.9, 0, thick + 0.01], [bore/2, 0, 0.3 * thick], [bore/2, 0, -1], [0, 0, -1], [0, 0, thick + 0.01])
        .tmp().revolve(360, [0, 0, 0], [0, 0, 1], 16).tmp();
}
spots.forEach(a =>
{
    brace.subtract(drill.copy().moveX(a).tmp());
    brace.subtract(drill.copy().rotateY(90, [0, 0, 0]).moveZ(a).tmp());
});

parts = collection(brace);

if ($DETAIL === 'low')
{
    parts.hide();
    rectBetween([0, -width/2, 0], [leg, width/2, 0]).name('legX');
    polyline([0, -width/2, 0], [0, width/2, 0], [0, width/2, leg], [0, -width/2, leg], [0, -width/2, 0]).name('legZ');
}

//// ANCHORS ////

// Where place() puts it, with the lying leg along x. The other leg goes against 'wall'
$anchor('seat', [leg/2, 0, 0], { axis: '-z', turn: 'x', default: true });
$anchor('wall', [0, 0, leg/2], { axis: '-x', turn: 'z' });

// the holes, for the screws: screw.place(brace.anchor('hole1'))
spots.forEach((a, i) => $anchor('hole' + (i + 1), [a, 0, thick], { axis: 'z' }));
spots.forEach((a, i) => $anchor('hole' + (spots.length + i + 1), [thick, 0, a], { axis: 'x' }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: leg/2, featureAngle: 25, projectionLines: false });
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
        title: 'Corner brace',
        description: `Legs of ${$SIZE} ${us ? 'in' : 'mm'}, ${2 * spots.length} screws. Stiffens the inside corner of furniture and shelves.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

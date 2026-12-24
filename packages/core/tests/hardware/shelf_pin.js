// shelf_pin
// Small support for a loose shelf, pushed in a hole in the side of a cabinet.
// The side of the cabinet is at z = 0: the pin goes down into it, the support stands up from it. y is up in the cabinet.

//// SIZES ////
// type: [shape, pin diameter, pin length, length of the support, its width or diameter, its height]

EU = { // mm, for 5 mm holes
    'collar':   ['collar',   5, 8, 8,  5,   7],
    'cylinder': ['cylinder', 5, 8, 14, 5.5, 5.5],
    'spoon':    ['spoon',    5, 8, 11, 7.5, 3],
    'bracket':  ['bracket',  5, 8, 14, 9,   10.5],
};
US = { // inch. The spoon of 1/4 inch is scaled from those of 5 and 7 mm
    'collar 5 mm':  ['collar',  0.197, 0.315, 0.315, 0.197, 0.276],
    'spoon 5 mm':   ['spoon',   0.197, 0.315, 0.433, 0.295, 0.118],
    'spoon 1/4 in': ['spoon',   0.25,  0.354, 0.551, 0.374, 0.150],
    'bracket 5 mm': ['bracket', 0.197, 0.315, 0.551, 0.354, 0.413],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('TYPE', 'options', { label: 'Type', order: 1, default: us ? 'spoon 1/4 in' : 'spoon', options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Pin with collar', { LOCALE: 'EU', TYPE: 'collar' });
$PARAMS.preset('Stepped pin', { LOCALE: 'EU', TYPE: 'cylinder' });
$PARAMS.preset('Spoon', { LOCALE: 'EU', TYPE: 'spoon' });
$PARAMS.preset('Bracket', { LOCALE: 'EU', TYPE: 'bracket' });
$PARAMS.preset('Spoon 1/4 in', { LOCALE: 'US', TYPE: 'spoon 1/4 in' });
$PARAMS.preset('Spoon 5 mm US', { LOCALE: 'US', TYPE: 'spoon 5 mm' });
$PARAMS.preset('Bracket 5 mm US', { LOCALE: 'US', TYPE: 'bracket 5 mm' });

//// SIZES IN MM ////

shape = sizes[$TYPE][0];
[d, long, reach, wide, tall] = sizes[$TYPE].slice(1).map(v => v * unit);
high = $DETAIL === 'high';
faces = high ? 24 : 16;
bevel = (high ? 0.1 : 0.02) * d; // on the end of the pin
round = shape === 'collar' || shape === 'cylinder';
shelf = round ? wide/2 : 0;   // y of the underside of the shelf

//// BODY ////

layer('body').color('#b8bcc2');

if (round)
{
    // half the outline, to turn around the z axis: a thin collar, or a thicker part, holds it at the side of the cabinet
    collar = shape === 'collar' ? [[wide/2, 0.5], [tall/2, 0.5], [tall/2, 0], [d/2, 0]] : [[wide/2, 0], [d/2, 0]];
    pin = polyline([[0, reach], [wide/2, reach]].concat(collar, [[d/2, bevel - long], [d/2 - bevel, -long], [0, -long], [0, reach]]).map(([r, z]) => [r, 0, z])).revolve(360, [0, 0, 0], [0, 0, 1], faces);
}
else
{
    pin = polyline([[0, 0.5], [d/2, 0.5], [d/2, bevel - long], [d/2 - bevel, -long], [0, -long], [0, 0.5]].map(([r, z]) => [r, 0, z])).revolve(360, [0, 0, 0], [0, 0, 1], faces);
}

if (shape === 'spoon')
{
    // a flat tongue with its top on the middle of the pin, at the detail 'high' with a round end
    end = high ? [0, 30, 60, 90, 120, 150, 180].map(a => [wide/2 * Math.cos(a * Math.PI/180), reach - wide/2 + wide/2 * Math.sin(a * Math.PI/180)]) : [[wide/2, reach], [-wide/2, reach]];
    pin.union(polyline([[wide/2, 0]].concat(end, [[-wide/2, 0], [wide/2, 0]]).map(([x, z]) => [x, 0, z])).tmp().extrude(tall, [0, -1, 0]).tmp());
}

if (shape === 'bracket')
{
    // a corner of sheet: a tongue under the shelf and a web along the side of the cabinet
    pin.union(boxBetween([-wide/2, d/2, 0], [wide/2, d/2 + 1, reach]).tmp());
    pin.union(boxBetween([-wide/2, d/2 + 1 - tall, 0], [wide/2, d/2 + 1, 1]).tmp());
    shelf = d/2 + 1;
}

parts = collection(pin);
[low, top] = shape === 'spoon' ? [-tall, 0] : shape === 'bracket' ? [shelf - tall, shelf] : [-wide/2, wide/2];

if ($DETAIL === 'low')
{
    parts.hide();
    line([0, 0, 0], [0, 0, -long]).name('axis');
    circle(d/2).name('hole');
    rectBetween([-wide/2, 0, 0], [wide/2, 0, reach]).moveY(shelf).name('top');
    if (shape !== 'spoon' || tall > d/2) { line([0, low, 0], [0, top, 0]).name('web'); }
    if (shape === 'collar') { circle(tall/2).name('collarLine'); }
}

//// HOLE ////

// The hole to drill in the side of the cabinet, 2 mm deeper than the pin.
// A helper: hidden, no part of the model, and it comes along with it: side.subtract(pin.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [d/2, 0, 0], [d/2, 0, -long - 2], [0, 0, -long - 2], [0, 0, 0]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// Where place() puts it: on the side of the cabinet, with y up. The shelf lies on 'shelf'
$anchor('entry', [0, 0, 0], { axis: '-z', turn: 'y', default: true });
$anchor('shelf', [0, shelf, reach/2], { axis: 'y', turn: 'z' });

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
        title: 'Shelf pin',
        description: `${$TYPE[0].toUpperCase() + $TYPE.slice(1)}, for a hole of ${us && $TYPE.includes('1/4') ? '1/4 in' : '5 mm'}. Carries a loose shelf in a cabinet, four for each shelf.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

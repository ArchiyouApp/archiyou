// staple
// Staple for a staple gun: for sheathing, insulation board, or thin back panels of cabinets (the narrow one).
// The top of the crown is at z = 0 and runs along x, the legs point down.

//// SIZES ////
// size: [width of the crown over the legs, thickness of the wire in the plane of the staple, width of the wire, [leg lengths]]

EU = { // mm, EN 14592
    narrow: [5.8,  1.05, 1.25, [15, 20, 25, 30, 40]],
    medium: [11.2, 1.39, 1.58, [32, 38, 44, 50, 63]],
    wide:   [27,   1.39, 1.58, [63, 75, 100]],
};
US = { // inch, ASTM F1667: 18 gauge (narrow) and 16 gauge
    narrow: [0.25,   0.040, 0.050, [0.5, 0.625, 0.875, 1, 1.25, 1.5]],
    medium: [0.4375, 0.055, 0.062, [1, 1.25, 1.5, 1.75, 2]],
    wide:   [1,      0.055, 0.062, [1, 1.25, 1.5, 1.75]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: 'Crown', order: 1, default: 'medium', options: ['narrow', 'medium', 'wide'] });

lengths = sizes[$SIZE][3];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Legs (inch)' : 'Legs (mm)', order: 2, default: lengths[1], options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Narrow 5.8x20', { LOCALE: 'EU', SIZE: 'narrow', LENGTH: 20 });
$PARAMS.preset('Narrow 5.8x25', { LOCALE: 'EU', SIZE: 'narrow', LENGTH: 25 });
$PARAMS.preset('Medium 11.2x38', { LOCALE: 'EU', SIZE: 'medium', LENGTH: 38 });
$PARAMS.preset('Medium 11.2x50', { LOCALE: 'EU', SIZE: 'medium', LENGTH: 50 });
$PARAMS.preset('Wide 27x75', { LOCALE: 'EU', SIZE: 'wide', LENGTH: 75 });
$PARAMS.preset('Narrow 1/4 x 1', { LOCALE: 'US', SIZE: 'narrow', LENGTH: 1 });
$PARAMS.preset('Medium 7/16 x 1-1/2', { LOCALE: 'US', SIZE: 'medium', LENGTH: 1.5 });
$PARAMS.preset('Medium 7/16 x 2', { LOCALE: 'US', SIZE: 'medium', LENGTH: 2 });
$PARAMS.preset('Wide 1 x 1-1/2', { LOCALE: 'US', SIZE: 'wide', LENGTH: 1.5 });

//// SIZES IN MM ////

[crown, thick, wide] = sizes[$SIZE].slice(0, 3).map(v => v * unit);
length = $LENGTH * unit;
half = crown/2;
tip = 1.5 * thick; // length of the points

//// BODY ////

layer('body').color('#b8bcc2');

// The right half of the staple seen from the front, outside and inside. At the detail 'high' the corner is bent
round = 1.5 * thick; // outside radius of the bend, chosen
outside = [[half, 0]];
inside = [[half - thick, -thick]];

if ($DETAIL === 'high')
{
    bend = [90, 60, 30, 0].map(a => [Math.cos(a * Math.PI/180), Math.sin(a * Math.PI/180)]);
    outside = bend.map(([x, z]) => [half - round + round * x, -round + round * z]);
    inside = bend.map(([x, z]) => [half - round + (round - thick) * x, -round + (round - thick) * z]);
}

// from the top down along the outside, the point, and back along the inside. Then the same at the left
right = outside.concat([[half, tip - length], [half - thick/2, -length], [half - thick, tip - length]], [...inside].reverse());
left = [...right].reverse().map(([x, z]) => [-x, z]);
staple = polyline(right.concat(left, [right[0]]).map(([x, z]) => [x, -wide/2, z])).extrude(wide, [0, 1, 0]);

parts = collection(staple);

if ($DETAIL === 'low')
{
    parts.hide();
    rectBetween([-half, -wide/2, 0], [half, wide/2, 0]).name('crown');
    line([-half, 0, 0], [-half, 0, -length]).name('leg1');
    line([half, 0, 0], [half, 0, -length]).name('leg2');
}

//// HOLE ////

// A staple needs no holes. These keep its legs apart from the wood in a model.
// Helpers: hidden, no part of the model, and they come along with it: panel.subtract(staple.hole)
layer('hole').helper();
boxBetween([half - 0.9 * thick, -0.4 * wide, -length], [half - 0.1 * thick, 0.4 * wide, 0]).name('hole1');
boxBetween([-half + 0.1 * thick, -0.4 * wide, -length], [-half + 0.9 * thick, 0.4 * wide, 0]).name('hole2');

//// ANCHORS ////

// Where place() puts it, with the crown along x: staple.place(panel.select('F||top'))
$anchor('entry', [0, 0, 0], { axis: '-z', turn: 'x', default: true });
$anchor('head', [0, 0, 0], { axis: 'z', turn: 'x' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: crown, featureAngle: 25, projectionLines: false });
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
        title: 'Staple',
        description: `${$SIZE} crown, legs of ${$LENGTH} ${us ? 'in' : 'mm'}. ${$SIZE === 'narrow' ? 'Fixes back panels and thin boards.' : 'Fixes sheathing and boards to timber.'}`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

// angle_bracket
// Bent steel angle to join two pieces of timber at a corner, or timber to concrete.
// The outer faces lie on z = 0 and x = 0, against the timber. The middle of its width is at y = 0.

//// SIZES ////
// size: [leg along x, leg along z, width, thickness, nail holes per leg, nail hole, bolt holes per leg, bolt hole]
// Sizes and numbers of holes are common ones. Where the holes sit is a regular pattern, not that of a product

EU = { // mm
    '70x70x55':   [70,  70,  55, 2,   6,  5, 1, 11],
    '90x90x65':   [90,  90,  65, 2.5, 10, 5, 1, 11],
    '105x105x90': [105, 105, 90, 3,   12, 5, 2, 13],
};
US = { // inch, 18 gauge (0.048) and 12 gauge (0.105)
    '2 x 1-1/2 x 1-3/8': [2,   1.5, 1.375, 0.048, 2, 0.17, 0, 0],
    '2 x 1-1/2 x 2-3/4': [2,   1.5, 2.75,  0.048, 4, 0.17, 0, 0],
    '3 x 3 x 1-1/2':     [3,   3,   1.5,   0.105, 4, 0.17, 0, 0],
    '4-1/2 x 4-1/2 x 1-1/2': [4.5, 4.5, 1.5, 0.105, 4, 0.17, 0, 0],
    '6 x 6 x 1-1/2':     [6,   6,   1.5,   0.105, 3, 0.17, 2, 0.44],
    '8 x 8 x 2':         [8,   8,   2,     0.105, 4, 0.17, 3, 0.44],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Size (inch)' : 'Size (mm)', order: 1, default: us ? '3 x 3 x 1-1/2' : '90x90x65', options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('70x70x55', { LOCALE: 'EU', SIZE: '70x70x55' });
$PARAMS.preset('90x90x65', { LOCALE: 'EU', SIZE: '90x90x65' });
$PARAMS.preset('105x105x90', { LOCALE: 'EU', SIZE: '105x105x90' });
$PARAMS.preset('2 x 1-1/2 x 1-3/8', { LOCALE: 'US', SIZE: '2 x 1-1/2 x 1-3/8' });
$PARAMS.preset('2 x 1-1/2 x 2-3/4', { LOCALE: 'US', SIZE: '2 x 1-1/2 x 2-3/4' });
$PARAMS.preset('3 x 3 x 1-1/2', { LOCALE: 'US', SIZE: '3 x 3 x 1-1/2' });
$PARAMS.preset('4-1/2 x 4-1/2 x 1-1/2', { LOCALE: 'US', SIZE: '4-1/2 x 4-1/2 x 1-1/2' });
$PARAMS.preset('6 x 6 x 1-1/2', { LOCALE: 'US', SIZE: '6 x 6 x 1-1/2' });

//// SIZES IN MM ////

// numbers of holes are no lengths: only the others go to mm
[legX, legZ, width, thick, nails, nailHole, bolts, boltHole] = sizes[$SIZE].map((v, i) => i === 4 || i === 6 ? v : v * unit);

// Where the holes sit in a leg: how far along it, the place over the width, and the diameter.
// Nails from 25% to 90% of the leg, left and right in turn. Bolts over the same part, in the middle
spots = Array(nails).fill(0).map((v, i) => [0.25 + 0.65 * i / (nails - 1), i % 2 ? 0.3 * width : -0.3 * width, nailHole])
    .concat(Array(bolts).fill(0).map((v, i) => [0.25 + 0.65 * (i + 0.5) / bolts, 0, boltHole]));

//// BODY ////

layer('body').color('#b8bcc2');

// the side of the angle, to stretch over its width
side = polyline([0, 0, 0], [legX, 0, 0], [legX, 0, thick], [thick, 0, thick], [thick, 0, legZ], [0, 0, legZ], [0, 0, 0])
    .moveY(-width/2).hide();

if ($DETAIL === 'low')
{
    rectBetween([0, -width/2, 0], [legX, width/2, 0]).name('legX');
    side.copy().show().name('front');
    side.copy().show().moveY(width).name('back');
}

if ($DETAIL === 'medium')
{
    bracket = side.extrude(width, [0, 1, 0]);
}

if ($DETAIL === 'high')
{
    // the corner is bent, with a radius of twice the thickness outside
    bracket = side.copy().fillet(2 * thick, [0, -width/2, 0]).fillet(thick, [thick, -width/2, thick]).extrude(width, [0, 1, 0]);

    // One pin to cut a hole along z, one along x. They are copied to every hole
    pinZ = polyline([0, 0, -thick], [0.5, 0, -thick], [0.5, 0, 2 * thick], [0, 0, 2 * thick], [0, 0, -thick]).revolve(360, [0, 0, 0], [0, 0, 1], 12).tmp();
    pinX = polyline([-thick, 0, 0], [-thick, 0.5, 0], [2 * thick, 0.5, 0], [2 * thick, 0, 0], [-thick, 0, 0]).revolve(360, [0, 0, 0], [1, 0, 0], 12).tmp();
    holes = spots.flatMap(([at, y, hole]) => [
        pinZ.copy().scale([hole, hole, 1], [0, 0, 0]).move(at * legX, y, 0),
        pinX.copy().scale([1, hole, hole], [0, 0, 0]).move(0, y, at * legZ),
    ]);
    // all holes are cut in one go
    bracket.subtract(collection(holes).tmp());
}

//// ANCHORS ////

// The two outer faces, both by the corner: bracket.place(beam.select('F||top')), or on a post with 'wall'
$anchor('seat', [0, 0, 0], { axis: '-z', turn: 'x', default: true });
$anchor('wall', [0, 0, 0], { axis: '-x', turn: 'z' });

// the holes, first those of the leg along x: nail.copy().place(bracket.anchor('hole1'))
spots.forEach(([at, y], i) => $anchor(`hole${i + 1}`, [at * legX, y, thick], { axis: 'z' }));
spots.forEach(([at, y], i) => $anchor(`hole${spots.length + i + 1}`, [thick, y, at * legZ], { axis: 'x' }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // the detail 'low' has no solid to draw: the sheet then shows the medium one
    solid = $DETAIL === 'low' ? side.extrude(width, [0, 1, 0]).tmp() : bracket;
    views = make.foldoutView(collection(solid), { views: ['front', 'right'], gap: legX * 0.4, featureAngle: 25, projectionLines: false });
    views.getAnnotations().forEach(dim => dim.roundDecimals = 1); // 2.5 and not 3
    return {
        views: views,
        iso: collection(solid).iso([-1, -1, 1], { dims: false, featureAngle: 25 }),
    };
});

docs.create('spec')
    .pipeline('spec')
    .page('spec').size('A4').orientation('landscape').padding('1cm')
    .titleblock({
        title: 'Angle bracket',
        description: `${$SIZE} ${us ? 'in' : 'mm'}, bent steel. Joins timber at a corner with nails, or to concrete with a bolt.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

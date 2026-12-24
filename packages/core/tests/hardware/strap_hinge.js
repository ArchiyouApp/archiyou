// strap_hinge
// Long hinge that is screwed on the face of a gate or shed door: two straps, or one strap and a narrow plate (tee hinge).
// It lies open, the backs of the leaves on z = 0, the pin along y, the strap of the door along +x.

//// SIZES ////
// strap: [length of a strap, width at the barrel, width at the tip, thickness, barrel, hole diameter, holes per strap]
// tee: the same, then [height of the plate, its width, its holes]. Widths of the tips, and EU widths, are chosen

EU = { // mm
    strap: {
        150: [150, 38, 18, 2, 10, 4.5, 3],
        200: [200, 44, 20, 2, 10, 4.5, 4],
    },
    tee: {
        250: [250, 34, 16, 2.3, 12, 4.5, 3, 100, 20, 4],
        300: [300, 38, 18, 2.3, 12, 4.5, 5, 115, 30, 4],
        350: [350, 42, 20, 2.3, 12, 4.5, 5, 127, 30, 4],
        400: [400, 45, 20, 2.8, 14, 4.5, 5, 140, 30, 4],
        450: [450, 48, 22, 2.8, 14, 5.5, 5, 150, 30, 4],
        600: [600, 55, 25, 2.8, 14, 5.5, 6, 166, 40, 4],
    },
};
US = { // inch
    strap: {
        3:  [2.84,   1.1875, 0.5,    0.056, 0.28, 0.16, 3],
        4:  [4,      1.5,    0.625,  0.082, 0.35, 0.20, 3],
        6:  [5.75,   2.3125, 1,      0.100, 0.45, 0.23, 4],
        8:  [7.75,   3.125,  1.25,   0.112, 0.47, 0.23, 4],
        10: [10,     3.6875, 1.5,    0.140, 0.59, 0.26, 5],
    },
    tee: {
        3:  [2.875,  1.0625, 0.5,    0.056, 0.28, 0.16, 3, 2.25,   0.8125, 3],
        4:  [3.8125, 1.1875, 0.5,    0.056, 0.28, 0.17, 3, 2.4375, 0.875,  3],
        6:  [5.6875, 2.0625, 0.875,  0.095, 0.44, 0.21, 4, 4.25,   1.5625, 4],
        8:  [7.6875, 2.6875, 1.125,  0.105, 0.46, 0.23, 4, 5.5,    2,      4],
        10: [10,     3.5,    1.5,    0.140, 0.59, 0.26, 5, 7,      2.25,   6],
    },
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('TYPE', 'options', { label: 'Type', order: 1, default: 'tee', options: ['tee', 'strap'] });

lengths = Object.keys(sizes[$TYPE]).map(Number);

$PARAMS.define('SIZE', 'options', { label: us ? 'Strap (inch)' : 'Strap (mm)', order: 2, default: lengths[1], options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Tee 300', { LOCALE: 'EU', TYPE: 'tee', SIZE: 300 });
$PARAMS.preset('Tee 400', { LOCALE: 'EU', TYPE: 'tee', SIZE: 400 });
$PARAMS.preset('Tee 450', { LOCALE: 'EU', TYPE: 'tee', SIZE: 450 });
$PARAMS.preset('Tee 600', { LOCALE: 'EU', TYPE: 'tee', SIZE: 600 });
$PARAMS.preset('Strap 200', { LOCALE: 'EU', TYPE: 'strap', SIZE: 200 });
$PARAMS.preset('Tee 4 in', { LOCALE: 'US', TYPE: 'tee', SIZE: 4 });
$PARAMS.preset('Tee 6 in', { LOCALE: 'US', TYPE: 'tee', SIZE: 6 });
$PARAMS.preset('Tee 8 in', { LOCALE: 'US', TYPE: 'tee', SIZE: 8 });
$PARAMS.preset('Strap 4 in', { LOCALE: 'US', TYPE: 'strap', SIZE: 4 });
$PARAMS.preset('Strap 6 in', { LOCALE: 'US', TYPE: 'strap', SIZE: 6 });

//// SIZES IN MM ////

size = sizes[$TYPE][$SIZE];
[length, root, end, thick, barrel, bore] = size.slice(0, 6).map(v => v * unit);
tee = $TYPE === 'tee';
[high2, wide2] = tee ? [size[7] * unit, size[8] * unit] : [root, length];
axis = barrel / 2;                        // the barrel lies on z = 0 together with the backs of the leaves
play = 0.2;                               // between the knuckles
middle = tee ? root : root / 2;           // length of the knuckle of the strap, the plate has one above and one below it
side = middle / 2;
reach = middle/2 + side;                  // half the length of the barrel
radius = end / 2;                         // the tip of a strap is round

// The holes of a strap on its middle line, those of the plate of a tee in two rows, in turns
first = barrel + 1.5 * bore;
spots = Array(size[6]).fill(0).map((v, i) => [first + i * (length - radius - first) / (size[6] - 1), 0]);
others = tee ? Array(size[9]).fill(0).map((v, i) => [-axis - (wide2 - axis) * (i % 2 ? 0.65 : 0.4), (i / (size[9] - 1) - 0.5) * (high2 - 4 * bore)]) : spots.map(([x, y]) => [-x, y]);

//// BODY ////

// the outline of a strap: narrower to its tip, that is half a circle
tip = [90, 60, 30, 0, -30, -60, -90].map(a => [length - radius + radius * Math.cos(a * Math.PI/180), radius * Math.sin(a * Math.PI/180), 0]);
outline = [[0.6 * axis, -root/2, 0], [0.6 * axis, root/2, 0]].concat(tip, [[0.6 * axis, -root/2, 0]]);
plate = [[-0.6 * axis, -high2/2, 0], [-wide2, -high2/2, 0], [-wide2, high2/2, 0], [-0.6 * axis, high2/2, 0], [-0.6 * axis, -high2/2, 0]];

layer('strap').color('#4a4e54');

strap = polyline(outline).hide().extrude(thick, [0, 0, 1]).show();
strap.union(cylinder(axis, middle - play).rotateX(-90, [0, 0, 0]).move(0, (play - middle)/2, axis).tmp());

layer('plate').color('#5c6168');

// The other leaf: the same strap to the other side, or the plate of a tee. It has the two outer knuckles
other = polyline(tee ? plate : outline.map(([x, y]) => [-x, y, 0])).hide().extrude(thick, [0, 0, 1]).show();
[middle/2 + play/2, -middle/2 - side].forEach(y =>
    other.union(cylinder(axis, side - play/2).rotateX(-90, [0, 0, 0]).move(0, y, axis).tmp()));

// each leaf is cut away around the knuckles of the other
other.subtract(boxBetween([-axis - play, -middle/2 - play/2, -1], [axis + play, middle/2 + play/2, barrel + 1]).tmp());
strap.subtract(boxBetween([-axis - play, middle/2 - play/2, -1], [axis + play, root, barrel + 1]).tmp());
strap.subtract(boxBetween([-axis - play, -root, -1], [axis + play, play/2 - middle/2, barrel + 1]).tmp());

[[strap, spots], [other, others]].forEach(([leaf, places]) => places.forEach(([x, y]) =>
{
    leaf.subtract(cylinder(bore/2, 3 * thick).move(x, y, -thick).tmp());
    // at the detail 'high' a countersink for the head of the screw
    if ($DETAIL === 'high')
    {
        leaf.subtract(polyline([0, 0, thick + 0.01], [bore, 0, thick + 0.01], [bore/2, 0, 0.3 * thick], [0, 0, 0.3 * thick], [0, 0, thick + 0.01])
            .tmp().revolve(360, [0, 0, 0], [0, 0, 1], 16).move(x, y, 0).tmp());
    }
}));

parts = collection(strap, other);

if ($DETAIL === 'low')
{
    parts.hide();
    layer('strap').activate();
    polyline(outline).name('strapLine');
    line([0, -reach + play/2, barrel], [0, reach - play/2, barrel]).name('pin');
    layer('plate').activate();
    polyline(tee ? plate : outline.map(([x, y]) => [-x, y, 0])).name('plateLine');
}

//// ANCHORS ////

// Where place() puts it, with the pin along y: hinge.place(gate.select('F||front'))
$anchor('seat', [0, 0, 0], { axis: '-z', turn: 'y', default: true });
$anchor('door', [length/2, 0, 0], { axis: '-z', turn: 'y' });
$anchor('post', [-wide2/2, 0, 0], { axis: '-z', turn: 'y' });

// the holes, for the screws: first those of the door, then those of the post
spots.concat(others).forEach(([x, y], i) => $anchor('hole' + (i + 1), [x, y, thick], { axis: 'z' }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: high2, featureAngle: 25, projectionLines: false });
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
        title: tee ? 'Tee hinge' : 'Strap hinge',
        description: `Strap of ${$SIZE} ${us ? 'in' : 'mm'}, ${spots.length + others.length} screws. Screwed on the face of a gate or shed door.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

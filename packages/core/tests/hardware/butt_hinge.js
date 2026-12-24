// butt_hinge
// Hinge for a door: two leaves with knuckles around one pin. Its leaves are let into the edge of the door and the frame.
// It lies open, the backs of the leaves on z = 0, the pin along y.

//// SIZES ////
// size: [height, width when open, thickness of a leaf, barrel diameter, radius of the corners, hole diameter, head of the screw,
//        [holes along the height], [holes from the edge of the leaf: outer and inner row]]
// EU hole positions are read from a drawing without figures. The US barrel is the pin with two leaves around it

EU = { // mm
    '75x60':          [75,  60, 2.5, 11, 0,  4.5, 8,  [11, 37.5, 64],   [8, 15]],
    '100x73':         [100, 73, 2.5, 12, 0,  5.5, 10, [12, 37, 63, 88], [9, 17]],
    '100x73 rounded': [100, 73, 3,   12, 10, 5.5, 10, [12, 37, 63, 88], [9, 17]],
    '102x76':         [102, 76, 3,   13, 0,  5.5, 10, [12, 38, 64, 90], [9, 18]],
};
US = { // inch, residential
    '3-1/2':   [3.5, 3.5, 0.085, 0.406, 0.625, 0.19, 0.34, [0.339, 1.745, 3.151],        [0.339, 0.683]],
    '4':       [4,   4,   0.085, 0.406, 0.625, 0.19, 0.34, [0.508, 1.512, 2.480, 3.484], [0.375, 0.750]],
    '4 heavy': [4,   4,   0.129, 0.494, 0.25,  0.23, 0.41, [0.508, 1.512, 2.480, 3.484], [0.375, 0.750]],
    '4-1/2':   [4.5, 4.5, 0.134, 0.504, 0,     0.23, 0.41, [0.571, 1.701, 2.790, 3.920], [0.375, 0.844]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Size (inch)' : 'Size (mm)', order: 1, default: us ? '3-1/2' : '100x73', options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('75x60', { LOCALE: 'EU', SIZE: '75x60' });
$PARAMS.preset('100x73', { LOCALE: 'EU', SIZE: '100x73' });
$PARAMS.preset('100x73 rounded', { LOCALE: 'EU', SIZE: '100x73 rounded' });
$PARAMS.preset('102x76', { LOCALE: 'EU', SIZE: '102x76' });
$PARAMS.preset('3-1/2 in', { LOCALE: 'US', SIZE: '3-1/2' });
$PARAMS.preset('4 in', { LOCALE: 'US', SIZE: '4' });
$PARAMS.preset('4 in heavy', { LOCALE: 'US', SIZE: '4 heavy' });
$PARAMS.preset('4-1/2 in', { LOCALE: 'US', SIZE: '4-1/2' });

//// SIZES IN MM ////

[height, open, thick, barrel, radius, bore, head] = sizes[$SIZE].slice(0, 7).map(v => v * unit);
half = open / 2;
long = height / 5;           // five knuckles, three on the left leaf and two on the right one
axis = barrel / 2;           // the barrel lies on z = 0 together with the backs of the leaves
play = 0.2;                  // between the knuckles

// The holes: x and y on the right leaf, in turns in the outer and the inner row. With three holes only the middle one is in the outer row
ups = sizes[$SIZE][7];
spots = ups.map((y, i) => [half - unit * sizes[$SIZE][8][(i + (ups.length === 3 ? 1 : 0)) % 2], y * unit - height/2]);

//// BODY ////

high = $DETAIL === 'high';

// The outline of a leaf: at the outer corners straight, or round with radius
corner = radius ? [0, 30, 60, 90].map(a => [half - radius + radius * Math.sin(a * Math.PI/180), height/2 - radius + radius * Math.cos(a * Math.PI/180), 0]) : [[half, height/2, 0]];
outline = [[0.6 * axis, -height/2, 0], [0.6 * axis, height/2, 0]].concat(corner, [...corner].reverse().map(([x, y]) => [x, -y, 0]));

// The left leaf (sign -1) has the outer and the middle knuckles, the right one (sign 1) the two between them
leaves = [-1, 1].map((sign, i) =>
{
    layer(i ? 'right' : 'left').color(i ? '#c2c6cb' : '#aeb4bb');

    leaf = polyline(outline.concat([outline[0]]).map(([x, y]) => [sign * x, y, 0])).hide().extrude(thick, [0, 0, 1]).show();

    spots.forEach(([x, y]) =>
    {
        leaf.subtract(cylinder(bore/2, 3 * thick).move(sign * x, y, -thick).tmp());
        // a countersink for the head of the screw
        if (high)
        {
            leaf.subtract(polyline([0, 0, thick + 0.01], [head/2, 0, thick + 0.01], [bore/2, 0, thick - (head - bore)/2], [0, 0, thick - (head - bore)/2], [0, 0, thick + 0.01])
                .tmp().revolve(360, [0, 0, 0], [0, 0, 1], 16).move(sign * x, y, 0).tmp());
        }
    });

    // The knuckles of this leaf are cylinders (the pin is inside, not drawn), those of the other leaf are cut away from it
    [0, 1, 2, 3, 4].forEach(k =>
    {
        place = k * long - height/2;
        if (k % 2 === i)
        {
            leaf.union(cylinder(axis, long - play).rotateX(-90, [0, 0, 0]).move(0, place + play/2, axis).tmp());
        }
        else
        {
            leaf.subtract(boxBetween([-axis - play, place - play/2, -1], [axis + play, place + long + play/2, barrel + 1]).tmp());
        }
    });

    return leaf;
});

parts = collection(...leaves).forEach((leaf, i) => leaf.name(i ? 'rightLeaf' : 'leftLeaf'));

if ($DETAIL === 'low')
{
    parts.hide();
    layer('right');
    rectBetween([-half, -height/2, 0], [half, height/2, 0]).name('leaves');
    line([0, -height/2, barrel], [0, height/2, barrel]).name('pin');
}

//// ANCHORS ////

// Where place() puts it, with the pin along y. The door hangs on one leaf, the frame on the other
$anchor('seat', [0, 0, 0], { axis: '-z', turn: 'y', default: true });
$anchor('frame', [-half/2, 0, 0], { axis: '-z', turn: 'y' });
$anchor('door', [half/2, 0, 0], { axis: '-z', turn: 'y' });

// the holes, for the screws: screw.place(hinge.anchor('hole1')). First those of the frame, then those of the door
spots.map(([x, y]) => [-x, y]).concat(spots).forEach(([x, y], i) => $anchor('hole' + (i + 1), [x, y, thick], { axis: 'z' }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: open/2, featureAngle: 25, projectionLines: false });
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
        title: 'Butt hinge',
        description: `${$SIZE} ${us ? 'in' : 'mm'}, ${2 * spots.length} screws. Hangs a door in its frame: let the leaves in by ${us ? sizes[$SIZE][2] + ' in' : thick + ' mm'}.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

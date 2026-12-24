// undermount_slide
// Drawer slide that is hidden under the drawer: a rail on the side of the cabinet, that reaches under the drawer and carries its bottom.
// The side of the cabinet is at z = 0, the floor of the cabinet at y = 0. The front end is at x = 0, the slide goes back along x. The drawer comes out to -x.

//// SIZES ////
// length of the drawer: [length of the rail, holes for the screws from the front of the rail]. The rail sits 3 mm behind the front of the cabinet

EU = { // mm
    300: [300, [34, 226]],
    350: [350, [34, 226]],
    400: [400, [34, 258]],
    450: [450, [34, 290]],
    500: [500, [34, 322]],
    550: [550, [34, 322]],
};
US = { // by the drawer in inch, the sizes in mm
    12: [319, [34, 162, 258]],
    15: [395, [34, 162, 354]],
    18: [471, [34, 258, 450]],
    21: [548, [34, 258, 514]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Drawer (inch)' : 'Drawer (mm)', order: 1, default: us ? 18 : 450, options: Object.keys(sizes).map(Number) });
$PARAMS.define('HAND', 'options', { label: 'Side', order: 2, default: 'left', options: ['left', 'right'] });
$PARAMS.define('OPEN', 'number', { label: 'Pulled out (%)', order: 3, default: 0, min: 0, max: 100, step: 5 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 4, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('400 mm left', { LOCALE: 'EU', SIZE: 400, HAND: 'left', OPEN: 0 });
$PARAMS.preset('450 mm left', { LOCALE: 'EU', SIZE: 450, HAND: 'left', OPEN: 0 });
$PARAMS.preset('500 mm left', { LOCALE: 'EU', SIZE: 500, HAND: 'left', OPEN: 0 });
$PARAMS.preset('500 mm right', { LOCALE: 'EU', SIZE: 500, HAND: 'right', OPEN: 0 });
$PARAMS.preset('500 mm left, open', { LOCALE: 'EU', SIZE: 500, HAND: 'left', OPEN: 100 });
$PARAMS.preset('15 in left', { LOCALE: 'US', SIZE: 15, HAND: 'left', OPEN: 0 });
$PARAMS.preset('18 in left', { LOCALE: 'US', SIZE: 18, HAND: 'left', OPEN: 0 });
$PARAMS.preset('18 in right', { LOCALE: 'US', SIZE: 18, HAND: 'right', OPEN: 0 });
$PARAMS.preset('21 in left', { LOCALE: 'US', SIZE: 21, HAND: 'left', OPEN: 0 });

//// SIZES IN MM ////

[length, holes] = sizes[$SIZE];
hand = $HAND === 'left' ? 1 : -1;        // the right one is the mirror image: its front end is at the other side
travel = length * $OPEN / 100;           // of the drawer, the part in the middle goes half as far
line1 = 37;                              // height of the screws above the floor of the cabinet

// Three sections as points of z (away from the side of the cabinet) and y (above its floor), measured from a drawing.
// The rail: a leg on the side of the cabinet, a foot, and an edge up. The two parts on it are channels upside down
sheet = 1.6;
rail = [[0, 0], [41, 0], [41, 15], [41 - sheet, 15], [41 - sheet, sheet], [sheet, sheet], [sheet, 48], [0, 48], [0, 0]];
runner = [[27.5, 5], [27.5, 22], [46, 22], [46, 5], [46 - sheet, 5], [46 - sheet, 22 - sheet], [27.5 + sheet, 22 - sheet], [27.5 + sheet, 5], [27.5, 5]];
carrier = [[22, 8.5], [22, 27], [52, 27], [52, 8.5], [52 - sheet, 8.5], [52 - sheet, 27 - sheet], [22 + sheet, 27 - sheet], [22 + sheet, 8.5], [22, 8.5]];

//// BODY ////

[fixed, middle, moving] = [['cabinetPart', rail, 0], ['middlePart', runner, travel / 2], ['drawerPart', carrier, travel]].map(([name, points, out], i) =>
{
    layer(name).color(['#aeb4bb', '#8d939b', '#c2c6cb'][i]);
    return polyline(points.map(([z, y]) => [-out * hand, y, z])).hide().extrude(length, [hand, 0, 0]).show().name(name);
});

if ($DETAIL === 'high')
{
    // the holes for the screws, and one in the end of the drawer part for the hook in the back of the drawer
    fixed.subtract(collection(holes.map(x => cylinder(2.3, 6).move(x * hand, line1, -2).tmp())));
    layer('drawerPart');
    moving.union(boxBetween([(length - travel - 3) * hand, 27 - sheet, 34], [(length - travel) * hand, 38, 40]).tmp());
}

// the catch under the front corner of the drawer (its shape is simplified)
layer('catch').color('#5c6168');
clip = boxBetween([-travel * hand, 14, 53], [(75 - travel) * hand, 26, 78]);

parts = collection(fixed, middle, moving, clip);

if ($DETAIL === 'low')
{
    parts.hide();
    layer('cabinetPart');
    rectBetween([0, 0, 0], [length * hand, 48, 0]).name('cabinetLine');
    layer('drawerPart').activate();
    polyline([-travel * hand, 27, 0], [(length - travel) * hand, 27, 0], [(length - travel) * hand, 27, 78], [-travel * hand, 27, 78], [-travel * hand, 27, 0]).name('drawerLine');
}

//// ANCHORS ////

// Where place() puts it: on the side of the cabinet, above its floor, with y up
$anchor('seat', [length/2 * hand, 0, 0], { axis: '-z', turn: 'y', default: true });
$anchor('opening', [0, 0, 0], { axis: '-z', turn: 'y' });
$anchor('drawer', [(length/2 - travel) * hand, 27, 37], { axis: 'y', turn: 'x' }); // the bottom of the drawer lies here

// the holes for the screws in the side of the cabinet
holes.forEach((x, i) => $anchor('hole' + (i + 1), [x * hand, line1, sheet], { axis: 'z' }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: 80, featureAngle: 25, projectionLines: false });
    views.getAnnotations().forEach(dim => dim.roundDecimals = 0);
    return {
        views: views,
        iso: solids.iso([-1, -1, 1], { dims: false, featureAngle: 25 }),
    };
});

docs.create('spec')
    .pipeline('spec')
    .page('spec').size('A4').orientation('landscape').padding('1cm')
    .titleblock({
        title: 'Undermount slide',
        description: `For a drawer of ${$SIZE} ${us ? 'in' : 'mm'}, ${$HAND}, full extension${$OPEN ? `, ${$OPEN}% pulled out` : ''}. The drawer is 42 mm narrower inside than the opening.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

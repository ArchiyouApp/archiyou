// drawer_slide
// Ball-bearing slide between the side of a drawer and the side of a cabinet, that pulls out all the way.
// The side of the cabinet is at z = 0. The front end is at x = 0, the slide goes back along x. The drawer comes out to -x.

//// SIZES ////
// length: [holes in the cabinet part from its front end, holes in the drawer part]. The slide sits 2 mm behind the front of the cabinet

EU = { // mm
    300: [[35, 163, 259],           [35, 277]],
    350: [[35, 163, 259],           [35, 327]],
    400: [[35, 163, 259, 355],      [35, 377]],
    450: [[35, 163, 259, 387],      [35, 427]],
    500: [[35, 163, 259, 387, 451], [35, 477]],
    550: [[35, 163, 259, 387, 451, 515], [35, 527]],
};
US = { // by the size in inch: [holes in the cabinet part, holes in the drawer part, length], in mm: the slides are the same
    12: [[35, 163, 259],      [35, 131, 277],      300],
    14: [[35, 163, 259],      [35, 163, 327],      350],
    16: [[35, 163, 259, 355], [35, 163, 377],      400],
    18: [[35, 163, 259, 387], [35, 163, 355, 427], 450],
    20: [[35, 163, 259, 451], [35, 163, 355, 477], 500],
    22: [[35, 163, 259, 387, 483], [35, 163, 355, 451, 527], 550],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 1, default: us ? 18 : 450, options: Object.keys(sizes).map(Number) });
$PARAMS.define('OPEN', 'number', { label: 'Pulled out (%)', order: 2, default: 0, min: 0, max: 100, step: 5 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('300 mm', { LOCALE: 'EU', SIZE: 300, OPEN: 0 });
$PARAMS.preset('400 mm', { LOCALE: 'EU', SIZE: 400, OPEN: 0 });
$PARAMS.preset('450 mm', { LOCALE: 'EU', SIZE: 450, OPEN: 0 });
$PARAMS.preset('500 mm', { LOCALE: 'EU', SIZE: 500, OPEN: 0 });
$PARAMS.preset('500 mm, open', { LOCALE: 'EU', SIZE: 500, OPEN: 100 });
$PARAMS.preset('14 in', { LOCALE: 'US', SIZE: 14, OPEN: 0 });
$PARAMS.preset('18 in', { LOCALE: 'US', SIZE: 18, OPEN: 0 });
$PARAMS.preset('20 in', { LOCALE: 'US', SIZE: 20, OPEN: 0 });
$PARAMS.preset('22 in', { LOCALE: 'US', SIZE: 22, OPEN: 0 });

//// SIZES IN MM ////

length = us ? sizes[$SIZE][2] : $SIZE;
[cabinetHoles, drawerHoles] = sizes[$SIZE];
travel = length * $OPEN / 100;      // of the drawer, the part in the middle goes half as far
wide = 12.7;                        // the room between drawer and cabinet

// Three channels in each other, measured from a section: [name, height, from the cabinet, to, thickness of the sheet, how far out, open to the drawer or to the cabinet]
channels = [
    ['cabinetPart', 45.7, 0, 11.1, 1.2, 0, 1],
    ['middlePart', 35.5, 2, 11, 1.2, travel / 2, 1],
    ['drawerPart', 24.5, 5, wide, 1.2, travel, -1],
];

//// BODY ////

[outer, between, inner] = channels.map(([name, high, from, to, sheet, out, side], i) =>
{
    layer(name).color(['#aeb4bb', '#8d939b', '#c2c6cb'][i]);

    // The section of a channel: a back with two flanges, that end with a short lip at the detail 'high'.
    // The back of the first two is at the side of the cabinet, that of the last one at the side of the drawer
    [back, end] = side === 1 ? [from, to] : [to, from];
    lip = $DETAIL === 'high' ? 3 : 0;
    t = sheet * side;
    half = lip ? [[high/2, back], [high/2, end], [high/2 - lip, end], [high/2 - lip, end - t], [high/2 - sheet, end - t], [high/2 - sheet, back + t]]
        : [[high/2, back], [high/2, end], [high/2 - sheet, end], [high/2 - sheet, back + t]];
    outline = half.concat([...half].reverse().map(([y, z]) => [-y, z]), [half[0]]);
    return polyline(outline.map(([y, z]) => [-out, y, z])).hide().extrude(length, [1, 0, 0]).show().name(name);
});

if ($DETAIL === 'high')
{
    outer.subtract(collection(cabinetHoles.map(x => cylinder(2.3, 4).move(x, 0, -1).tmp())));
    inner.subtract(collection(drawerHoles.map(x => cylinder(2.2, 4).move(x - travel, 0, wide - 3).tmp())));
}

parts = collection(outer, between, inner);

if ($DETAIL === 'low')
{
    parts.hide();
    layer('cabinetPart');
    rectBetween([0, -45.7/2, 0], [length, 45.7/2, 0]).name('cabinetLine');
    layer('drawerPart');
    rectBetween([-travel, -24.5/2, wide], [length - travel, 24.5/2, wide]).name('drawerLine');
}

//// ANCHORS ////

// Where place() puts it: the middle of the cabinet part, with the slide along x and its front end at -x. The drawer comes against 'drawer'
$anchor('seat', [length/2, 0, 0], { axis: '-z', turn: 'x', default: true });
$anchor('opening', [0, 0, 0], { axis: '-z', turn: 'x' });
$anchor('drawer', [length/2 - travel, 0, wide], { axis: 'z', turn: 'x' });

// the holes for the screws in the cabinet
cabinetHoles.forEach((x, i) => $anchor('hole' + (i + 1), [x, 0, 1.2], { axis: 'z' }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: 60, featureAngle: 25, projectionLines: false });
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
        title: 'Drawer slide',
        description: `${$SIZE} ${us ? 'in' : 'mm'}, side-mounted, full extension${$OPEN ? `, ${$OPEN}% pulled out` : ''}. Keep 12.7 mm (1/2 in) free on each side of the drawer.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

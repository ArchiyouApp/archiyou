// undermount_slide
// Drawer slides that are hidden under the drawer, full extension: a rail on the side of the cabinet reaches under the drawer and carries its bottom.
// A pair, or one of the two. The left side of the cabinet is at z = 0, its floor at y = 0, the right side at z = WIDTH.
// 'hole' cuts the bores for it in the drawer. The front end is at x = 0, 3 mm behind the front of the cabinet, the slide goes back along x. The drawer comes out to -x.

//// SIZES ////
// Screw holes as groups in the rail, given by the last hole of the group from the front of the cabinet: [all groups, the ones that need a screw].
// The holes of a group are 9 mm apart: 4 in the first one, 2 in those at 69 and 284, 3 in the others

EU = { // by the nominal length in mm. The drawer is 10 mm shorter
    300: [[37, 69, 165, 261],      [37, 69, 261]],
    350: [[37, 69, 165, 261, 325], [37, 69, 261, 325]],
    400: [[37, 69, 165, 229, 357], [37, 69, 229, 357]],
    450: [[37, 69, 165, 261, 421], [37, 69, 261, 421]],
    500: [[37, 69, 261, 284, 453], [37, 69, 261, 453]],
    550: [[37, 69, 261, 284, 517], [37, 69, 261, 517]],
};
US = { // by the length of the drawer in inch, with the length of the rail. The sizes are in mm
    12: [[37, 69, 165, 261], [37, 69, 165, 261], 319],
    15: [[37, 69, 165, 357], [37, 69, 165, 357], 395],
    18: [[37, 69, 261, 453], [37, 69, 261, 453], 471],
    21: [[37, 69, 261, 517], [37, 69, 261, 517], 548],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // of the parameters: mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Drawer (inch)' : 'Length (mm)', order: 1, default: us ? 18 : 450, options: Object.keys(sizes).map(Number) });
$PARAMS.define('HAND', 'options', { label: 'Side', order: 2, default: 'pair', options: ['pair', 'left', 'right'] });

pair = $HAND === 'pair';
if (pair)
{
    $PARAMS.define('WIDTH', 'number', { label: us ? 'Inside width of the cabinet (inch)' : 'Inside width of the cabinet (mm)', order: 3, default: us ? 22.5 : 562, min: us ? 10 : 250, max: us ? 48 : 1200, step: us ? 0.125 : 1 });
}

$PARAMS.define('OPEN', 'number', { label: 'Pulled out (%)', order: 4, default: 0, min: 0, max: 100, step: 5 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 5, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('400 mm pair', { LOCALE: 'EU', SIZE: 400, HAND: 'pair', OPEN: 0 });
$PARAMS.preset('450 mm pair', { LOCALE: 'EU', SIZE: 450, HAND: 'pair', OPEN: 0 });
$PARAMS.preset('500 mm pair', { LOCALE: 'EU', SIZE: 500, HAND: 'pair', OPEN: 0 });
$PARAMS.preset('500 mm pair, open', { LOCALE: 'EU', SIZE: 500, HAND: 'pair', OPEN: 100 });
$PARAMS.preset('500 mm left', { LOCALE: 'EU', SIZE: 500, HAND: 'left', OPEN: 0 });
$PARAMS.preset('500 mm right', { LOCALE: 'EU', SIZE: 500, HAND: 'right', OPEN: 0 });
$PARAMS.preset('15 in pair', { LOCALE: 'US', SIZE: 15, HAND: 'pair', OPEN: 0 });
$PARAMS.preset('18 in pair', { LOCALE: 'US', SIZE: 18, HAND: 'pair', OPEN: 0 });
$PARAMS.preset('21 in pair', { LOCALE: 'US', SIZE: 21, HAND: 'pair', OPEN: 0 });
$PARAMS.preset('18 in left', { LOCALE: 'US', SIZE: 18, HAND: 'left', OPEN: 0 });

//// SIZES IN MM ////

high = $DETAIL === 'high';
back = 3;                                            // the rail starts this far behind the front of the cabinet
[groups, screws, usRail] = sizes[$SIZE];
rail = us ? usRail : $SIZE - 16;                     // length of the cabinet part
drawerEnd = (us ? $SIZE * unit : $SIZE - 10) - back; // the outside of the back of the drawer
long = drawerEnd + 10;                               // length of the drawer part, with the hook behind the drawer
total = Math.max(rail, long);
travel = (drawerEnd + back) * $OPEN / 100;           // of the drawer, the part in the middle goes half as far
rows = [37, 25];                                     // height of the two rows of holes above the floor of the cabinet
holeWide = 6.4;                                      // for a euro screw of 6.3 mm, or the head of a chipboard screw
inner = 53.7;                                        // how far the slide reaches from the side of the cabinet

// Three sections as points of z (away from the side of the cabinet) and y (above its floor), measured from a drawing.
// The rail: a leg on the side of the cabinet, 0.5 mm away from it around the holes, a foot, an edge up and a lip back.
// The two parts that run on it are channels upside down, with lips at the bottom
railLine = [[0, 0], [39.4, 0], [39.4, 15.5], [30, 15.5], [30, 13.9], [37.8, 13.9], [37.8, 1.6], [1.6, 1.6], [1.6, 17.5], [2.1, 18.3], [2.1, 42], [1.6, 42.8], [1.6, 48], [0, 48], [0, 42.8], [0.5, 42], [0.5, 18.3], [0, 17.5], [0, 0]];
middleLine = [[26.1, 4.6], [35, 4.6], [35, 6.1], [27.6, 6.1], [27.6, 20.2], [43, 20.2], [43, 4.6], [52, 4.6], [52, 6.1], [44.5, 6.1], [44.5, 21.7], [26.1, 21.7], [26.1, 4.6]];
drawerLine = [[21.2, 8.7], [25.2, 8.7], [25.2, 10.2], [22.7, 10.2], [22.7, 25.5], [49.7, 25.5], [49.7, 10.2], [46.5, 10.2], [46.5, 8.7], [51.2, 8.7], [51.2, 27], [21.2, 27], [21.2, 8.7]];
// the bends, as numbers of the points above: [outside, inside of the sheet]
bends = [[[0, 1, 2], [5, 6, 7]], [[0, 6, 10, 11], [3, 4, 5, 9]], [[0, 9, 10, 11], [3, 4, 5, 6]]];

//// BODY: THE LEFT SLIDE ////

// [layer, section, its bends, color, from, to]
[fixed, middle, moving] = [
    ['cabinetPart', railLine, bends[0], '#aeb4bb', 0, rail],
    ['middlePart', middleLine, bends[1], '#8d939b', 4 - travel/2, rail - travel/2],
    ['drawerPart', drawerLine, bends[2], '#c2c6cb', 3 - travel, long - travel],
].map(([name, points, [outside, inside], color, from, to]) =>
{
    layer(name).color(color);
    // At the detail 'high' a bend is round: three points on an arc in place of its corner, one towards each neighbour and one between them
    outline = points.flatMap(([z, y], i) =>
    {
        round = !high ? 0 : outside.includes(i) ? 2 : inside.includes(i) ? 0.5 : 0;
        if (!round) { return [[z, y]]; }
        [before, after] = [points[i - 1] ?? points.at(-2), points[i + 1]].map(p => [Math.sign(p[0] - z) * round, Math.sign(p[1] - y) * round]);
        return [before, [(before[0] + after[0]) * 0.293, (before[1] + after[1]) * 0.293], after].map(p => [z + p[0], y + p[1]]);
    });
    closed = outline.slice(0, -1); // its last point is the first corner again
    return polyline(closed.concat([closed[0]]).map(([z, y]) => [from, y, z])).hide().extrude(to - from, [1, 0, 0]).show().name(name);
});

// The screw holes in the rail: [from its front, height, group]. The last groups of the US slides have the upper row only
spots = groups.flatMap(end => Array.from({ length: { 37: 4, 69: 2, 284: 2 }[end] ?? 3 }, (_, i) => end - back - i * 9)
    .flatMap(x => rows.map(y => [x, y, end])))
    .filter(([x, y, end]) => !us || y === rows[0] || end < 100);

// The cuts are left out at the detail 'low', that shows lines only. Every side of a hole makes the model larger,
// and a pair has some 50 of them: 8 sides, or 12 at the detail 'high'
if ($DETAIL !== 'low')
{
    drill = polyline([[0, -1], [holeWide/2, -1], [holeWide/2, 3], [0, 3], [0, -1]].map(([r, z]) => [r, 0, z])).hide().revolve(360, [0, 0, 0], [0, 0, 1], high ? 12 : 8).tmp();
    fixed.subtract(collection(spots.map(([x, y]) => drill.copy().move(x, y, 0))).tmp());
    // the edge of the rail starts further back than its foot: there the front end of the drawer part comes down
    fixed.subtract(boxBetween([-1, 1.6, 29], [15, 17, 41]).tmp());
    // the opening for the pin of the lever, through both sides of the drawer part
    moving.subtract(boxBetween([75 - travel, 21.7, 20], [79 - travel, 25.5, 52]).tmp());
}

// The hook at the end of the drawer part, that goes 9 mm into a hole of 6 mm in the back of the drawer
hookEnd = drawerEnd - travel;
moving.union(boxBetween([hookEnd, 25.5, 24], [hookEnd + 2, 41, 32]).tmp());
moving.union(cylinder(2.5, 10).rotateY(-90, [0, 0, 0]).move(hookEnd + 1, 38, 28).tmp());

if (high)
{
    // openings for screws into the floor of the cabinet, through the bend of the rail
    [16, 37].forEach(x => fixed.subtract(boxBetween([x - back - 3.25, -1, -1], [x - back + 3.25, 8, 7]).tmp()));
    // the US rail has a slot in the lower row, to move it to the front or the back
    if (us) { fixed.subtract(boxBetween([19 - back, rows[1] - holeWide/2, -1], [28 - back, rows[1] + holeWide/2, 3]).tmp()); }
    // the drawer part: two square holes at the front, and the opening its hook was bent up from
    moving.subtract(boxBetween([14 - travel, 25, 34], [18 - travel, 28, 38]).tmp());
    moving.subtract(boxBetween([10 - travel, 15, 20], [14 - travel, 19, 23]).tmp());
    moving.subtract(boxBetween([hookEnd + 2, 25, 24], [long - travel + 1, 28, 32]).tmp());
}

// The plastic end of the drawer part, with legs around the parts it slides over
layer('plastic').color('#eceeee');
legs = high ? [[21.2, 24.5], [29.5, 31.5], [40, 42], [47.9, 51.2]] : [[21.2, 24.5], [47.9, 51.2]];
cap = boxBetween([-travel, 22, 21.2], [3 - travel, 27, 51.2]).name('cap');
legs.forEach(([from, to]) => cap.union(boxBetween([-travel, 7, from], [3 - travel, 23, to]).tmp()));

// The lever that locks the drawer: a pin through the drawer part into the side of the drawer, with a tab on its inside to pull it out
lever = boxBetween([73 - travel, 7, 51.3], [81 - travel, 25, inner]).name('lever');
lever.union(cylinder(1.8, inner - 13).move(77 - travel, 23.6, 12).tmp());

// The plate under the side of the drawer. The nut on it carries the side and sets its height, the pin goes into a hole in the side
layer('fitting').color('#7b8088');
plate = boxBetween([31 - travel, 10, 7], [59 - travel, 11.5, 21.2]).name('plate');
if (high) { plate.subtract(collection([35, 55].map(x => cylinder(1.8, 4).rotateX(-90, [0, 0, 0]).move(x - travel, 8, 12).tmp()))); }
pin = polyline([[0, 11.5], [5.5, 11.5], [5.5, 14], [3, 14], [3, 25], [1.8, 28], [0, 28], [0, 11.5]].map(([r, y]) => [45 - travel + r, y, 13]))
    .hide().revolve(360, [45 - travel, 0, 13], [45 - travel, 1, 13], high ? 24 : 16).show().name('pin');

// What has to be drilled in the drawer: for the pin in the bottom of its side, for the hook in its back, for the lever in the inside of its side
layer('hole').helper();
bores = [
    cylinder(3.2, 16).rotateX(-90, [0, 0, 0]).move(45 - travel, 14, 13).name('hole1'),
    cylinder(3, 11).rotateY(-90, [0, 0, 0]).move(hookEnd + 1, 38, 28).name('hole2'),
    cylinder(2.1, 10).move(77 - travel, 23.6, 11.5).name('hole3'),
];

slide = [['cabinetPart', fixed], ['middlePart', middle], ['drawerPart', moving], ['plastic', cap], ['plastic', lever], ['fitting', plate], ['fitting', pin]].concat(bores.map(bore => ['hole', bore]));

if ($DETAIL === 'low')
{
    slide.forEach(([, shape]) => shape.hide());
    layer('cabinetPart').activate();
    cabinetLine = rectBetween([0, 0, 0], [rail, 48, 0]).name('cabinetLine');
    layer('drawerPart').activate();
    topLine = polyline([-travel, 27, 7], [long - travel, 27, 7], [long - travel, 27, inner], [-travel, 27, inner], [-travel, 27, 7]).name('drawerLine');
    slide = slide.concat([['cabinetPart', cabinetLine], ['drawerPart', topLine]]);
}

//// THE RIGHT SLIDE ////
// The mirror image of the left one: across the middle of the cabinet, or in its place, with the front end at the other side

width = pair ? $WIDTH * unit : 0;

if (pair)
{
    slide = slide.concat(slide.map(([name, shape]) =>
    {
        layer(name).activate();
        return [name, shape.copy().mirrorZ(width/2).name(shape.name() + 'Right')];
    }));
}
if ($HAND === 'right') { slide.forEach(([, shape]) => shape.mirrorX(0)); }

//// ANCHORS ////

hand = $HAND === 'right' ? -1 : 1;

// Where place() puts it: on the (left) side of the cabinet, above its floor, with y up
$anchor('seat', [rail/2 * hand, 0, 0], { axis: '-z', turn: 'y', default: true });
$anchor('opening', [0, 0, 0], { axis: '-z', turn: 'y' });
$anchor('drawer', [(drawerEnd/2 - travel) * hand, 27, pair ? width/2 : 36], { axis: 'y', turn: 'x' }); // the bottom of the drawer lies here

// the holes that need a screw, from the front to the back, first those of the left slide
screws.forEach((x, i) => $anchor('hole' + (i + 1), [(x - back) * hand, rows[0], 2.1], { axis: 'z' }));
if (pair) { screws.forEach((x, i) => $anchor('hole' + (screws.length + i + 1), [x - back, rows[0], width - 2.1], { axis: '-z' })); }

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = collection(slide.filter(([name, shape]) => name !== 'hole' && shape.type === 'Solid').map(([, shape]) => shape)).copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: 80, featureAngle: 25, projectionLines: false, roundDecimals: 0 });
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
        description: `${us ? `For a drawer of ${$SIZE} in` : `${$SIZE} mm, for a drawer of ${$SIZE - 10} mm`}, ${$HAND}, full extension${$OPEN ? `, ${$OPEN}% pulled out` : ''}. The drawer is 42 mm narrower inside than the cabinet.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

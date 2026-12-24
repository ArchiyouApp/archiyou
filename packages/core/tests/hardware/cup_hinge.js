// cup_hinge
// Concealed hinge of a cabinet door: a cup sunk in the back of the door, with an arm along the side of the cabinet. For its plate see hinge_plate.
// The back of the door is at z = 0 with the cup in the middle of x and y. The edge of the door is at -x, the arm goes up along z: the door is shut.

//// SIZES ////
// type: [from the inside of the door edge to the side of the cabinet: overlay at a plate of height 0]. Negative for an inset door

EU = { full: 16, half: 6.5, inset: -2 };   // mm
US = EU;                                   // sold in mm too
// screw pattern: [distance between the screws, how far behind the middle of the cup, length of the flange, depth of the cup hole]
PATTERNS = { '45/9.5': [45, 9.5, 62, 13], '48/6': [48, 6, 62, 12], '52/5.5': [52, 5.5, 66, 11.2] };

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('TYPE', 'options', { label: 'Door', order: 1, default: 'full', options: ['full', 'half', 'inset'] });
$PARAMS.define('PATTERN', 'options', { label: 'Screws (mm)', order: 2, default: '45/9.5', options: Object.keys(PATTERNS) });
$PARAMS.define('TAB', 'number', { label: 'Door edge to cup (mm)', order: 3, default: 5, min: 3, max: 7, step: 0.5 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 4, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Full overlay', { LOCALE: 'EU', TYPE: 'full', PATTERN: '45/9.5', TAB: 5 });
$PARAMS.preset('Half overlay', { LOCALE: 'EU', TYPE: 'half', PATTERN: '45/9.5', TAB: 5 });
$PARAMS.preset('Inset', { LOCALE: 'EU', TYPE: 'inset', PATTERN: '45/9.5', TAB: 5 });
$PARAMS.preset('Full overlay, 48 mm', { LOCALE: 'EU', TYPE: 'full', PATTERN: '48/6', TAB: 5 });
$PARAMS.preset('Full overlay, 52 mm', { LOCALE: 'EU', TYPE: 'full', PATTERN: '52/5.5', TAB: 5 });
$PARAMS.preset('Full overlay US', { LOCALE: 'US', TYPE: 'full', PATTERN: '45/9.5', TAB: 5 });
$PARAMS.preset('Half overlay US', { LOCALE: 'US', TYPE: 'half', PATTERN: '45/9.5', TAB: 5 });
$PARAMS.preset('Inset US', { LOCALE: 'US', TYPE: 'inset', PATTERN: '45/9.5', TAB: 5 });

//// SIZES IN MM ////

[apart, behind, flange, deep] = PATTERNS[$PATTERN];
overlay = sizes[$TYPE] + ($TYPE === 'inset' ? 0 : $TAB - 5);
side = -17.5 - $TAB + overlay;    // x of the side of the cabinet
wide = 17;                        // width of the arm
long = 66.5;                      // how far the arm goes into the cabinet
arm = side + 16.5;                // x of the top of the arm at its end: it lies on the plate there
bend = 18 + Math.max(8, 15 - arm);

//// BODY ////

layer('cup').color('#b8bcc2');

high = $DETAIL === 'high';

// the cup with its flange on the door, and hollow
cup = cylinder(17.3, deep - 0.2).moveZ(0.2 - deep);
cup.union(boxBetween([-17.5, -flange/2, 0], [21.5, flange/2, 3]).tmp());
cup.subtract(cylinder(16, 40).moveZ(1.2 - deep).tmp());

// the holes for the screws
spots = [[behind, apart/2], [behind, -apart/2]];
spots.forEach(([x, y]) => cup.subtract(cylinder(2, 10).move(x, y, -3).tmp()));

layer('arm').color('#a7adb5');

// The arm seen from the side: out of the cup, and with a bend to the plate on the side of the cabinet
outline = [[15, 1.5 - deep], [15, 18], [arm, bend], [arm, long], [arm - 7, long], [arm - 7, bend - 2], [8, 16], [8, 1.5 - deep], [15, 1.5 - deep]];
lever = polyline(outline.map(([x, z]) => [x, -wide/2, z])).hide().extrude(wide, [0, 1, 0]).show();

if (high)
{
    // The arm is folded from sheet: hollow, and open to the side of the cabinet
    inner = [[13.5, 5], [13.5, 17.5], [arm - 1.5, bend - 0.5], [arm - 1.5, long + 1], [arm - 9, long + 1], [arm - 9, bend - 2], [6, 16], [6, 5], [13.5, 5]];
    lever.subtract(polyline(inner.map(([x, z]) => [x, 1.5 - wide/2, z])).tmp().extrude(wide - 3, [0, 1, 0]).tmp());

    // the two screws that set the door
    lever.subtract(cylinder(3, 20).rotateY(90, [0, 0, 0]).move(arm - 10, 0, long - 8).tmp());
    lever.subtract(cylinder(3, 20).rotateY(90, [0, 0, 0]).move(arm - 10, 0, long - 26).tmp());
}

parts = collection(cup, lever);

if ($DETAIL === 'low')
{
    parts.hide();
    layer('cup').activate();
    rectBetween([-17.5, -flange/2, 3], [21.5, flange/2, 3]).name('flangeLine');
    circle(17.3).moveZ(0.2 - deep).name('cupLine');
    layer('arm').activate();
    polyline([15, 0, 3], [15, 0, 18], [arm, 0, bend], [arm, 0, long], [arm - 7, 0, long]).name('armLine');
}

//// HOLE ////

// The holes to drill in the door. Helpers: hidden, no part of the model, and they come along with it: door.subtract(hinge.hole)
layer('hole').helper();
cylinder(17.5, deep).moveZ(-deep).name('hole1');
spots.forEach(([x, y], i) => cylinder(1.25, 10).move(x, y, -10).name('hole' + (i + 2)));

//// ANCHORS ////

// Where place() puts it: on the back of the door, with the edge of the door along y.
// 'side' is on the side of the cabinet, where the middle of the hinge plate comes: 37 mm behind the front
$anchor('entry', [0, 0, 0], { axis: '-z', turn: 'y', default: true });
$anchor('side', [side, 0, 37], { axis: '-x', turn: 'z' });
spots.forEach(([x, y], i) => $anchor('hole' + (i + 1), [x, y, 3], { axis: 'z' }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: 30, featureAngle: 25, projectionLines: false });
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
        title: 'Cup hinge',
        description: `For ${$TYPE === 'inset' ? 'an inset door' : 'a door with ' + $TYPE + ' overlay'}, cup 35 x ${deep} mm, screws ${$PATTERN}. Opens 110 degrees.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

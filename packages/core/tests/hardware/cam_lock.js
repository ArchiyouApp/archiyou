// cam_lock
// Connector for flat-pack furniture: a bolt in the face of one panel, and a cam in the other panel that pulls on its head.
// The joint is at z = 0. The bolt stands on the lying panel (below) and goes up into the edge of the standing one,
// the cam is in the face of the standing panel at y = 0, that panel is at y > 0.

//// SIZES ////
// thickness of the standing panel: [depth of the hole for the cam, from its face to the bolt]. The same metric sizes in the EU and the US

EU = { // mm
    12: [9.5,  6],
    15: [12,   7.5],
    16: [12.5, 8],
    18: [13.5, 9],
    19: [14,   9.5],
};
US = { // sold in mm too, by thickness of the panel in inch
    '1/2': [9.5,  6],
    '5/8': [12.5, 8],
    '3/4': [14,   9.5],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('PANEL', 'options', { label: us ? 'Panel with the cam (inch)' : 'Panel with the cam (mm)', order: 1, default: us ? '3/4' : 18, options: us ? ['1/2', '5/8', '3/4'] : [12, 15, 16, 18, 19] });
$PARAMS.define('REACH', 'options', { label: 'Edge to cam (mm)', order: 2, default: 34, options: [24, 34] });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('16 mm panel, 24', { LOCALE: 'EU', PANEL: 16, REACH: 24 });
$PARAMS.preset('16 mm panel, 34', { LOCALE: 'EU', PANEL: 16, REACH: 34 });
$PARAMS.preset('18 mm panel, 24', { LOCALE: 'EU', PANEL: 18, REACH: 24 });
$PARAMS.preset('18 mm panel, 34', { LOCALE: 'EU', PANEL: 18, REACH: 34 });
$PARAMS.preset('5/8 in panel, 24', { LOCALE: 'US', PANEL: '5/8', REACH: 24 });
$PARAMS.preset('5/8 in panel, 34', { LOCALE: 'US', PANEL: '5/8', REACH: 34 });
$PARAMS.preset('3/4 in panel, 24', { LOCALE: 'US', PANEL: '3/4', REACH: 24 });
$PARAMS.preset('3/4 in panel, 34', { LOCALE: 'US', PANEL: '3/4', REACH: 34 });

//// SIZES IN MM ////

[deep, middle] = sizes[$PANEL];   // the bolt is in the middle of the panel
reach = $REACH;
cam = 15;                         // diameter of the cam
camDeep = deep - 0.3;             // a little less deep than its hole
head = 7;                         // of the bolt
neck = 3.3;
barrel = 7;
threaded = 11;                    // length in the lying panel
thread = 6.2;
core = 4;                         // chosen, as the pitch of 2.4

//// BODY ////

layer('bolt').color('#b8bcc2');

high = $DETAIL === 'high';
out = high ? core/2 : thread/2; // without the thread itself, the medium bolt is as thick as the thread

// Half the outline of the bolt, from its head down: the head is in the middle of the cam, then the neck, the barrel and the thread
bolt = polyline([0, 0, reach + 3], [1.5, 0, reach + 3], [head/2, 0, reach + 1], [head/2, 0, reach - 1], [neck/2, 0, reach - 2.5], [neck/2, 0, reach - 9.5], [barrel/2, 0, reach - 9.51], [barrel/2, 0, 0],
    [out, 0, -0.01], [out, 0, 1.5 - threaded], [0, 0, -threaded], [0, 0, reach + 3])
    .revolve(360, [0, 0, 0], [0, 0, 1], 16);

if (high)
{
    path = helix(core/2, 7.2, 3 * 360, [0, 0, -9]).tmp();
    tooth = polyline([core*0.45, 0, -9.7], [thread/2, 0, -9], [core*0.45, 0, -8.3], [core*0.45, 0, -9.7]).tmp();
    bolt.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());
}
bolt.moveY(middle);

layer('cam').color('#c9ccd1');

// The cam: a short cylinder in the face of the panel, with a slot along its middle where the head and the neck of the bolt go in
housing = cylinder(cam/2, camDeep).rotateX(-90, [0, 0, 0]).moveZ(reach);
housing.subtract(boxBetween([-3.75, middle - 3.75, reach - 3.5], [3.75, middle + 3.75, reach + 3.5]).tmp());
housing.subtract(boxBetween([-2, middle - 2, reach - cam], [2, camDeep + 1, reach]).tmp());

if (high)
{
    // the cross for the screwdriver
    slot = boxBetween([-3.5, -1, reach - 0.6], [3.5, 2, reach + 0.6]).tmp();
    housing.subtract(slot).subtract(slot.copy().rotateY(90, [0, 0, reach]).tmp());
}

parts = collection(bolt, housing);

if ($DETAIL === 'low')
{
    parts.hide();
    layer('bolt').activate();
    line([0, middle, reach + cam/2], [0, middle, -threaded]).name('axis');
    layer('cam').activate();
    circle(cam/2).rotateX(90, [0, 0, 0]).moveZ(reach).name('front');
    circle(cam/2).rotateX(90, [0, 0, 0]).move(0, camDeep, reach).name('back');
}

//// HOLE ////

// The three holes to drill. Helpers: hidden, no part of the model, and they come along with it: panel.subtract(lock.hole)
layer('hole').helper();
cylinder(2.5, threaded + 0.5).move(0, middle, -threaded - 0.5).name('hole1'); // in the lying panel, for the thread
cylinder(4, reach).move(0, middle, 0).name('hole2');                         // in the edge of the standing panel, for the bolt
cylinder(cam/2, deep).rotateX(-90, [0, 0, 0]).moveZ(reach).name('hole3');    // in its face, for the cam

//// ANCHORS ////

// Where place() puts it: the bolt on the face of the lying panel, with the standing panel along x
$anchor('entry', [0, middle, 0], { axis: '-z', turn: 'x', default: true });
$anchor('edge', [0, middle, 0], { axis: 'z', turn: 'x' });
$anchor('cam', [0, 0, reach], { axis: '-y', turn: 'z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: 15, featureAngle: 25, projectionLines: false });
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
        title: 'Cam lock',
        description: `For a panel of ${$PANEL} ${us ? 'in' : 'mm'}, cam 15 mm at ${reach} mm from the edge. Joins panels of flat-pack furniture without glue.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

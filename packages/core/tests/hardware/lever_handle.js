// lever_handle
// Pair of door handles on round roses, with the square spindle between them and a latch in the edge of the door.
// The face of the door is at z = 0, the spindle runs down along z. The lever points along -x, the edge of the door is at +x.

//// SIZES ////
// type: [length of the lever, height above the door, diameter of the grip, rose diameter, thickness of the rose, spindle, thickness of the door,
//        from the spindle to the edge of the door, latch plate width, its height, bore of the latch, how far the latch comes out]
// Diameter of the grip and the size of the bolt are chosen

EU = { // mm
    '122 round': [122, 63, 19, 51, 10, 8, 40, 57, 25, 60, 25, 12],
    '125 round': [125, 63, 19, 52, 10, 8, 40, 57, 25, 60, 25, 12],
    '135 round': [135, 63, 19, 54, 10, 8, 44, 57, 25, 60, 25, 12],
};
US = { // inch
    'residential 2-3/8': [4.25, 2.25, 0.75, 2.625, 0.375, 0.315, 1.375, 2.375, 1,     2.25, 1, 0.5],
    'residential 2-3/4': [4.25, 2.25, 0.75, 2.625, 0.375, 0.315, 1.375, 2.75,  1.125, 2.25, 1, 0.5],
    'commercial 2-3/4':  [4.69, 2.25, 0.75, 3.344, 0.5,   0.315, 1.75,  2.75,  1.125, 2.25, 1, 0.5],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: 'Type', order: 1, default: us ? 'residential 2-3/8' : '125 round', options: Object.keys(sizes) });
$PARAMS.define('LATCH', 'boolean', { label: 'With latch', order: 2, default: us });
$PARAMS.define('DOOR', 'number', { label: us ? 'Thickness of the door (inch)' : 'Thickness of the door (mm)', order: 3, default: sizes[$SIZE][6], min: us ? 1.375 : 38, max: us ? 1.875 : 60, step: us ? 0.125 : 1 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 4, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('122 round', { LOCALE: 'EU', SIZE: '122 round', LATCH: false, DOOR: 40 });
$PARAMS.preset('125 round', { LOCALE: 'EU', SIZE: '125 round', LATCH: false, DOOR: 40 });
$PARAMS.preset('125 round with latch', { LOCALE: 'EU', SIZE: '125 round', LATCH: true, DOOR: 40 });
$PARAMS.preset('135 round', { LOCALE: 'EU', SIZE: '135 round', LATCH: false, DOOR: 44 });
$PARAMS.preset('Residential 2-3/8', { LOCALE: 'US', SIZE: 'residential 2-3/8', LATCH: true, DOOR: 1.375 });
$PARAMS.preset('Residential 2-3/4', { LOCALE: 'US', SIZE: 'residential 2-3/4', LATCH: true, DOOR: 1.375 });
$PARAMS.preset('Commercial 2-3/4', { LOCALE: 'US', SIZE: 'commercial 2-3/4', LATCH: true, DOOR: 1.75 });

//// SIZES IN MM ////

[length, reach, grip, rose, roseThick, spindle] = sizes[$SIZE].slice(0, 6).map(v => v * unit);
[backset, plateWide, plateHigh, tube, throwOut] = sizes[$SIZE].slice(7).map(v => v * unit);
door = $DOOR * unit;
middle = reach - grip/2;               // the middle of the grip above the door
high = $DETAIL === 'high';
faces = high ? 24 : 16;

//// BODY ////

layer('handle').color('#b8bcc2');

// Both handles are the same, one on each face: 1 on the face at z = 0, -1 turned over on the other one
handles = [1, -1].map(sign =>
{
    face = sign === 1 ? 0 : -door;

    // Half the outline of the rose, with the neck on it that ends in a ball, to turn around the z axis
    edge = high ? [[rose/2, 0], [rose/2, 0.7 * roseThick], [0.46 * rose, roseThick]] : [[rose/2, 0], [rose/2, roseThick]];
    ball = [0, 30, 60, 90].map(a => [grip/2 * Math.cos(a * Math.PI/180), middle + grip/2 * Math.sin(a * Math.PI/180)]);
    handle = polyline([[0, 0]].concat(edge, [[grip/2, roseThick]], ball, [[0, 0]]).map(([r, z]) => [r, 0, face + sign * z])).hide()
        .revolve(360, [0, 0, 0], [0, 0, 1], faces).show();

    // The lever: a bar along x, a little thinner than the neck. At the detail 'high' its end is rounded
    bar = 0.48 * grip;
    ends = high ? [[-length, 0.6 * bar], [0.12 * grip - length, 0.9 * bar], [0.3 * grip - length, bar]] : [[-length, bar]];
    lever = polyline([[-length, 0]].concat(ends, [[0, bar], [0, 0], [-length, 0]]).map(([x, r]) => [x, r, face + sign * middle])).tmp()
        .revolve(360, [0, 0, face + sign * middle], [1, 0, face + sign * middle], faces).tmp();
    return handle.union(lever);
});

layer('spindle').color('#8d939b');

rod = boxBetween([-spindle/2, -spindle/2, -door], [spindle/2, spindle/2, 0]);

parts = collection(...handles, rod);

if ($LATCH)
{
    layer('latch').color('#a7adb5');

    // the plate lies flush in the edge of the door, the tube behind it goes past the spindle
    axis = -door/2;
    plate = 4;
    latch = boxBetween([backset - plate, -plateHigh/2, axis - plateWide/2], [backset, plateHigh/2, axis + plateWide/2]);
    latch.union(cylinder(0.45 * tube, backset - plate + 14).rotateY(90, [0, 0, 0]).move(-13, 0, axis).tmp());

    // the opening for the spindle, with a little space around it
    latch.subtract(box(spindle + 0.4, spindle + 0.4, 2 * door).tmp());

    // the bolt: bevelled on one side, so that the door shuts by itself
    bolt = polyline([backset - 2, 0, axis - 0.22 * tube], [backset + throwOut, 0, axis - 0.22 * tube], [backset + throwOut, 0, axis - 0.1 * tube], [backset + 1, 0, axis + 0.22 * tube], [backset - 2, 0, axis + 0.22 * tube], [backset - 2, 0, axis - 0.22 * tube])
        .move(0, -0.37 * tube, 0).tmp().extrude(0.75 * tube, [0, 1, 0]).tmp();
    latch.union(bolt);

    parts = collection(...handles, rod, latch);
}

if ($DETAIL === 'low')
{
    parts.hide();
    layer('handle').activate();
    [reach, -door - reach].forEach((z, i) => rectBetween([-length, -grip/2, z], [grip/2, grip/2, z]).name('lever' + (i + 1)));
    circle(rose/2).name('rose1');
    circle(rose/2).moveZ(-door).name('rose2');
    line([0, 0, reach], [0, 0, -door - reach]).name('axis');
    if ($LATCH)
    {
        layer('latch').activate();
        polyline([backset, -plateHigh/2, axis - plateWide/2], [backset, plateHigh/2, axis - plateWide/2], [backset, plateHigh/2, axis + plateWide/2], [backset, -plateHigh/2, axis + plateWide/2], [backset, -plateHigh/2, axis - plateWide/2]).name('plate');
        line([0, 0, axis], [backset + throwOut, 0, axis]).name('bolt');
    }
}

//// HOLE ////

// What to cut from the door. Helpers: hidden, no part of the model, and they come along with it: door.subtract(handle.hole)
layer('hole').helper();
cross = us ? 2.125 * unit : 20;     // the hole through the door: large in the US, in the EU just around the spindle
cylinder(cross/2, door + 2).moveZ(-door - 1).name('hole1');

if ($LATCH)
{
    cylinder(tube/2, backset + 16).rotateY(90, [0, 0, 0]).move(-15, 0, -door/2).name('hole2');
    boxBetween([backset - 4, -plateHigh/2, -door/2 - plateWide/2], [backset + 1, plateHigh/2, -door/2 + plateWide/2]).name('hole3');
}

//// ANCHORS ////

// Where place() puts it, with the lever along x: handle.place({ at: [x, y, z], axis: 'y', turn: 'x' })
$anchor('seat', [0, 0, 0], { axis: '-z', turn: '-x', default: true });
$anchor('inside', [0, 0, -door], { axis: 'z', turn: '-x' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: rose, featureAngle: 25, projectionLines: false });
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
        title: 'Lever handle',
        description: `${us ? $SIZE[0].toUpperCase() + $SIZE.slice(1) : `Lever of ${length} mm on a round rose of ${rose} mm`}, ${us ? `door ${$DOOR} in` : `spindle ${spindle} mm, door ${door} mm`}${$LATCH ? ', with latch' : ''}. Pair of handles for an inside door.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

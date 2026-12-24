// door_lock
// EU: mortise lock, a steel case in the edge of the door, with a profile cylinder. US: bored deadbolt with a round housing.
// The face of the door is at z = 0, its edge at x = 0, the door is at x < 0. y is up.

//// SIZES ////

// type: [backset, centres of handle and cylinder, height of the case, its depth, its thickness, height of the front plate, its width, its thickness, throw of the bolt, throw of the latch]
EU = { // mm. Thickness of the light cases, and the size of the bolts, are chosen
    light:    [55, 72, 145, 80, 14, 235, 20, 3, 10, 10],
    interior: [55, 72, 155, 85, 14, 235, 20, 3, 10, 10],
    cylinder: [55, 72, 165, 84, 15, 235, 24, 3, 20, 12],
};
// type: [backset, bore through the door, bore in the edge, plate width, its height, throw of the bolt, diameter of the housing, of its front, how far it stands out]
US = { // inch. The section of the bolt is chosen
    '2-3/8':        [2.375, 2.125, 1, 1,     2.25, 1, 2.5,   1.875, 1],
    '2-3/4':        [2.75,  2.125, 1, 1.125, 2.25, 1, 2.5,   1.875, 1],
    '2-3/8 modern': [2.375, 2.125, 1, 1,     2.25, 1, 2.688, 2.688, 0.688],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Backset (inch)' : 'Type', order: 1, default: us ? '2-3/8' : 'cylinder', options: Object.keys(sizes) });
$PARAMS.define('DOOR', 'number', { label: us ? 'Thickness of the door (inch)' : 'Thickness of the door (mm)', order: 2, default: us ? 1.75 : 40, min: us ? 1.375 : 38, max: us ? 1.875 : 70, step: us ? 0.125 : 1 });
$PARAMS.define('LOCKED', 'boolean', { label: 'Bolt out', order: 3, default: true });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 4, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Light interior', { LOCALE: 'EU', SIZE: 'light', DOOR: 40, LOCKED: true });
$PARAMS.preset('Interior', { LOCALE: 'EU', SIZE: 'interior', DOOR: 40, LOCKED: true });
$PARAMS.preset('With cylinder', { LOCALE: 'EU', SIZE: 'cylinder', DOOR: 40, LOCKED: true });
$PARAMS.preset('With cylinder, front door', { LOCALE: 'EU', SIZE: 'cylinder', DOOR: 54, LOCKED: true });
$PARAMS.preset('Deadbolt 2-3/8', { LOCALE: 'US', SIZE: '2-3/8', DOOR: 1.75, LOCKED: true });
$PARAMS.preset('Deadbolt 2-3/4', { LOCALE: 'US', SIZE: '2-3/4', DOOR: 1.75, LOCKED: true });
$PARAMS.preset('Deadbolt 2-3/8 modern', { LOCALE: 'US', SIZE: '2-3/8 modern', DOOR: 1.375, LOCKED: true });

//// SIZES IN MM ////

door = $DOOR * unit;
axis = -door / 2;                  // the middle of the door
high = $DETAIL === 'high';
faces = high ? 24 : 16;

//// BODY ////

if (us)
{
    [backset, bore, edgeBore, plateWide, plateHigh, throwOut, ring, front, out] = sizes[$SIZE].map(v => v * unit);
    plate = 4;                              // thickness of the plate in the edge
    bolt = $LOCKED ? throwOut : 1;          // how far the bolt stands out

    layer('housing').color('#c9b27a');

    // the housing on the outside: narrower to its front, with the plug for the key
    outside = polyline([0, 0, 0], [ring/2, 0, 0], [ring/2, 0, 0.3 * out], [front/2, 0, out], [0, 0, out], [0, 0, 0]).hide().revolve(360, [0, 0, 0], [0, 0, 1], faces).show().moveX(-backset);

    // the plate on the inside, with the turn piece: its size chosen
    inside = polyline([0, 0, -door], [ring/2, 0, -door], [ring/2, 0, -door - 8], [0, 0, -door - 8], [0, 0, -door]).hide().revolve(360, [0, 0, 0], [0, 0, 1], faces).show().moveX(-backset);
    inside.union(boxBetween([-backset - 4, -18, -door - 26], [-backset + 4, 18, -door - 7]).tmp());

    if (high)
    {
        // the slot for the key
        outside.subtract(boxBetween([-backset - 1.2, -4.5, out - 6], [-backset + 1.2, 4.5, out + 1]).tmp());
    }

    layer('case').color('#a7adb5');

    // the plate in the edge of the door, the tube behind it, and the bolt
    lock = boxBetween([-plate, -plateHigh/2, axis - plateWide/2], [0, plateHigh/2, axis + plateWide/2]);
    lock.union(cylinder(0.45 * edgeBore, backset - plate + 11).rotateY(90, [0, 0, 0]).move(-backset - 10, 0, axis).tmp());
    lock.union(boxBetween([-plate/2, -0.47 * unit, axis - 0.3125 * unit], [bolt, 0.47 * unit, axis + 0.3125 * unit]).tmp());

    parts = collection(outside, inside, lock);
    [low, top, left, right, down, up] = [-ring/2, ring/2, -backset - ring/2, bolt, -door - 26, out];
}
else
{
    [backset, centres, caseHigh, caseDeep, caseThick, plateHigh, plateWide, plate, throwOut, latchOut] = sizes[$SIZE];
    bolt = $LOCKED ? throwOut : 1;          // how far the bolt stands out
    [caseTop, caseLow] = [60, 60 - caseHigh];   // the spindle of the handle is at y = 0, 60 below the top of the case (chosen)
    plateMid = (caseTop + caseLow) / 2;

    layer('case').activate().color('#a7adb5');

    // the case behind the front plate, with the latch above and the bolt below
    lock = boxBetween([-caseDeep, caseLow, axis - caseThick/2], [0, caseTop, axis + caseThick/2]);
    lock.union(boxBetween([-plate, plateMid - plateHigh/2, axis - plateWide/2], [0, plateMid + plateHigh/2, axis + plateWide/2]).tmp());
    lock.union(polyline([-5, 0, axis - 6], [latchOut, 0, axis - 6], [latchOut, 0, axis - 3], [0.5, 0, axis + 6], [-5, 0, axis + 6], [-5, 0, axis - 6]).moveY(-17).tmp().extrude(34, [0, 1, 0]).tmp());
    lock.union(boxBetween([-5, -centres - 12, axis - 4], [bolt, -centres + 22, axis + 4]).tmp());

    // the square hole for the spindle of the handle, 8 mm
    lock.subtract(box(8.2, 8.2, 60).move(-backset, 0, axis).tmp());

    // The profile of the cylinder: a circle of 17 with a web of 10 below it, 33 high in all. Here from the point where the web meets the circle
    round = [-54, -30, 0, 30, 60, 90, 120, 150, 180, 210, 234].map(a => [8.5 * Math.cos(a * Math.PI/180), 8.5 * Math.sin(a * Math.PI/180)]);
    profile = round.concat([[-5, -19.5], [-3.5, -23], [0, -24.5], [3.5, -23], [5, -19.5], round[0]]);

    // the opening for it in the case, a little wider
    lock.subtract(polyline(profile.map(([x, y]) => [x * 1.08 - backset, y * 1.03 - centres, axis - 30])).tmp().extrude(60, [0, 0, 1]).tmp());

    parts = collection(lock);
    [low, top, left, right, down, up] = [plateMid - plateHigh/2, plateMid + plateHigh/2, -caseDeep, Math.max(bolt, latchOut), axis - plateWide/2, axis + plateWide/2];

    if ($SIZE === 'cylinder')
    {
        layer('cylinder').color('#c9b27a');

        // the cylinder stands 3 mm out of the door on both sides
        barrel = polyline(profile.map(([x, y]) => [x - backset, y - centres, -door - 3])).hide().extrude(door + 6, [0, 0, 1]).show();

        if (high)
        {
            // the slots for the key
            [3 - 25, -door - 4].forEach(z => barrel.subtract(boxBetween([-backset - 1.2, -centres - 4.5, z], [-backset + 1.2, -centres + 4.5, z + 23]).tmp()));
        }

        parts = collection(lock, barrel);
        [down, up] = [-door - 3, 3];
    }
}

if ($DETAIL === 'low')
{
    parts.hide();
    layer('case').activate();
    rectBetween([left, low, axis], [0, top, axis]).name('outline');
    line([0, us ? 0 : -centres, axis], [right, us ? 0 : -centres, axis]).name('bolt');
    layer(us ? 'housing' : 'cylinder');
    line([-backset, us ? 0 : -centres, down], [-backset, us ? 0 : -centres, up]).name('axis');
}

//// HOLE ////

// What to cut from the door. Helpers: hidden, no part of the model, and they come along with it: door.subtract(lock.hole)
layer('hole').helper();

if (us)
{
    cylinder(bore/2, door + 2).move(-backset, 0, -door - 1).name('hole1');
    cylinder(edgeBore/2, backset + 12).rotateY(90, [0, 0, 0]).move(-backset - 11, 0, axis).name('hole2');
    boxBetween([-plate, -plateHigh/2, axis - plateWide/2], [1, plateHigh/2, axis + plateWide/2]).name('hole3');
}
else
{
    boxBetween([-caseDeep - 3, caseLow - 2, axis - caseThick/2 - 0.5], [1, caseTop + 2, axis + caseThick/2 + 0.5]).name('hole1');
    boxBetween([-plate, plateMid - plateHigh/2, axis - plateWide/2], [1, plateMid + plateHigh/2, axis + plateWide/2]).name('hole2');
    cylinder(10, door + 2).move(-backset, 0, -door - 1).name('hole3');
    // through the door for the cylinder
    if ($SIZE === 'cylinder') { boxBetween([-backset - 9, -centres - 26, -door - 1], [-backset + 9, -centres + 9, 1]).name('hole4'); }
}

//// ANCHORS ////

// Where place() puts it: the middle of its plate on the edge of the door, with y up. 'handle' is where the spindle of the handle goes
$anchor('seat', [0, us ? 0 : plateMid, axis], { axis: '-x', turn: 'y', default: true });
$anchor('lock', [-backset, us ? 0 : -centres, up], { axis: 'z', turn: 'y' });
if (!us) { $anchor('handle', [-backset, 0, axis + caseThick/2], { axis: 'z', turn: 'y' }); }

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
        title: us ? 'Deadbolt' : 'Mortise lock',
        description: us ? `Backset ${$SIZE} in, door ${$DOOR} in. Bored lock with a round housing outside and a turn piece inside.` : `Backset ${backset}, centres ${centres} mm, front plate ${plateHigh} x ${plateWide} mm, door ${door} mm. Lies in the edge of the door.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

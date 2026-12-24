// adjustable_leg
// Plastic leg under a kitchen cabinet, that screws in and out to set the height.
// The floor is at z = 0, the plate is on top.

//// SIZES ////
// size: [height, lowest, highest]

EU = { // mm
    80:  [80,  70,  98],
    100: [100, 90,  118],
    120: [120, 110, 138],
    150: [150, 140, 168],
    180: [180, 170, 200],
};
US = { // inch: the same legs
    '3-1/8': [3.125, 2.75, 3.875],
    '4':     [4,     3.5,  4.625],
    '4-3/4': [4.75,  4.375, 5.5],
    '6':     [6,     5.5,  6.625],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Size (inch)' : 'Size (mm)', order: 1, default: us ? '4' : 100, options: us ? ['3-1/8', '4', '4-3/4', '6'] : [80, 100, 120, 150, 180] });
[normal, lowest, highest] = sizes[$SIZE];
$PARAMS.define('HEIGHT', 'number', { label: us ? 'Height (inch)' : 'Height (mm)', order: 2, default: normal, min: lowest, max: highest, step: us ? 0.125 : 1 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('80 mm', { LOCALE: 'EU', SIZE: 80, HEIGHT: 80 });
$PARAMS.preset('100 mm', { LOCALE: 'EU', SIZE: 100, HEIGHT: 100 });
$PARAMS.preset('120 mm', { LOCALE: 'EU', SIZE: 120, HEIGHT: 120 });
$PARAMS.preset('150 mm', { LOCALE: 'EU', SIZE: 150, HEIGHT: 150 });
$PARAMS.preset('4 in', { LOCALE: 'US', SIZE: '4', HEIGHT: 4 });
$PARAMS.preset('4-3/4 in', { LOCALE: 'US', SIZE: '4-3/4', HEIGHT: 4.75 });
$PARAMS.preset('6 in', { LOCALE: 'US', SIZE: '6', HEIGHT: 6 });

//// SIZES IN MM ////

height = $HEIGHT * unit;
tube = 35;             // diameter of the tube
foot = 78;             // diameter of the foot on the floor
footHigh = 44;
side = 78;             // of the square plate (chosen: 7 mm around the holes)
thick = 4;             // of the plate (chosen)
socket = 25;           // height of the plate with the socket for the tube
apart = 64;            // between the pins
pin = 10;              // diameter of the pins that go up into the cabinet
pinLong = 11;
under = height - socket;
spots = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [x * apart/2, y * apart/2]);
high = $DETAIL === 'high';
faces = high ? 32 : 16;

//// BODY ////

layer('plate').color('#3d4045');

plate = boxBetween([-side/2, -side/2, height - thick], [side/2, side/2, height]);
plate.union(cylinder(tube/2 + 4, socket - 1).moveZ(under).tmp());
plate.subtract(cylinder(tube/2, socket - thick).moveZ(under - 1).tmp());
spots.forEach(([x, y]) => plate.union(cylinder(pin/2, pinLong + 1).move(x, y, height - 1).tmp()));

if (high)
{
    // ribs between the socket and the corners of the plate
    [45, 135].forEach(a =>
    {
        rib = polyline([42, -1, height - thick + 1], [42, -1, height - thick - 2], [tube/2 + 2, -1, under + 2], [tube/2 + 2, -1, height - thick + 1], [42, -1, height - thick + 1]).tmp().extrude(2, [0, 1, 0]).tmp();
        plate.union(rib.copy().rotateZ(a, [0, 0, 0]).tmp());
        plate.union(rib.copy().rotateZ(a + 180, [0, 0, 0]).tmp());
    });
}

layer('foot').color('#4a4e54');

// Half the outline of the foot and its tube, to turn around the z axis: a bell, from the floor to the tube, hollow below at the detail 'high'
bell = [[foot/2, 0], [foot/2, 4], [0.36 * foot, 0.3 * footHigh], [0.27 * foot, 0.65 * footHigh], [tube/2 + 2, footHigh], [tube/2 - 0.1, footHigh], [tube/2 - 0.1, under + socket - thick - 2], [0, under + socket - thick - 2]];
hollow = high ? [[0, 0.5 * footHigh], [0.2 * foot, 0.5 * footHigh], [0.3 * foot, 0.2 * footHigh], [foot/2 - 4, 0]] : [[0, 0]];
leg = polyline(hollow.concat(bell, [hollow[0]]).map(([r, z]) => [r, 0, z])).revolve(360, [0, 0, 0], [0, 0, 1], faces);

parts = collection(plate, leg);

if ($DETAIL === 'low')
{
    parts.hide();
    layer('plate').activate();
    rectBetween([-side/2, -side/2, height], [side/2, side/2, height]).name('plateLine');
    layer('foot').activate();
    circle(foot/2).name('footLine');
    line([0, 0, 0], [0, 0, height + pinLong]).name('axis');
}

//// HOLE ////

// The holes for the pins in the bottom of the cabinet. Helpers: hidden, no part of the model, and they come along with it: bottom.subtract(leg.hole)
layer('hole').helper();
spots.forEach(([x, y], i) => cylinder(pin/2, pinLong + 1).move(x, y, height).name('hole' + (i + 1)));

//// ANCHORS ////

// Where place() puts it: under the bottom of the cabinet, leg.place(bottom.select('F||bottom'))
$anchor('seat', [0, 0, height], { axis: 'z', turn: 'x', default: true });
$anchor('floor', [0, 0, 0], { axis: '-z', turn: 'x' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: 40, featureAngle: 25, projectionLines: false });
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
        title: 'Adjustable leg',
        description: `Size ${$SIZE} ${us ? 'in' : 'mm'}, from ${lowest} to ${highest}, here ${$HEIGHT}. Carries a kitchen cabinet behind the plinth, four or more for each.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

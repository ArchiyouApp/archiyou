// anchor_bolt
// Bolt cast into a concrete foundation, its end bent to a hook, or with a head. Holds down sole plates and post bases.
// The top of the concrete is at z = 0: the bolt goes down into it, the thread stands out.

//// SIZES ////
// size: [diameter, thread pitch, length of the thread, nut across flats, height of the nut, washer diameter, thickness of the washer, length of the hook, [lengths]]

EU = { // mm, DIN 529. The hook is chosen: 4 times the diameter
    M12: [12, 1.75, 30, 18, 10.8, 24, 2.5, 48, [160, 200, 250, 320]],
    M16: [16, 2,    40, 24, 14.8, 30, 3,   64, [200, 250, 320, 400, 500]],
    M20: [20, 2.5,  50, 30, 18,   37, 3,   80, [250, 320, 400, 500, 630]],
    M24: [24, 3,    60, 36, 21.5, 44, 4,   96, [320, 400, 500, 630, 800]],
};
US = { // inch. Washers are the usual flat ones
    '1/2': [0.5,   1/13, 2,    0.75,   0.438, 1.0625, 0.095, 1.5, [6, 8, 10, 12]],
    '5/8': [0.625, 1/11, 3.75, 0.9375, 0.547, 1.3125, 0.095, 2,   [8, 10, 12]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('TYPE', 'options', { label: 'End', order: 1, default: 'L', options: ['L', 'J', 'head'] });
$PARAMS.define('SIZE', 'options', { label: us ? 'Diameter (inch)' : 'Diameter', order: 2, default: us ? '1/2' : 'M16', options: Object.keys(sizes) });

lengths = sizes[$SIZE][8];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 3, default: lengths[2], options: lengths });
$PARAMS.define('PLATE', 'number', { label: us ? 'Fixes a thickness of (inch)' : 'Fixes a thickness of (mm)', order: 4, default: us ? 1.5 : 10, min: 0, max: us ? 1.5 : 15, step: us ? 0.25 : 1 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 5, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('L M12x200', { LOCALE: 'EU', TYPE: 'L', SIZE: 'M12', LENGTH: 200, PLATE: 10 });
$PARAMS.preset('L M16x320', { LOCALE: 'EU', TYPE: 'L', SIZE: 'M16', LENGTH: 320, PLATE: 10 });
$PARAMS.preset('L M20x400', { LOCALE: 'EU', TYPE: 'L', SIZE: 'M20', LENGTH: 400, PLATE: 15 });
$PARAMS.preset('Head M16x250', { LOCALE: 'EU', TYPE: 'head', SIZE: 'M16', LENGTH: 250, PLATE: 10 });
$PARAMS.preset('L 1/2 x 8', { LOCALE: 'US', TYPE: 'L', SIZE: '1/2', LENGTH: 8, PLATE: 1.5 });
$PARAMS.preset('L 1/2 x 10', { LOCALE: 'US', TYPE: 'L', SIZE: '1/2', LENGTH: 10, PLATE: 1.5 });
$PARAMS.preset('L 5/8 x 12', { LOCALE: 'US', TYPE: 'L', SIZE: '5/8', LENGTH: 12, PLATE: 1.5 });
$PARAMS.preset('J 1/2 x 10', { LOCALE: 'US', TYPE: 'J', SIZE: '1/2', LENGTH: 10, PLATE: 1.5 });

//// SIZES IN MM ////

[d, pitch, threaded, flats, nutHigh, washerWide, washerThick, hook] = sizes[$SIZE].slice(0, 8).map(v => v * unit);
length = $LENGTH * unit;
plate = $PLATE * unit;                       // what lies on the concrete, under the washer
corner = flats / Math.sqrt(3);               // middle of the nut to a corner
nutTop = plate + washerThick + nutHigh;
top = nutTop + 2 * pitch;                    // the bolt stands out of the nut by two turns
bottom = top - length;
core = d - 1.227 * pitch;                    // root of the thread

//// BODY ////

layer('bolt').color('#8d939b');

high = $DETAIL === 'high';
faces = high ? 24 : 16;
out = high ? core/2 : d/2;    // without the thread itself, the medium bolt is as thick as the thread
threadEnd = top - threaded;

// The radius to the middle of the bar in the bend, the middle of that bend, and its angles: a quarter for L, half a circle for J.
// The radius is chosen: 1.5 times the diameter
radius = 1.5 * d;
low = bottom + d/2 + radius;
// The bend is drawn in straight pieces of 10 degrees that touch the real one: so the corners lie a little outside it, and the lowest piece is level
angles = Array($TYPE === 'J' ? 18 : 9).fill(0).map((v, i) => 5 + i * 10);
outer = radius / Math.cos(5 * Math.PI/180);
bend = angles.map(a => [radius - outer * Math.cos(a * Math.PI/180), 0, low - outer * Math.sin(a * Math.PI/180)]);
last = $TYPE === 'J' ? [2 * radius, 0, low + d] : [hook - d/2, 0, bottom + d/2];

// the bar is straight down to here, a little into the thread to merge well
barTop = threadEnd + 0.01;

if ($TYPE === 'head')
{
    // a forged head at the end: 2.4 times the diameter (chosen)
    bolt = polyline([0, 0, barTop], [d/2, 0, barTop], [d/2, 0, bottom + 0.6 * d], [1.2 * d, 0, bottom + 0.6 * d - 0.01], [1.2 * d, 0, bottom], [0, 0, bottom], [0, 0, barTop])
        .revolve(360, [0, 0, 0], [0, 0, 1], faces);
}
else
{
    // a circle, swept along the bent line
    section = circle(d/2).moveZ(barTop).hide();
    bolt = section.sweep(polyline([[0, 0, barTop]].concat(bend, [last])).tmp()).show().name('bolt');
}

// the part with the thread
stud = polyline([0, 0, top], [0.42 * d, 0, top], [out, 0, top - 0.1 * d], [out, 0, threadEnd], [0, 0, threadEnd], [0, 0, top]).tmp().revolve(360, [0, 0, 0], [0, 0, 1], faces).tmp();
bolt.union(stud);

if (high)
{
    // The thread: a tooth swept along a helix, 12 turns at most. More is slow and does not show more
    turns = Math.min(12, Math.floor(threaded / pitch) - 2);
    z = top - 0.1 * d - (turns + 0.5) * pitch;
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.47, 0, z - pitch*0.45], [d/2, 0, z], [core*0.47, 0, z + pitch*0.45], [core*0.47, 0, z - pitch*0.45]).tmp();
    bolt.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());
}

layer('nut').color('#b8bcc2');

washer = polyline([0.52 * d, 0, plate], [washerWide/2, 0, plate], [washerWide/2, 0, plate + washerThick], [0.52 * d, 0, plate + washerThick], [0.52 * d, 0, plate])
    .revolve(360, [0, 0, 0], [0, 0, 1], faces);

hexagon = polyline([0, 60, 120, 180, 240, 300, 0]
    .map(a => [corner * Math.cos(a * Math.PI/180), corner * Math.sin(a * Math.PI/180), plate + washerThick])).hide();
nut = hexagon.extrude(nutHigh, [0, 0, 1]);
nut.subtract(cylinder(0.51 * d, nutHigh + 2).moveZ(plate + washerThick - 1).tmp());

parts = collection(bolt, washer, nut);

if ($DETAIL === 'low')
{
    parts.hide();
    layer('bolt').activate();
    line([0, 0, top], [0, 0, bottom]).name('shank');
    end = $TYPE === 'head' ? circle(1.2 * d).moveZ(bottom) : polyline(bend.concat([last])).moveX($TYPE === 'J' ? d/2 : 0);
    layer('nut').activate();
    circle(washerWide/2).moveZ(plate).name('washer');
}

//// HOLE ////

// The bolt is cast in, so the concrete needs no hole. This one is for the sole plate on top of it, with 1.5 mm of space around the bolt.
// A helper: hidden, no part of the model, and it comes along with it: soleplate.subtract(bolt.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [d/2 + 1.5, 0, 0], [d/2 + 1.5, 0, plate + 1], [0, 0, plate + 1], [0, 0, 0]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// Where place() puts it, with the hook along x: bolt.place(foundation.select('F||top')). The washer bears on 'bearing'
$anchor('entry', [0, 0, 0], { axis: '-z', turn: 'x', default: true });
$anchor('bearing', [0, 0, plate], { axis: '-z', turn: 'x' });
$anchor('head', [0, 0, top], { axis: 'z', turn: 'x' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: washerWide, featureAngle: 25, projectionLines: false });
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
        title: 'Anchor bolt',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, ${$TYPE === 'head' ? 'with a head' : $TYPE + ' shape'}, with washer and nut. Cast into a foundation to hold down sole plates and post bases.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

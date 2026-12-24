// sleeve_anchor
// Anchor with a sleeve that goes through the part it fixes into the wall.
// EU: frame fixing, a long nylon plug with its screw. US: sleeve anchor, a steel sleeve around a stud with a nut.
// The collar or washer bears on z = 0, the anchor points down.

//// SIZES ////

// size: [drill diameter, collar diameter, thickness of the collar, screw diameter, length of its thread, screw head diameter, [lengths of the plug]]
EU = { // mm, by drill diameter. Collar of size 8 chosen
    8:  [8,  14, 1.8, 6, 53, 11, [80, 100, 120, 140]],
    10: [10, 18, 1.8, 7, 70, 14, [80, 100, 120, 140, 160, 200, 230]],
};
// size: [drill diameter, washer diameter, thickness of the washer, stud diameter, nut across flats, height of the nut, [lengths]]
US = { // inch. Washers and nuts are the usual ones for the stud
    '5/16': [0.3125, 0.625,  0.065, 0.25,   0.4375, 0.219, [1.5, 2.5]],
    '3/8':  [0.375,  0.6875, 0.065, 0.3125, 0.5,    0.266, [1.875, 3]],
    '1/2':  [0.5,    0.8125, 0.065, 0.375,  0.5625, 0.328, [2.25, 3, 4]],
    '5/8':  [0.625,  1.0625, 0.095, 0.5,    0.75,   0.438, [3, 4.25]],
    '3/4':  [0.75,   1.3125, 0.095, 0.625,  0.9375, 0.547, [4, 6.25]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Diameter (inch)' : 'Drill diameter (mm)', order: 1, default: us ? '3/8' : 10, options: us ? Object.keys(US) : [8, 10] });

lengths = sizes[$SIZE][6];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: lengths[1], options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('8x80', { LOCALE: 'EU', SIZE: 8, LENGTH: 80 });
$PARAMS.preset('8x100', { LOCALE: 'EU', SIZE: 8, LENGTH: 100 });
$PARAMS.preset('10x100', { LOCALE: 'EU', SIZE: 10, LENGTH: 100 });
$PARAMS.preset('10x120', { LOCALE: 'EU', SIZE: 10, LENGTH: 120 });
$PARAMS.preset('10x160', { LOCALE: 'EU', SIZE: 10, LENGTH: 160 });
$PARAMS.preset('5/16 x 1-1/2', { LOCALE: 'US', SIZE: '5/16', LENGTH: 1.5 });
$PARAMS.preset('3/8 x 1-7/8', { LOCALE: 'US', SIZE: '3/8', LENGTH: 1.875 });
$PARAMS.preset('3/8 x 3', { LOCALE: 'US', SIZE: '3/8', LENGTH: 3 });
$PARAMS.preset('1/2 x 3', { LOCALE: 'US', SIZE: '1/2', LENGTH: 3 });
$PARAMS.preset('5/8 x 4-1/4', { LOCALE: 'US', SIZE: '5/8', LENGTH: 4.25 });

//// SIZES IN MM ////

[d, collar, rim, screw, fifth, sixth] = sizes[$SIZE].slice(0, 6).map(v => v * unit);
length = $LENGTH * unit;

//// BODY ////

high = $DETAIL === 'high';
faces = high ? 24 : 16;

if (us)
{
    [flats, nutHigh] = [fifth, sixth];
    corner = flats / Math.sqrt(3);              // middle of the nut to a corner
    top = rim + nutHigh + screw;                // the stud stands out of the nut by its diameter (chosen)
    bottom = -length;
    sleeveEnd = d - length;                     // the cone at the end is as long as the diameter (chosen)
    deep = length;

    layer('screw').color('#b8bcc2');

    // half the outline of the stud, that widens to a cone at its end
    stud = polyline([0, 0, top], [0.42 * screw, 0, top], [screw/2, 0, top - 0.1 * screw], [screw/2, 0, sleeveEnd], [d/2, 0, bottom + 0.2 * d], [d/2, 0, bottom], [0, 0, bottom], [0, 0, top])
        .revolve(360, [0, 0, 0], [0, 0, 1], faces);

    washer = polyline([0.52 * screw, 0, 0], [collar/2, 0, 0], [collar/2, 0, rim], [0.52 * screw, 0, rim], [0.52 * screw, 0, 0])
        .revolve(360, [0, 0, 0], [0, 0, 1], faces);

    hexagon = polyline([0, 60, 120, 180, 240, 300, 0]
        .map(a => [corner * Math.cos(a * Math.PI/180), corner * Math.sin(a * Math.PI/180), rim])).hide();
    nut = hexagon.extrude(nutHigh, [0, 0, 1]);
    nut.subtract(cylinder(0.51 * screw, nutHigh + 2).moveZ(rim - 1).tmp());

    layer('sleeve').color('#d9b85a');

    sleeve = polyline([0.51 * screw, 0, 0], [d/2, 0, 0], [d/2, 0, sleeveEnd], [0.51 * screw, 0, sleeveEnd], [0.51 * screw, 0, 0])
        .revolve(360, [0, 0, 0], [0, 0, 1], faces);
    slotTop = 0.55 * sleeveEnd;

    parts = collection(stud, washer, nut, sleeve);
}
else
{
    [threaded, head] = [fifth, sixth];
    sink = (head - screw) / 2;                  // height of the countersunk head
    top = rim;
    bottom = -length - 5 + rim;                 // the screw comes out of the plug by 5 mm
    sleeveEnd = -length;
    deep = length + 5;
    bore = 0.65 * screw;                        // in the lower part the screw presses the plug open

    layer('screw').activate().color('#b8bcc2');

    // Half the outline of the screw, lying in the collar. Only the root of its thread: the rest is pressed into the nylon
    stud = polyline([0, 0, top], [head/2, 0, top], [0.42 * screw, 0, top - sink], [0.42 * screw, 0, bottom + threaded], [bore/2, 0, bottom + threaded - 0.01],
        [bore/2, 0, bottom + screw], [0, 0, bottom], [0, 0, top])
        .revolve(360, [0, 0, 0], [0, 0, 1], faces);

    layer('sleeve').activate().color('#c9ccd1');

    // Half the outline of the plug around it, with 0.02 mm of space
    sleeve = polyline([head/2 + 0.02, 0, top], [collar/2, 0, top], [collar/2, 0, 0], [d/2, 0, 0], [d/2, 0, sleeveEnd + 0.5 * d], [0.4 * d, 0, sleeveEnd], [bore/2 + 0.02, 0, sleeveEnd],
        [bore/2 + 0.02, 0, bottom + threaded - 0.03], [0.42 * screw + 0.02, 0, bottom + threaded - 0.03], [0.42 * screw + 0.02, 0, top - sink - 0.02], [head/2 + 0.02, 0, top])
        .revolve(360, [0, 0, 0], [0, 0, 1], faces);
    slotTop = sleeveEnd + 50;

    parts = collection(stud, sleeve);
}

if (high)
{
    // the end of the sleeve is split, so that it can open in the wall
    sleeve.subtract(boxBetween([0, -0.06 * d, sleeveEnd - 1], [d, 0.06 * d, slotTop]).tmp());
    sleeve.subtract(boxBetween([-d, -0.06 * d, sleeveEnd - 1], [0, 0.06 * d, slotTop]).tmp());
}

if ($DETAIL === 'low')
{
    parts.hide();
    layer('screw').activate();
    line([0, 0, top], [0, 0, bottom]).name('shank');
    layer('sleeve').activate();
    circle(collar/2).name('collar');
    circle(d/2).moveZ(sleeveEnd).name('end');
}

//// HOLE ////

// The hole to drill through the part and into the wall: deeper than the anchor by its diameter.
// A helper: hidden, no part of the model, and it comes along with it: wall.subtract(fixing.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [d/2, 0, 0], [d/2, 0, -deep - d], [0, 0, -deep - d], [0, 0, 0]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// Where place() puts it: on the outside of the part to fix
$anchor('entry', [0, 0, 0], { axis: '-z', default: true });
$anchor('head', [0, 0, top], { axis: 'z' });
$anchor('tip', [0, 0, bottom], { axis: '-z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: collar, featureAngle: 25, projectionLines: false });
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
        title: us ? 'Sleeve anchor' : 'Frame fixing',
        description: us ? `${$SIZE} x ${$LENGTH} in, steel sleeve with nut and washer. Fixes timber and steel to concrete and brick.` : `${$SIZE} x ${$LENGTH} mm, nylon sleeve with a ${screw} mm screw. Fixes frames and battens to brick and concrete.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

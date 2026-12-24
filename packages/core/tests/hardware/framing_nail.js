// framing_nail
// Nail for a nail gun, loose from its strip. The head is round, or has one side cut off so the nails sit close together.
// The top of the head is at z = 0, the nail points down.

//// SIZES ////
// size: [diameter, head diameter, thickness of the head, smooth part under the head, [lengths]]
// Below the smooth part a nail has rings. The common US nail is smooth over its whole length: 0

EU = { // mm, EN 14592, for strips at 34 degrees
    2.8: [2.8, 6.9, 1.1, 19, [51, 63, 75]],
    3.1: [3.1, 7.1, 1.4, 19, [63, 75, 90]],
};
US = { // inch, ASTM F1667. Thickness of the head chosen: 0.4 times the diameter
    '.113 in': [0.113, 0.276, 0.050, 0, [2, 2.375]],
    '.120 in': [0.120, 0.276, 0.050, 0, [3, 3.25]],
    '.131 in': [0.131, 0.281, 0.055, 0, [2.5, 3, 3.25, 3.5]],
    '.148 in': [0.148, 0.287, 0.060, 0, [3, 3.25]],
    '.162 in': [0.162, 0.287, 0.065, 0, [3.5]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Diameter' : 'Diameter (mm)', order: 1, default: us ? '.131 in' : 3.1, options: us ? ['.113 in', '.120 in', '.131 in', '.148 in', '.162 in'] : [2.8, 3.1] });

lengths = sizes[$SIZE][4];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: lengths.at(-1), options: lengths });
$PARAMS.define('HEAD', 'options', { label: 'Head', order: 3, default: us ? 'round' : 'clipped', options: ['round', 'clipped'] });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 4, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('2.8x51', { LOCALE: 'EU', SIZE: 2.8, LENGTH: 51, HEAD: 'clipped' });
$PARAMS.preset('2.8x63', { LOCALE: 'EU', SIZE: 2.8, LENGTH: 63, HEAD: 'clipped' });
$PARAMS.preset('3.1x75', { LOCALE: 'EU', SIZE: 3.1, LENGTH: 75, HEAD: 'clipped' });
$PARAMS.preset('3.1x90', { LOCALE: 'EU', SIZE: 3.1, LENGTH: 90, HEAD: 'clipped' });
$PARAMS.preset('.113 x 2-3/8', { LOCALE: 'US', SIZE: '.113 in', LENGTH: 2.375, HEAD: 'round' });
$PARAMS.preset('.120 x 3', { LOCALE: 'US', SIZE: '.120 in', LENGTH: 3, HEAD: 'clipped' });
$PARAMS.preset('.131 x 3', { LOCALE: 'US', SIZE: '.131 in', LENGTH: 3, HEAD: 'round' });
$PARAMS.preset('.131 x 3-1/4', { LOCALE: 'US', SIZE: '.131 in', LENGTH: 3.25, HEAD: 'round' });
$PARAMS.preset('.162 x 3-1/2', { LOCALE: 'US', SIZE: '.162 in', LENGTH: 3.5, HEAD: 'round' });

//// SIZES IN MM ////

[d, head, top, smooth] = sizes[$SIZE].slice(0, 4).map(v => v * unit);
length = $LENGTH * unit;
tip = 1.4 * d; // length of the point

//// BODY ////

layer('body').color('#b8bcc2');

high = $DETAIL === 'high';

// The rings, only at the detail 'high': each a small cone, two points in the outline, one outside and one inside
ring = 0.4 * d;
count = high && smooth ? Math.floor((length - smooth - tip) / ring) : 0;
rings = Array(count).fill(0).flatMap((v, i) => [[d/2, 0, -smooth - i*ring], [d*0.44, 0, -smooth - (i + 0.9)*ring]]);

// half the outline, to turn around the z axis
nail = polyline([[0, 0, 0], [head/2, 0, 0], [head/2, 0, -top], [d/2, 0, -top - 0.01]]
    .concat(rings, [[d/2, 0, tip - length], [0, 0, -length], [0, 0, 0]]))
    .revolve(360, [0, 0, 0], [0, 0, 1], high ? 24 : 16);

// a clipped head has the side towards the next nail cut off, flush with the shank
if ($HEAD === 'clipped')
{
    nail.subtract(boxBetween([-head, -head, -2 * top], [-d/2, head, 1]).tmp());
}

parts = collection(nail);

if ($DETAIL === 'low')
{
    parts.hide();
    left = $HEAD === 'clipped' ? -d/2 : -head/2;
    rectBetween([left, -head/2, 0], [head/2, head/2, 0]).name('head');
    line([0, 0, 0], [0, 0, -length]).name('shank');
}

//// HOLE ////

// A nail gun needs no hole. This one keeps the nail apart from the wood in a model: 0.8 times the diameter.
// A helper: hidden, no part of the model, and it comes along with it: stud.subtract(nail.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [d*0.4, 0, 0], [d*0.4, 0, -length], [0, 0, -length], [0, 0, 0]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// Where place() puts it: nail.place(beam.select('F||top'))
$anchor('entry', [0, 0, 0], { axis: '-z', default: true });
$anchor('head', [0, 0, 0], { axis: 'z' });
$anchor('tip', [0, 0, -length], { axis: '-z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: head, featureAngle: 25, projectionLines: false });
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
        title: 'Framing nail',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, ${$HEAD} head, ${smooth ? 'ringed' : 'smooth'}. For nail guns: joins studs, plates and sheathing.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

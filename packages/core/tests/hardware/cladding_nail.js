// cladding_nail
// Nail for outside cladding and siding, galvanised or stainless. The EU nail has rings that keep it in the wood.
// The top of the head is at z = 0, the nail points down.

//// SIZES ////
// size: [diameter, head diameter, thickness of the head, [lengths]]. Thickness of all heads and the EU heads are chosen

EU = { // mm, ring shank
    2.65: [2.65, 6.3, 1.1, [30, 40, 50]],
    3.35: [3.35, 7.4, 1.3, [38, 50, 65, 75]],
};
US = { // inch, smooth shank, as used for fibre cement siding
    '.090 in': [0.090, 0.221, 0.040, [1.5, 2]],
    '.113 in': [0.113, 0.267, 0.045, [2]],
    '.121 in': [0.121, 0.371, 0.045, [1.25, 1.75]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Diameter' : 'Diameter (mm)', order: 1, default: us ? '.090 in' : 2.65, options: us ? ['.090 in', '.113 in', '.121 in'] : [2.65, 3.35] });

lengths = sizes[$SIZE][3];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: lengths.at(-1), options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('2.65x40', { LOCALE: 'EU', SIZE: 2.65, LENGTH: 40 });
$PARAMS.preset('2.65x50', { LOCALE: 'EU', SIZE: 2.65, LENGTH: 50 });
$PARAMS.preset('3.35x50', { LOCALE: 'EU', SIZE: 3.35, LENGTH: 50 });
$PARAMS.preset('3.35x65', { LOCALE: 'EU', SIZE: 3.35, LENGTH: 65 });
$PARAMS.preset('.090 x 1-1/2', { LOCALE: 'US', SIZE: '.090 in', LENGTH: 1.5 });
$PARAMS.preset('.090 x 2', { LOCALE: 'US', SIZE: '.090 in', LENGTH: 2 });
$PARAMS.preset('.113 x 2', { LOCALE: 'US', SIZE: '.113 in', LENGTH: 2 });
$PARAMS.preset('.121 x 1-1/4', { LOCALE: 'US', SIZE: '.121 in', LENGTH: 1.25 });

//// SIZES IN MM ////

[d, head, top] = sizes[$SIZE].slice(0, 3).map(v => v * unit);
length = $LENGTH * unit;
tip = 1.4 * d; // length of the point

//// BODY ////

layer('body').color('#b8bcc2');

high = $DETAIL === 'high';

// The rings of the EU nail, over the lower 65% and only at the detail 'high': each a small cone, two points in the outline
first = -0.35 * length;
ring = 0.45 * d;
count = high && !us ? Math.floor((first - tip + length) / ring) : 0;
rings = Array(count).fill(0).flatMap((v, i) => [[d/2, 0, first - i*ring], [d*0.44, 0, first - (i + 0.9)*ring]]);

// half the outline, to turn around the z axis
nail = polyline([[0, 0, 0], [head/2, 0, 0], [head/2, 0, -top], [d/2, 0, -top - 0.01]]
    .concat(rings, [[d/2, 0, tip - length], [0, 0, -length], [0, 0, 0]]))
    .revolve(360, [0, 0, 0], [0, 0, 1], high ? 24 : 16);

parts = collection(nail);

if ($DETAIL === 'low')
{
    parts.hide();
    circle(head/2).name('head');
    line([0, 0, 0], [0, 0, -length]).name('shank');
}

//// HOLE ////

// What to subtract near the end of a board, where the nail would split it: 0.8 times the diameter.
// A helper: hidden, no part of the model, and it comes along with it: board.subtract(nail.hole)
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
        title: 'Cladding nail',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in, smooth' : 'mm, ringed'}, galvanised or stainless. Fixes outside cladding to battens.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

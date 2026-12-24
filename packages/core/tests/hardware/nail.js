// nail
// Round nail: a smooth wire nail for wood, or a ringed anchor nail for metal connectors.
// The top of the head is at z = 0, the nail points down.

//// SIZES ////
// size: [diameter, length, head diameter]

EU = { // mm, heads by EN 10230-1. Which length comes with a diameter is chosen
    '2.7x60':  [2.7, 60,  6.1],
    '3.0x70':  [3,   70,  6.8],
    '3.4x90':  [3.4, 90,  7.7],
    '3.8x100': [3.8, 100, 7.6],
    '4.2x120': [4.2, 120, 8.4],
    '5.0x140': [5,   140, 10],
};
EUANCHOR = { // mm
    '4.0x40': [4, 40, 8],
    '4.0x50': [4, 50, 8],
    '4.0x60': [4, 60, 8],
};
US = { // inch, common nails by pennyweight. Heads: usual values, not checked in ASTM F1667
    '6d':  [0.113, 2,   0.266],
    '8d':  [0.131, 2.5, 0.281],
    '10d': [0.148, 3,   0.312],
    '16d': [0.162, 3.5, 0.344],
};
USANCHOR = { // inch, short nails for connectors
    '.131 x 1-1/2': [0.131, 1.5, 0.281],
    '.148 x 1-1/2': [0.148, 1.5, 0.312],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });
$PARAMS.define('TYPE', 'options', { label: 'Type', order: 1, default: 'wire', options: ['wire', 'anchor'] });

us = $LOCALE === 'US';
unit = us ? 25.4 : 1; // the tables are in mm or inch
ringed = $TYPE === 'anchor'; // an anchor nail has rings
sizes = us ? (ringed ? USANCHOR : US) : (ringed ? EUANCHOR : EU);

$PARAMS.define('SIZE', 'options', { label: 'Size', order: 2, default: Object.keys(sizes)[1], options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('2.7x60', { LOCALE: 'EU', TYPE: 'wire', SIZE: '2.7x60' });
$PARAMS.preset('3.4x90', { LOCALE: 'EU', TYPE: 'wire', SIZE: '3.4x90' });
$PARAMS.preset('4.2x120', { LOCALE: 'EU', TYPE: 'wire', SIZE: '4.2x120' });
$PARAMS.preset('4.0x40', { LOCALE: 'EU', TYPE: 'anchor', SIZE: '4.0x40' });
$PARAMS.preset('4.0x60', { LOCALE: 'EU', TYPE: 'anchor', SIZE: '4.0x60' });
$PARAMS.preset('8d', { LOCALE: 'US', TYPE: 'wire', SIZE: '8d' });
$PARAMS.preset('10d', { LOCALE: 'US', TYPE: 'wire', SIZE: '10d' });
$PARAMS.preset('16d', { LOCALE: 'US', TYPE: 'wire', SIZE: '16d' });
$PARAMS.preset('.131 x 1-1/2', { LOCALE: 'US', TYPE: 'anchor', SIZE: '.131 x 1-1/2' });
$PARAMS.preset('.148 x 1-1/2', { LOCALE: 'US', TYPE: 'anchor', SIZE: '.148 x 1-1/2' });

//// SIZES IN MM ////

[d, length, head] = sizes[$SIZE].map(v => v * unit);
top = 0.4 * d;                  // thickness of the head
cone = ringed ? 0.5 * d : 0;    // an anchor nail has a cone under its head, that fills the hole in the steel
tip = 1.5 * d;                  // length of the point

//// BODY ////

layer('body').color('#b8bcc2');

// half the outline, to turn around the z axis
outline = polyline([0, 0, 0], [head/2, 0, 0], [head/2, 0, -top], [d/2, 0, -top - 0.01 - cone], [d/2, 0, tip - length], [0, 0, -length], [0, 0, 0]).hide();

if ($DETAIL === 'low')
{
    circle(head/2).name('head');
    line([0, 0, 0], [0, 0, -length]).name('shank');
}

if ($DETAIL === 'medium')
{
    nail = outline.revolve(360, [0, 0, 0], [0, 0, 1], 16);
}

if ($DETAIL === 'high')
{
    // An anchor nail has rings from a third of its length down to the point, each a small cone:
    // two points in the outline, one on the outside and one inside
    first = -0.33 * length;
    ring = 0.35 * d;
    count = ringed ? Math.floor((first - tip + length) / ring) : 0;
    rings = Array(count).fill(0).flatMap((v, i) => [[d/2, 0, first - i*ring], [d*0.43, 0, first - (i + 0.9)*ring]]);

    nail = polyline([[0, 0, 0], [head*0.45, 0, 0], [head/2, 0, -top*0.4], [head/2, 0, -top], [d/2, 0, -top - 0.01 - cone]]
        .concat(rings, [[d/2, 0, tip - length], [0, 0, -length], [0, 0, 0]]))
        .revolve(360, [0, 0, 0], [0, 0, 1], 24);
}

//// HOLE ////

// What to subtract from the wood where a nail would split it: 0.8 times the diameter.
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
    // the detail 'low' has no solid to draw: the sheet then shows the medium one
    solid = $DETAIL === 'low' ? outline.revolve(360, [0, 0, 0], [0, 0, 1], 16).tmp() : nail;
    views = make.foldoutView(collection(solid), { views: ['front', 'right'], gap: head, featureAngle: 25, projectionLines: false });
    views.getAnnotations().forEach(dim => dim.roundDecimals = 1); // 2.5 and not 3
    return {
        views: views,
        iso: collection(solid).iso([-1, -1, 1], { dims: false, featureAngle: 25 }),
    };
});

docs.create('spec')
    .pipeline('spec')
    .page('spec').size('A4').orientation('landscape').padding('1cm')
    .titleblock({
        title: 'Nail',
        description: `${$SIZE}, ${ringed ? 'ringed, for fixing metal connectors to timber' : 'smooth round wire, for framing and boards'}.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

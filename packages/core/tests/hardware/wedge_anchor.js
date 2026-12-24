// wedge_anchor
// Bolt for concrete, put through the hole in the part it fixes. Tightening the nut pulls the cone at its end into a clip, that wedges it in the hole.
// The washer bears on z = 0, the anchor points down.

//// SIZES ////
// size: [diameter, thread pitch, neck, length of cone and neck, length of the clip, thickness of the clip,
//        washer diameter, thickness of the washer, nut across flats, height of the nut, [lengths], [length of the thread, by length]]
// EU neck, cone and thickness of the clip are chosen, in proportion to the US ones. The US washers too: 2.25 times the diameter

EU = { // mm, nut DIN 934
    M8:  [8,  1.25, 5.8,  13.5, 14.8, 0.9, 16, 1.6, 13, 6.5,  [75, 95, 115, 165],            [38, 58, 78, 128]],
    M10: [10, 1.5,  7.3,  16.5, 17.9, 1.1, 20, 2,   17, 8,    [95, 105, 115, 135, 185],      [53, 63, 73, 93, 143]],
    M12: [12, 1.75, 8.7,  17.8, 19.1, 1.2, 24, 2.5, 19, 10,   [110, 120, 130, 150, 180, 200], [61, 71, 81, 101, 131, 151]],
    M16: [16, 2,    11.6, 24,   26,   1.5, 30, 3,   24, 14.8, [128, 148, 173, 223],          [64, 84, 109, 159]],
};
US = { // inch, nut ASME B18.2.2
    '1/4': [0.25,  1/20, 0.169, 0.433, 0.512, 0.031, 0.5625, 0.065, 0.4375, 0.219, [1.75, 2.25, 3.25],       [0.768, 1.260, 2.264]],
    '3/8': [0.375, 1/16, 0.276, 0.626, 0.669, 0.047, 0.8125, 0.065, 0.5625, 0.328, [2.25, 2.75, 3, 3.75, 5], [0.925, 1.516, 1.752, 2.5, 3.76]],
    '1/2': [0.5,   1/13, 0.362, 0.748, 0.803, 0.047, 1.0625, 0.095, 0.75,   0.438, [2.75, 3.75, 4.25, 5.5, 7], [1.24, 2.224, 2.421, 3.799, 3.996]],
    '5/8': [0.625, 1/11, 0.453, 0.858, 0.937, 0.059, 1.3125, 0.095, 0.9375, 0.547, [3.5, 4.5, 5, 6, 7],      [1.772, 2.789, 3.209, 3.996, 3.996]],
    '3/4': [0.75,  1/10, 0.579, 1.1,   1.165, 0.071, 1.469,  0.134, 1.125,  0.641, [4.75, 5.5, 7, 8.5],      [2.657, 3.209, 3.996, 3.996]],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Diameter (inch)' : 'Diameter', order: 1, default: us ? '1/2' : 'M10', options: Object.keys(sizes) });

lengths = sizes[$SIZE][10];

$PARAMS.define('LENGTH', 'options', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: lengths[1], options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('M8x75', { LOCALE: 'EU', SIZE: 'M8', LENGTH: 75 });
$PARAMS.preset('M10x95', { LOCALE: 'EU', SIZE: 'M10', LENGTH: 95 });
$PARAMS.preset('M12x110', { LOCALE: 'EU', SIZE: 'M12', LENGTH: 110 });
$PARAMS.preset('M12x150', { LOCALE: 'EU', SIZE: 'M12', LENGTH: 150 });
$PARAMS.preset('M16x148', { LOCALE: 'EU', SIZE: 'M16', LENGTH: 148 });
$PARAMS.preset('3/8 x 3', { LOCALE: 'US', SIZE: '3/8', LENGTH: 3 });
$PARAMS.preset('3/8 x 3-3/4', { LOCALE: 'US', SIZE: '3/8', LENGTH: 3.75 });
$PARAMS.preset('1/2 x 3-3/4', { LOCALE: 'US', SIZE: '1/2', LENGTH: 3.75 });
$PARAMS.preset('1/2 x 5-1/2', { LOCALE: 'US', SIZE: '1/2', LENGTH: 5.5 });
$PARAMS.preset('5/8 x 5', { LOCALE: 'US', SIZE: '5/8', LENGTH: 5 });

//// SIZES IN MM ////

[d, pitch, neck, cone, clip, thick, washerWide, washerThick, flats, nutHigh] = sizes[$SIZE].slice(0, 10).map(v => v * unit);
length = $LENGTH * unit;
threaded = sizes[$SIZE][11][lengths.indexOf($LENGTH)] * unit;
corner = flats / Math.sqrt(3);                 // middle of the nut to a corner
top = washerThick + nutHigh + 2 * pitch;       // the bolt stands out of the nut by two turns
bottom = top - length;
core = d - 1.227 * pitch;                      // root of the thread
shank = Math.min(d, neck + 2 * thick);         // the clip lies against the neck, no wider than the hole

//// BODY ////

high = $DETAIL === 'high';

layer('bolt').color('#b8bcc2');

// Half the outline of the bolt, to turn around the z axis. The cone at the end is as wide as the hole, the neck above it narrow
threadEnd = top - threaded;
out = high ? core/2 : d/2;
bolt = polyline([0, 0, top], [0.42 * d, 0, top], [out, 0, top - 0.1 * d], [out, 0, threadEnd], [d/2, 0, threadEnd - 0.01], [d/2, 0, bottom + cone + 0.35 * clip],
    [neck/2, 0, bottom + cone + 0.35 * clip - 0.01], [neck/2, 0, bottom + 0.6 * cone], [d/2, 0, bottom + 0.1 * cone], [0.42 * d, 0, bottom], [0, 0, bottom], [0, 0, top])
    .revolve(360, [0, 0, 0], [0, 0, 1], high ? 24 : 16);

if (high)
{
    // The thread: a tooth swept along a helix. On the longer anchors only the first 12 turns, more is slow and does not show more
    turns = Math.min(12, Math.floor((threaded - 0.2 * d) / pitch) - 1);
    z = top - 0.1 * d - (turns + 0.5) * pitch;
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.47, 0, z - pitch*0.45], [d/2, 0, z], [core*0.47, 0, z + pitch*0.45], [core*0.47, 0, z - pitch*0.45]).tmp();
    bolt.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());
}

layer('clip').color('#8d939b');

// the clip: a ring around the neck, open at one side
ringTop = bottom + cone + 0.35 * clip - 0.05 * d;
ringLow = bottom + 0.62 * cone;
ring = polyline([neck/2 + 0.02 * d, 0, ringTop], [shank/2, 0, ringTop], [shank/2, 0, ringLow], [neck/2 + 0.02 * d, 0, ringLow], [neck/2 + 0.02 * d, 0, ringTop])
    .revolve(360, [0, 0, 0], [0, 0, 1], high ? 24 : 16);
ring.subtract(boxBetween([0, -0.08 * d, ringLow - 1], [d, 0.08 * d, ringTop + 1]).tmp().rotateZ(45, [0, 0, 0]));

layer('nut').color('#b8bcc2');

washer = polyline([0.52 * d, 0, 0], [washerWide/2, 0, 0], [washerWide/2, 0, washerThick], [0.52 * d, 0, washerThick], [0.52 * d, 0, 0])
    .revolve(360, [0, 0, 0], [0, 0, 1], high ? 24 : 16);

hexagon = polyline([0, 60, 120, 180, 240, 300, 0]
    .map(a => [corner * Math.cos(a * Math.PI/180), corner * Math.sin(a * Math.PI/180), washerThick])).hide();
nut = hexagon.extrude(nutHigh, [0, 0, 1]);
nut.subtract(cylinder(0.51 * d, nutHigh + 2).moveZ(washerThick - 1).tmp());

if (high)
{
    // rounded corners at the top and the bottom of the nut: what lies inside a barrel
    nut.intersect(polyline([0, 0, washerThick], [flats/2, 0, washerThick], [corner, 0, washerThick + (corner - flats/2) * 0.577], [corner, 0, washerThick + nutHigh - (corner - flats/2) * 0.577],
        [flats/2, 0, washerThick + nutHigh], [0, 0, washerThick + nutHigh], [0, 0, washerThick]).tmp().revolve(360, [0, 0, 0], [0, 0, 1], 24).tmp());
}

parts = collection(bolt, ring, washer, nut);

if ($DETAIL === 'low')
{
    parts.hide();
    layer('bolt').activate();
    circle(washerWide/2).name('head');
    line([0, 0, top], [0, 0, bottom]).name('shank');
    layer('nut').activate();
    hexagon.copy().show().moveZ(nutHigh).name('nutTop');
}

//// HOLE ////

// The hole to drill in the concrete, and through the part to fix: deeper than the anchor by its diameter.
// A helper: hidden, no part of the model, and it comes along with it: wall.subtract(wedge.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [d/2, 0, 0], [d/2, 0, bottom - d], [0, 0, bottom - d], [0, 0, 0]); // half its outline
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
        title: 'Wedge anchor',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, with washer and hexagon nut. Fixes sole plates and steel to concrete, drill ${us ? $SIZE + ' in' : d + ' mm'}.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

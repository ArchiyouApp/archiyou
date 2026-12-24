// anti_tip_bracket
// Corner strip that holds a tall cabinet to the wall, so that it cannot fall over. Its slots take up the distance to the wall.
// The long leg lies on top of the cabinet at z = 0 along x, the short leg stands against the wall at x = 0.

//// SIZES ////
// size: [leg on the cabinet, leg on the wall, width, thickness, slot on the cabinet: width and length, slot on the wall: width and length]
// All of these are chosen: no source with sizes was found. They follow the proportions of drawings and those of corner braces

EU = { // mm
    '50x30': [50, 30, 15, 2, 5,   20, 5,   12],
    '75x38': [75, 38, 15, 2, 5.5, 30, 5.5, 18],
    '60x40': [60, 40, 25, 2, 5.5, 25, 6.5, 15],
};
US = { // inch
    '2 x 1-1/4': [2, 1.25, 0.625, 0.08, 0.20, 0.8, 0.20, 0.5],
    '3 x 1-1/2': [3, 1.5,  0.625, 0.08, 0.22, 1.2, 0.22, 0.7],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Legs (inch)' : 'Legs (mm)', order: 1, default: us ? '3 x 1-1/2' : '75x38', options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('50x30', { LOCALE: 'EU', SIZE: '50x30' });
$PARAMS.preset('75x38', { LOCALE: 'EU', SIZE: '75x38' });
$PARAMS.preset('60x40', { LOCALE: 'EU', SIZE: '60x40' });
$PARAMS.preset('2 x 1-1/4', { LOCALE: 'US', SIZE: '2 x 1-1/4' });
$PARAMS.preset('3 x 1-1/2', { LOCALE: 'US', SIZE: '3 x 1-1/2' });

//// SIZES IN MM ////

[legX, legZ, width, thick, slotX, longX, slotZ, longZ] = sizes[$SIZE].map(v => v * unit);
midX = legX / 2 + thick;      // the middle of the slots
midZ = legZ / 2 + thick;

//// BODY ////

layer('body').color('#b8bcc2');

high = $DETAIL === 'high';

// The corner seen from the side. At the detail 'high' it is bent: the outside radius is three times the thickness
arc = high ? [90, 60, 30, 0].map(a => [Math.cos(a * Math.PI/180), Math.sin(a * Math.PI/180)]) : [];
outside = high ? arc.map(([x, z]) => [3 * thick * (1 - x), 3 * thick * (1 - z)]) : [[0, 0]];
inside = high ? arc.map(([x, z]) => [3 * thick - 2 * thick * x, 3 * thick - 2 * thick * z]) : [[thick, thick]];

bracket = polyline([[legX, 0]].concat(outside, [[0, legZ], [thick, legZ]], [...inside].reverse(), [[legX, thick], [legX, 0]])
    .map(([x, z]) => [x, -width/2, z])).hide().extrude(width, [0, 1, 0]).show();

// Each slot is a box with a round end on both sides
bracket.subtract(boxBetween([midX - longX/2 + slotX/2, -slotX/2, -1], [midX + longX/2 - slotX/2, slotX/2, 2 * thick]).tmp());
bracket.subtract(boxBetween([-1, -slotZ/2, midZ - longZ/2 + slotZ/2], [2 * thick, slotZ/2, midZ + longZ/2 - slotZ/2]).tmp());
[-1, 1].forEach(sign =>
{
    bracket.subtract(cylinder(slotX/2, 2 * thick + 1).move(midX + sign * (longX - slotX)/2, 0, -1).tmp());
    bracket.subtract(cylinder(slotZ/2, 2 * thick + 1).rotateY(90, [0, 0, 0]).move(-1, 0, midZ + sign * (longZ - slotZ)/2).tmp());
});

parts = collection(bracket);

if ($DETAIL === 'low')
{
    parts.hide();
    rectBetween([0, -width/2, 0], [legX, width/2, 0]).name('legX');
    polyline([0, -width/2, 0], [0, width/2, 0], [0, width/2, legZ], [0, -width/2, legZ], [0, -width/2, 0]).name('legZ');
}

//// ANCHORS ////

// Where place() puts it: on top of the cabinet, with the long leg along x. The other leg goes against 'wall'
$anchor('seat', [0, 0, 0], { axis: '-z', turn: 'x', default: true });
$anchor('wall', [0, 0, 0], { axis: '-x', turn: 'z' });

// the middle of the slots, for the screws
$anchor('hole1', [midX, 0, thick], { axis: 'z', turn: 'x' });
$anchor('hole2', [thick, 0, midZ], { axis: 'x', turn: 'z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: 30, featureAngle: 25, projectionLines: false });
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
        title: 'Anti-tip bracket',
        description: `Legs of ${$SIZE} ${us ? 'in' : 'mm'}, with slots. Holds a tall cabinet to the wall so that it cannot fall over.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

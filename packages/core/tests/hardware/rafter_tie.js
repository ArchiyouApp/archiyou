// rafter_tie
// Steel strip folded along its length, that ties a rafter to the purlin or wall plate under it against wind.
// One leg is nailed to the side of the rafter, the other to the face of the purlin.
// The fold stands on the z axis. The rafter is at x < 0 and the purlin at y > 0, the top of the purlin is at z = 0.

//// SIZES ////
// size: [height, width of a leg, length of the rafter leg, length of the purlin leg, thickness, hole diameter, distance between the holes]
// The pattern of the holes is chosen: two rows, in turns

EU = { // mm, rafter-purlin anchor
    170: [170, 32.5, 100, 100, 2, 5, 10],
    210: [210, 32.5, 140, 140, 2, 5, 10],
    250: [250, 32.5, 180, 180, 2, 5, 10],
    290: [290, 32.5, 220, 220, 2, 5, 10],
    330: [330, 32.5, 260, 260, 2, 5, 10],
    370: [370, 32.5, 300, 300, 2, 5, 10],
};
US = { // inch, 18 gauge hurricane tie
    '4-5/8': [4.625, 1.5625, 3.9,  2.28, 0.048, 0.16, 0.45],
    '6':     [6,     1.375,  4.5,  2.87, 0.048, 0.16, 0.45],
    '6-3/8': [6.375, 1.25,   4.12, 3.5,  0.048, 0.16, 0.45],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Height (inch)' : 'Height (mm)', order: 1, default: us ? '6' : 170, options: us ? ['4-5/8', '6', '6-3/8'] : [170, 210, 250, 290, 330, 370] });
$PARAMS.define('HAND', 'options', { label: 'Hand', order: 2, default: 'right', options: ['right', 'left'] });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('170 right', { LOCALE: 'EU', SIZE: 170, HAND: 'right' });
$PARAMS.preset('170 left', { LOCALE: 'EU', SIZE: 170, HAND: 'left' });
$PARAMS.preset('210 right', { LOCALE: 'EU', SIZE: 210, HAND: 'right' });
$PARAMS.preset('250 right', { LOCALE: 'EU', SIZE: 250, HAND: 'right' });
$PARAMS.preset('4-5/8 in right', { LOCALE: 'US', SIZE: '4-5/8', HAND: 'right' });
$PARAMS.preset('6 in right', { LOCALE: 'US', SIZE: '6', HAND: 'right' });
$PARAMS.preset('6 in left', { LOCALE: 'US', SIZE: '6', HAND: 'left' });
$PARAMS.preset('6-3/8 in right', { LOCALE: 'US', SIZE: '6-3/8', HAND: 'right' });

//// SIZES IN MM ////

[height, wide, rafterLeg, purlinLeg, thick, bore, step] = sizes[$SIZE].map(v => v * unit);
hand = $HAND === 'right' ? 1 : -1;              // the left one is the mirror image
overlap = rafterLeg + purlinLeg - height;       // here the strip has both legs
top = rafterLeg - overlap/2;
bottom = overlap/2 - purlinLeg;

// The holes of a leg: from its end a hole every step, in turns near the fold and near the free edge.
// Those in the corner that is cut off are left out. For each hole: the distance from the fold, and from the end
pattern = Array(40).fill(0).map((v, i) => [i % 2 ? wide - 9 * wide/32.5 : 9 * wide/32.5, step * (i + 1)]);
rafterSpots = pattern.filter(([a, b]) => b < rafterLeg - a - bore).map(([a, b]) => [a, top - b]);
purlinSpots = pattern.filter(([a, b]) => b < purlinLeg - a - bore).map(([a, b]) => [a, bottom + b]);

//// BODY ////

layer('body').color('#b8bcc2');

// The rafter leg stands in the yz plane, the purlin leg in the xz plane. Of each the free corner in the middle is cut off
tie = polyline([[0, top], [-wide, top], [-wide, top - rafterLeg + wide], [0, top - rafterLeg], [0, top]].map(([y, z]) => [0, y, z])).hide()
    .extrude(thick * hand, [1, 0, 0]).show();
leg = polyline([[0, bottom], [wide, bottom], [wide, bottom + purlinLeg - wide], [0, bottom + purlinLeg], [0, bottom]].map(([x, z]) => [x * hand, 0, z])).tmp()
    .extrude(thick, [0, -1, 0]).tmp();
tie.union(leg);

// the holes, all through one leg at once
tie.subtract(collection(rafterSpots.map(([a, z]) => cylinder(bore/2, 20).rotateY(90, [0, 0, 0]).move(-10, -a, z).tmp())));
tie.subtract(collection(purlinSpots.map(([a, z]) => cylinder(bore/2, 20).rotateX(90, [0, 0, 0]).move(a * hand, 10, z).tmp())));

parts = collection(tie);

if ($DETAIL === 'low')
{
    parts.hide();
    polyline([0, 0, top], [0, -wide, top], [0, -wide, top - rafterLeg + wide], [0, 0, top - rafterLeg], [0, 0, top]).name('rafterLine');
    polyline([0, 0, bottom], [wide * hand, 0, bottom], [wide * hand, 0, bottom + purlinLeg - wide], [0, 0, bottom + purlinLeg], [0, 0, bottom]).name('purlinLine');
}

//// ANCHORS ////

// Where place() puts it: on the face of the purlin, with the fold upright. The other leg goes against the side of the rafter
$anchor('seat', [0, 0, 0], { axis: 'y', turn: 'z', default: true });
$anchor('rafter', [0, 0, 0], { axis: [-hand, 0, 0], turn: 'z' });

// the holes, for the nails: first those in the rafter, then those in the purlin
rafterSpots.forEach(([a, z], i) => $anchor('hole' + (i + 1), [thick * hand, -a, z], { axis: [hand, 0, 0] }));
purlinSpots.forEach(([a, z], i) => $anchor('hole' + (rafterSpots.length + i + 1), [a * hand, -thick, z], { axis: '-y' }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: 2 * wide, featureAngle: 25, projectionLines: false });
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
        title: 'Rafter tie',
        description: `${us ? $SIZE + ' in, 18 gauge' : $SIZE + ` x ${thick} mm`}, ${$HAND}, ${rafterSpots.length} + ${purlinSpots.length} nails. Ties a rafter to the purlin or wall plate below it.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

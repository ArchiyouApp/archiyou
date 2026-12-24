// joist_hanger
// Steel shoe that carries the end of a joist on the side of a beam, with flanges to nail it to the beam.
// The beam's side is at y = 0, the joist comes from the front and rests on z = 0, its middle at x = 0.

//// SIZES ////
// size: [joist width, height, depth, thickness, flange width, nails in the beam, nails in the joist, nail hole]
// Widths, heights and numbers of nails are common ones. Depth and flange (EU: both, US: flange) are chosen,
// and the holes are a regular pattern, not that of a product

EU = { // mm
    '40x110':  [40,  110, 75, 2, 35, 14, 8,  5],
    '45x108':  [45,  108, 75, 2, 35, 14, 8,  5],
    '70x125':  [70,  125, 75, 2, 35, 18, 10, 5],
    '80x120':  [80,  120, 75, 2, 35, 20, 10, 5],
    '90x145':  [90,  145, 75, 2, 35, 18, 12, 5],
    '100x140': [100, 140, 75, 2, 35, 22, 12, 5],
    '120x160': [120, 160, 75, 2, 35, 26, 14, 5],
    '140x180': [140, 180, 75, 2, 35, 30, 16, 5],
};
US = { // inch, 18 gauge, by the lumber it carries
    '2x4':    [1.5625, 3.125,  1.75, 0.048, 1.25, 4, 2, 0.17],
    '2x6':    [1.5625, 4.75,   1.75, 0.048, 1.25, 4, 4, 0.17],
    '2x8':    [1.5625, 6.625,  1.75, 0.048, 1.25, 6, 4, 0.17],
    '2x10':   [1.5625, 7.8125, 1.75, 0.048, 1.25, 8, 4, 0.17],
    '2-2x6':  [3.125,  4.875,  2,    0.048, 1.25, 4, 4, 0.17],
    '2-2x8':  [3.125,  7,      2,    0.048, 1.25, 6, 4, 0.17],
    '2-2x10': [3.125,  9,      2,    0.048, 1.25, 8, 6, 0.17],
    '4x6':    [3.5625, 4.75,   2,    0.048, 1.25, 4, 4, 0.17],
    '4x8':    [3.5625, 6.75,   2,    0.048, 1.25, 6, 4, 0.17],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Joist (inch, nominal)' : 'Width x height (mm)', order: 1, default: us ? '2x8' : '80x120', options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('45x108', { LOCALE: 'EU', SIZE: '45x108' });
$PARAMS.preset('70x125', { LOCALE: 'EU', SIZE: '70x125' });
$PARAMS.preset('80x120', { LOCALE: 'EU', SIZE: '80x120' });
$PARAMS.preset('100x140', { LOCALE: 'EU', SIZE: '100x140' });
$PARAMS.preset('120x160', { LOCALE: 'EU', SIZE: '120x160' });
$PARAMS.preset('2x6', { LOCALE: 'US', SIZE: '2x6' });
$PARAMS.preset('2x8', { LOCALE: 'US', SIZE: '2x8' });
$PARAMS.preset('2x10', { LOCALE: 'US', SIZE: '2x10' });
$PARAMS.preset('2-2x8', { LOCALE: 'US', SIZE: '2-2x8' });
$PARAMS.preset('2-2x10', { LOCALE: 'US', SIZE: '2-2x10' });

//// SIZES IN MM ////

// numbers of nails are no lengths: only the others go to mm
[width, height, depth, thick, flange, beamNails, joistNails, hole] = sizes[$SIZE].map((v, i) => i === 5 || i === 6 ? v : v * unit);
half = width/2;

// Where the nail holes sit. Half of the beam nails in every flange, near and far from the joist in turn: [x, z].
// Half of the joist nails in every side: [side, y, z]
beamSpots = Array(beamNails/2).fill(0).map((v, i) => [half + thick + flange * (i % 2 ? 0.3 : 0.7), height * (i + 0.5) / (beamNails/2)])
    .flatMap(([x, z]) => [[x, z], [-x, z]]);
joistSpots = Array(joistNails/2).fill(0).map((v, i) => [-depth * (i % 2 ? 0.4 : 0.75), height * (i + 0.5) / (joistNails/2)])
    .flatMap(([y, z]) => [[1, y, z], [-1, y, z]]);

//// BODY ////

layer('body').color('#b8bcc2');

// the shoe seen from the front: a U, with the joist on z = 0
shoe = polyline([-half - thick, 0, -thick], [half + thick, 0, -thick], [half + thick, 0, height], [half, 0, height], [half, 0, 0],
    [-half, 0, 0], [-half, 0, height], [-half - thick, 0, height], [-half - thick, 0, -thick]).hide();

// a flange lies against the beam
wing = polyline([half, 0, 0], [half + thick + flange, 0, 0], [half + thick + flange, 0, height], [half, 0, height], [half, 0, 0]).hide();

if ($DETAIL === 'low')
{
    shoe.copy().show().name('back');
    shoe.copy().show().moveY(-depth).name('front');
    wing.copy().show().name('right');
    wing.copy().show().mirrorX(0).name('left');
}

if ($DETAIL !== 'low')
{
    hanger = shoe.extrude(depth, [0, -1, 0]);
    hanger.union(wing.extrude(thick, [0, -1, 0]).tmp());
    hanger.union(wing.extrude(thick, [0, -1, 0]).mirrorX(0).tmp());
}

if ($DETAIL === 'high')
{
    // One pin to cut a hole along y, for a flange. One along x, through both sides of the shoe
    pinY = polyline([0, -2 * thick, 0], [hole/2, -2 * thick, 0], [hole/2, thick, 0], [0, thick, 0], [0, -2 * thick, 0]).revolve(360, [0, 0, 0], [0, 1, 0], 12).tmp();
    pinX = polyline([-width, 0, 0], [-width, hole/2, 0], [width, hole/2, 0], [width, 0, 0], [-width, 0, 0]).revolve(360, [0, 0, 0], [1, 0, 0], 12).tmp();
    holes = beamSpots.map(([x, z]) => pinY.copy().move(x, 0, z))
        .concat(joistSpots.filter(([side]) => side === 1).map(([side, y, z]) => pinX.copy().move(0, y, z)));

    // all holes are cut in one go
    hanger.subtract(collection(holes).tmp());
}

//// ANCHORS ////

// The seat goes against the side of the beam, the end of the joist on 'joist': hanger.place(beam.select('F||front'))
$anchor('seat', [0, 0, 0], { axis: 'y', turn: 'z', default: true });
$anchor('joist', [0, 0, 0], { axis: 'z', turn: '-y' });

// the holes, first those of the beam: nail.copy().place(hanger.anchor('hole1'))
beamSpots.forEach(([x, z], i) => $anchor(`hole${i + 1}`, [x, -thick, z], { axis: '-y' }));
joistSpots.forEach(([side, y, z], i) => $anchor(`hole${beamSpots.length + i + 1}`, [side * (half + thick), y, z], { axis: [side, 0, 0] }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // the detail 'low' has no solid to draw: the sheet then shows the medium one
    solid = $DETAIL === 'low'
        ? shoe.extrude(depth, [0, -1, 0]).tmp().union(wing.extrude(thick, [0, -1, 0]).tmp()).union(wing.extrude(thick, [0, -1, 0]).mirrorX(0).tmp())
        : hanger;
    views = make.foldoutView(collection(solid), { views: ['front', 'right'], gap: width * 0.5, featureAngle: 25, projectionLines: false });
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
        title: 'Joist hanger',
        description: `${$SIZE} ${us ? 'in lumber' : 'mm'}, bent steel. Carries the end of a joist on the side of a beam.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

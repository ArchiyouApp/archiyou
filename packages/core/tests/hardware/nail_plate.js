// nail_plate
// Flat steel plate (EU) or strap (US) with nail holes, to join pieces of timber in one plane.
// It lies on z = 0 with its middle at the origin and its length along x.

//// SIZES ////
// size: [length, width, thickness, holes over the length, holes over the width, step along x, step along y, hole]
// The holes are a regular pattern, not that of a product

EU = { // mm, the holes on a grid of 20 mm
    '120x40':  [120, 40,  2, 6,  2, 20, 20, 5],
    '160x60':  [160, 60,  2, 8,  3, 20, 20, 5],
    '200x60':  [200, 60,  2, 10, 3, 20, 20, 5],
    '240x60':  [240, 60,  2, 12, 3, 20, 20, 5],
    '200x80':  [200, 80,  2, 10, 4, 20, 20, 5],
    '240x80':  [240, 80,  2, 12, 4, 20, 20, 5],
    '200x100': [200, 100, 2, 10, 5, 20, 20, 5],
    '300x100': [300, 100, 2, 15, 5, 20, 20, 5],
    '300x120': [300, 120, 2, 15, 6, 20, 20, 5],
};
US = { // inch, 20 gauge straps of 1-1/4 inch wide
    '9':  [9,  1.25, 0.036, 6,  2, 1.5, 0.625, 0.17],
    '12': [12, 1.25, 0.036, 8,  2, 1.5, 0.625, 0.17],
    '15': [15, 1.25, 0.036, 10, 2, 1.5, 0.625, 0.17],
    '18': [18, 1.25, 0.036, 12, 2, 1.5, 0.625, 0.17],
    '24': [24, 1.25, 0.036, 16, 2, 1.5, 0.625, 0.17],
    '36': [36, 1.25, 0.036, 24, 2, 1.5, 0.625, 0.17],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Length (inch)' : 'Size (mm)', order: 1, default: us ? 12 : '200x80', options: us ? [9, 12, 15, 18, 24, 36] : Object.keys(EU) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('120x40', { LOCALE: 'EU', SIZE: '120x40' });
$PARAMS.preset('200x60', { LOCALE: 'EU', SIZE: '200x60' });
$PARAMS.preset('200x80', { LOCALE: 'EU', SIZE: '200x80' });
$PARAMS.preset('200x100', { LOCALE: 'EU', SIZE: '200x100' });
$PARAMS.preset('300x100', { LOCALE: 'EU', SIZE: '300x100' });
$PARAMS.preset('9 inch strap', { LOCALE: 'US', SIZE: 9 });
$PARAMS.preset('12 inch strap', { LOCALE: 'US', SIZE: 12 });
$PARAMS.preset('18 inch strap', { LOCALE: 'US', SIZE: 18 });
$PARAMS.preset('24 inch strap', { LOCALE: 'US', SIZE: 24 });
$PARAMS.preset('36 inch strap', { LOCALE: 'US', SIZE: 36 });

//// SIZES IN MM ////

// numbers of holes are no lengths: only the others go to mm
[length, width, thick, countX, countY, stepX, stepY, hole] = sizes[$SIZE].map((v, i) => i === 3 || i === 4 ? v : v * unit);

// where the holes sit: a grid around the middle, row by row
spots = Array(countX * countY).fill(0).map((v, i) => [(i % countX - (countX - 1)/2) * stepX, (Math.floor(i / countX) - (countY - 1)/2) * stepY]);

//// BODY ////

layer('body').color('#b8bcc2');

outline = rect(length, width).hide();

if ($DETAIL === 'low')
{
    outline.copy().show().name('bottom');
    outline.copy().show().moveZ(thick).name('top');
}

if ($DETAIL !== 'low')
{
    plate = outline.extrude(thick, [0, 0, 1]);
}

if ($DETAIL === 'high')
{
    // one pin to cut a hole, copied over the grid
    pin = polyline([0, 0, -thick], [hole/2, 0, -thick], [hole/2, 0, 2 * thick], [0, 0, 2 * thick], [0, 0, -thick])
        .revolve(360, [0, 0, 0], [0, 0, 1], 12).tmp();
    holes = spots.map(([x, y]) => pin.copy().move(x, y, 0));

    // all holes are cut in one go
    plate.subtract(collection(holes).tmp());
}

//// ANCHORS ////

// The seat lies on the timber, a nail goes in every hole: nail.copy().place(plate.anchor('hole1'))
$anchor('seat', [0, 0, 0], { axis: '-z', turn: 'x', default: true });
spots.forEach(([x, y], i) => $anchor(`hole${i + 1}`, [x, y, thick], { axis: 'z' }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // the detail 'low' has no solid to draw: the sheet then shows the medium one
    solid = $DETAIL === 'low' ? outline.extrude(thick, [0, 0, 1]).tmp() : plate;
    views = make.foldoutView(collection(solid), { views: ['front', 'right'], gap: width * 0.4, featureAngle: 25, projectionLines: false });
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
        title: us ? 'Strap tie' : 'Nail plate',
        description: `${us ? `${$SIZE} x 1-1/4 in` : `${$SIZE} mm`}, flat steel with nail holes. Joins timber in one plane.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

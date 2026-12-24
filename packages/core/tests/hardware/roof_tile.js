// roof_tile
// Interlocking roof tiles that fill a roof plane: how many courses and columns there are follows from its size.
// The battens are at z = 0, the eaves at y = 0. The columns are laid along x, the courses go up along y.

//// SIZES ////
// size: [length of a tile, cover width, smallest and largest gauge (the distance between the battens), height of the wave, thickness]
// Length, cover and gauge are usual ones. Wave and thickness are chosen, and so are the length and gauge of the flat tile.
// US: the cover is 100 sq ft divided by the sourced number of tiles and the length in sight (3 inch headlap)

EU = { // mm, by cover width
    'pan 206':  [372, 206, 311, 315, 45, 14],
    'pan 225':  [420, 225, 324, 356, 45, 14],
    'pan 261':  [480, 261, 335, 393, 50, 14],
    'flat 300': [420, 300, 310, 345, 0,  20],
};
US = { // inch, by length and overall width
    'wave 17 x 12-3/8':   [17,     11.56, 13,     14,     2, 0.6],
    'flat 16-1/2 x 13':   [16.5,   11.72, 12.5,   13.5,   0, 1],
    'flat 16-1/8 x 10-1/8': [16.125, 8.92, 12.125, 13.125, 0, 1],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch
long = us ? 304.8 : 1; // the roof is in mm or feet

$PARAMS.define('SIZE', 'options', { label: us ? 'Tile (inch)' : 'Tile, by cover width (mm)', order: 1, default: Object.keys(sizes)[us ? 0 : 1], options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 4, default: 'medium', options: ['low', 'medium', 'high'] });

// 'high' makes every tile a solid of its own: only for a small part of a roof
high = $DETAIL === 'high';
$PARAMS.define('WIDTH', 'number', { label: us ? 'Width of the roof (ft)' : 'Width of the roof (mm)', order: 2, default: us ? 6 : 2000, min: us ? 3 : 1000, max: high ? (us ? 10 : 3000) : (us ? 60 : 20000), step: us ? 0.5 : 10 });
$PARAMS.define('LENGTH', 'number', { label: us ? 'Length up the slope (ft)' : 'Length up the slope (mm)', order: 3, default: us ? 6 : 2000, min: us ? 3 : 1000, max: high ? (us ? 10 : 3000) : (us ? 30 : 10000), step: us ? 0.5 : 10 });

$PARAMS.preset('Pan 225, 2 x 2 m', { LOCALE: 'EU', SIZE: 'pan 225', WIDTH: 2000, LENGTH: 2000 });
$PARAMS.preset('Pan 225, 8 x 5 m', { LOCALE: 'EU', SIZE: 'pan 225', WIDTH: 8000, LENGTH: 5000 });
$PARAMS.preset('Pan 206, 2 x 2 m', { LOCALE: 'EU', SIZE: 'pan 206', WIDTH: 2000, LENGTH: 2000 });
$PARAMS.preset('Pan 261, 8 x 5 m', { LOCALE: 'EU', SIZE: 'pan 261', WIDTH: 8000, LENGTH: 5000 });
$PARAMS.preset('Flat 300, 8 x 5 m', { LOCALE: 'EU', SIZE: 'flat 300', WIDTH: 8000, LENGTH: 5000 });
$PARAMS.preset('Wave 17 x 12-3/8, 6 x 6 ft', { LOCALE: 'US', SIZE: 'wave 17 x 12-3/8', WIDTH: 6, LENGTH: 6 });
$PARAMS.preset('Wave 17 x 12-3/8, 24 x 16 ft', { LOCALE: 'US', SIZE: 'wave 17 x 12-3/8', WIDTH: 24, LENGTH: 16 });
$PARAMS.preset('Flat 16-1/2 x 13, 24 x 16 ft', { LOCALE: 'US', SIZE: 'flat 16-1/2 x 13', WIDTH: 24, LENGTH: 16 });

//// LAYOUT ////

[tile, cover, gaugeMin, gaugeMax, wave, thick] = sizes[$SIZE].map(v => v * unit);
length = $LENGTH * long;

// Whole tiles only: the width is the nearest number of columns. The gauge is as large as it can be to end at the ridge.
// On a short roof it can come out below its smallest: then the lowest course is laid closer
columns = Math.round($WIDTH * long / cover);
width = columns * cover;
rows = Math.ceil((length - tile) / gaugeMax - 0.001) + 1;
gauge = (length - tile) / (rows - 1);

//// BODY ////

layer('body').color('#a5563c');

// A tile leans: its low end lies on the course below, its high end on the batten
lift = thick * tile / gauge;   // height of the low end
slope = [0, tile, -lift];      // from the low end to the high end
long1 = Math.hypot(tile, lift);

// The upper side of one tile from left to right: the pan, then the roll at the right that laps over the next tile.
// Flat tiles have a straight one, with a small groove at the joint
shape = wave
    ? [[0, 0.3], [0.08, 0.12], [0.2, 0], [0.45, 0], [0.6, 0.25], [0.72, 0.75], [0.83, 1], [0.93, 0.8], [1, 0.3]]
    : [[0, 0], [1, 0]];
edge = high ? 1.5 : 0; // 'high': a joint of 3 mm between the tiles, so each is seen
tops = high ? 1 : columns;
top = Array(tops).fill(0).flatMap((v, i) => shape
    .filter((p, n) => i === 0 || n > 0 || high)
    .map(([x, up]) => [i * cover + edge + x * (cover - 2 * edge), 0, lift + thick + up * (wave - thick)]));
section = polyline(top.concat([...top].reverse().map(([x, y, z]) => [x, y, z - thick]), [top[0]])).hide();

// one course as a whole, or one tile
piece = section.extrude(long1, slope).hide();
parts = high
    ? collection(Array(rows * columns).fill(0).map((v, i) => piece.copy().show().move(i % columns * cover, Math.floor(i / columns) * gauge, 0).name(`tile${i + 1}`)))
    : collection(Array(rows).fill(0).map((v, i) => piece.copy().show().moveY(i * gauge).name(`course${i + 1}`)));

if ($DETAIL === 'low')
{
    // the outline of the roof, with a line for every course
    parts.hide();
    height = lift + Math.max(thick, wave);
    rectBetween([0, 0, 0], [width, length, 0]).name('bottom');
    Array(rows).fill(0).forEach((v, i) => line([0, i * gauge, height], [width, i * gauge, height]).name(`course${i + 1}`));
    line([0, length, height], [width, length, height]).name('ridge');
}

//// ANCHORS ////

// The middle of the roof, on the battens, and its lower left corner: tiles.place(roof.select('F||top'))
$anchor('seat', [width/2, length/2, 0], { axis: '-z', turn: 'y', default: true });
$anchor('eave', [0, 0, 0], { axis: '-z', turn: 'y' });
// the sides, for the verge tiles: verge.place(tiles.anchor('sideRight'), 'tiles')
$anchor('sideLeft', [0, 0, 0], { axis: '-x', turn: 'y' });
$anchor('sideRight', [width, 0, 0], { axis: 'x', turn: 'y' });

calc.metric('Tiles', rows * columns);
calc.metric('Gauge', Math.round(gauge), { unit: 'mm' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: Math.max(width, length) * 0.15, featureAngle: 25, projectionLines: false });
    views.getAnnotations().forEach(dim => dim.roundDecimals = 0);
    return {
        views: views,
        iso: solids.iso([-1, -1, 1], { dims: false, featureAngle: 25 }),
    };
});

docs.create('spec')
    .pipeline('spec')
    .page('spec').size('A4').orientation('landscape').padding('1cm')
    .titleblock({
        title: 'Roof tile',
        description: `${$SIZE} ${us ? 'in' : 'mm'}. ${rows} courses of ${columns}, ${rows * columns} tiles, gauge ${(gauge / unit).toFixed(us ? 1 : 0)} (usual: ${gaugeMin / unit} to ${gaugeMax / unit}). Covers a pitched roof.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

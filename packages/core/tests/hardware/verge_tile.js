// verge_tile
// Roof tiles with a side that hangs down over the edge of the roof, for the outer column at the left or right.
// The battens are at z = 0, the eaves at y = 0. The column joins the other tiles at x = 0.

//// SIZES ////
// size: [length of a tile, cover width, smallest and largest gauge, height of the wave, thickness, height of the side]
// The same tiles as in roof_tile, with the same layout. The height of the side is chosen

EU = { // mm, by cover width
    'pan 206':  [372, 206, 311, 315, 45, 14, 100],
    'pan 225':  [420, 225, 324, 356, 45, 14, 100],
    'pan 261':  [480, 261, 335, 393, 50, 14, 100],
    'flat 300': [420, 300, 310, 345, 0,  20, 100],
};
US = { // inch, by length and overall width
    'wave 17 x 12-3/8':   [17,     11.56, 13,     14,     2, 0.6, 4],
    'flat 16-1/2 x 13':   [16.5,   11.72, 12.5,   13.5,   0, 1,   4],
    'flat 16-1/8 x 10-1/8': [16.125, 8.92, 12.125, 13.125, 0, 1,  4],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch
long = us ? 304.8 : 1; // the roof is in mm or feet

$PARAMS.define('SIZE', 'options', { label: us ? 'Tile (inch)' : 'Tile, by cover width (mm)', order: 1, default: Object.keys(sizes)[us ? 0 : 1], options: Object.keys(sizes) });
$PARAMS.define('SIDE', 'options', { label: 'Side of the roof', order: 2, default: 'right', options: ['left', 'right'] });
$PARAMS.define('LENGTH', 'number', { label: us ? 'Length up the slope (ft)' : 'Length up the slope (mm)', order: 3, default: us ? 6 : 2000, min: us ? 3 : 1000, max: us ? 30 : 10000, step: us ? 0.5 : 10 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 4, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Pan 225 right, 2 m', { LOCALE: 'EU', SIZE: 'pan 225', SIDE: 'right', LENGTH: 2000 });
$PARAMS.preset('Pan 225 left, 2 m', { LOCALE: 'EU', SIZE: 'pan 225', SIDE: 'left', LENGTH: 2000 });
$PARAMS.preset('Pan 225 right, 5 m', { LOCALE: 'EU', SIZE: 'pan 225', SIDE: 'right', LENGTH: 5000 });
$PARAMS.preset('Flat 300 right, 5 m', { LOCALE: 'EU', SIZE: 'flat 300', SIDE: 'right', LENGTH: 5000 });
$PARAMS.preset('Wave 17 x 12-3/8 right, 16 ft', { LOCALE: 'US', SIZE: 'wave 17 x 12-3/8', SIDE: 'right', LENGTH: 16 });
$PARAMS.preset('Wave 17 x 12-3/8 left, 16 ft', { LOCALE: 'US', SIZE: 'wave 17 x 12-3/8', SIDE: 'left', LENGTH: 16 });
$PARAMS.preset('Flat 16-1/2 x 13 right, 16 ft', { LOCALE: 'US', SIZE: 'flat 16-1/2 x 13', SIDE: 'right', LENGTH: 16 });

//// LAYOUT ////

[tile, cover, gaugeMin, gaugeMax, wave, thick, side] = sizes[$SIZE].map(v => v * unit);
length = $LENGTH * long;

// as in roof_tile: the gauge is as large as it can be to end at the ridge
rows = Math.ceil((length - tile) / gaugeMax - 0.001) + 1;
gauge = (length - tile) / (rows - 1);

//// BODY ////

layer('body').color('#a5563c');

// a tile leans: its low end lies on the course below, its high end on the batten
lift = thick * tile / gauge;
slope = [0, tile, -lift];
long1 = Math.hypot(tile, lift);

// the upper side of a tile from left to right, as in roof_tile
right = $SIDE === 'right';
from = right ? 0 : -cover;
top = (wave
    ? [[0, 0.3], [0.08, 0.12], [0.2, 0], [0.45, 0], [0.6, 0.25], [0.72, 0.75], [0.83, 1], [0.93, 0.8], [1, 0.3]]
    : [[0, 0], [1, 0]])
    .map(([x, up]) => [from + x * cover, 0, lift + thick + up * (wave - thick)]);
low = [...top].reverse().map(([x, y, z]) => [x, y, z - thick]);

// the side that hangs down, outside of the tile: from the upper corner down, and up again to the lower corner
z = (right ? top.at(-1) : top[0])[2];
hang = right
    ? [[cover + thick, 0, z], [cover + thick, 0, z - side], [cover, 0, z - side]]
    : [[-cover, 0, z - side], [-cover - thick, 0, z - side], [-cover - thick, 0, z]];
section = polyline(right ? top.concat(hang, low, [top[0]]) : top.concat(low, hang, [top[0]])).hide();

piece = section.extrude(long1, slope).hide();
parts = collection(Array(rows).fill(0).map((v, i) => piece.copy().show().moveY(i * gauge).name(`tile${i + 1}`)));

if ($DETAIL === 'low')
{
    // the outline, with a line for every tile
    parts.hide();
    edge = right ? cover + thick : -cover - thick;
    height = lift + Math.max(thick, wave);
    bottom = z - side - lift;
    line([edge, 0, bottom + lift], [edge, length - tile, bottom + lift]).name('side');
    line([edge, length - tile, bottom + lift], [edge, length, bottom]).name('end');
    Array(rows).fill(0).forEach((v, i) => line([0, i * gauge, height], [edge, i * gauge, height]).name(`course${i + 1}`));
    line([0, 0, height], [0, length, height]).name('joint');
}

//// ANCHORS ////

// Where it lies on the battens, and where it joins the other tiles: verge.place(tiles.anchor('sideRight'), 'tiles')
$anchor('seat', [from + cover/2, length/2, 0], { axis: '-z', turn: 'y', default: true });
$anchor('tiles', [0, 0, 0], { axis: right ? '-x' : 'x', turn: 'y' });

calc.metric('Tiles', rows);

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: length * 0.15, featureAngle: 25, projectionLines: false });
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
        title: 'Verge tile',
        description: `${$SIZE} ${us ? 'in' : 'mm'}, ${$SIDE} side. ${rows} tiles, gauge ${(gauge / unit).toFixed(us ? 1 : 0)} (usual: ${gaugeMin / unit} to ${gaugeMax / unit}). Closes the side of a tiled roof.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

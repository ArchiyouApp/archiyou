// ridge_tile
// Tiles that cover the ridge of a roof, or a hip: a row of round or angular caps, each over the end of the next.
// The ridge runs along x at y = 0. The edges of the tiles are at z = 0.

//// SIZES ////
// size: [length of a tile, largest cover length, width, height, thickness]
// Number per metre (EU: 2.4 to 2.95) and headlap (US: 2 inch or more) are usual ones. Width, height and thickness are chosen

EU = { // mm, by the number per metre
    '2.5 per m': [450, 400, 240, 105, 14],
    '3 per m':   [390, 335, 210, 95,  14],
};
US = { // inch, by length
    '16-1/2': [16.5, 14.5, 9.5, 4.25, 0.6],
    '18':     [18,   16,   10,  4.5,  0.6],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch
long = us ? 304.8 : 1; // the ridge is in mm or feet

$PARAMS.define('SIZE', 'options', { label: us ? 'Tile length (inch)' : 'Tiles', order: 1, default: us ? '16-1/2' : '2.5 per m', options: us ? ['16-1/2', '18'] : ['2.5 per m', '3 per m'] });
$PARAMS.define('TYPE', 'options', { label: 'Shape', order: 2, default: 'round', options: ['round', 'angular'] });
$PARAMS.define('LENGTH', 'number', { label: us ? 'Length of the ridge (ft)' : 'Length of the ridge (mm)', order: 3, default: us ? 6 : 2000, min: us ? 3 : 1000, max: us ? 60 : 20000, step: us ? 0.5 : 10 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 4, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Round, 2 m', { LOCALE: 'EU', SIZE: '2.5 per m', TYPE: 'round', LENGTH: 2000 });
$PARAMS.preset('Round, 8 m', { LOCALE: 'EU', SIZE: '2.5 per m', TYPE: 'round', LENGTH: 8000 });
$PARAMS.preset('Angular, 2 m', { LOCALE: 'EU', SIZE: '2.5 per m', TYPE: 'angular', LENGTH: 2000 });
$PARAMS.preset('Angular, 3 per m, 8 m', { LOCALE: 'EU', SIZE: '3 per m', TYPE: 'angular', LENGTH: 8000 });
$PARAMS.preset('Round, 6 ft', { LOCALE: 'US', SIZE: '16-1/2', TYPE: 'round', LENGTH: 6 });
$PARAMS.preset('Round, 24 ft', { LOCALE: 'US', SIZE: '16-1/2', TYPE: 'round', LENGTH: 24 });
$PARAMS.preset('Angular, 24 ft', { LOCALE: 'US', SIZE: '16-1/2', TYPE: 'angular', LENGTH: 24 });

//// LAYOUT ////

[tile, coverMax, width, height, thick] = sizes[$SIZE].map(v => v * unit);
length = $LENGTH * long;
count = Math.ceil((length - tile) / coverMax - 0.001) + 1;
cover = (length - tile) / (count - 1); // the length in sight, so that the last tile ends with the ridge

//// BODY ////

layer('body').color('#a5563c');

// a tile leans: its high end lies on the end of the tile before
lift = thick * tile / cover;
long1 = Math.hypot(tile, lift);

// the outside of a tile, seen along the ridge: half an ellipse, or a flat top with two slopes
points = $DETAIL === 'high' ? 24 : 12;
outside = $TYPE === 'round'
    ? Array(points + 1).fill(0).map((v, i) => [Math.cos(Math.PI * i / points), Math.sin(Math.PI * i / points)])
    : [[1, 0], [0.3, 1], [-0.3, 1], [-1, 0]];
outer = outside.map(([y, z]) => [0, y * width/2, z * height + lift]);
inner = outside.map(([y, z]) => [0, y * (width/2 - thick), z * (height - thick) + lift]).reverse();
section = polyline(outer.concat(inner, [outer[0]])).hide();

piece = section.extrude(long1, [tile, 0, -lift]).hide();
parts = collection(Array(count).fill(0).map((v, i) => piece.copy().show().moveX(i * cover).name(`tile${i + 1}`)));

if ($DETAIL === 'low')
{
    // the outline of the ridge, with a line for every tile
    parts.hide();
    rectBetween([0, -width/2, 0], [length, width/2, 0]).name('bottom');
    Array(count).fill(0).forEach((v, i) => polyline([i * cover, -width/2, lift], [i * cover, 0, height + lift], [i * cover, width/2, lift]).name(`tile${i + 1}`));
    line([0, 0, height + lift], [length, 0, height]).name('ridge');
}

//// ANCHORS ////

// The middle of the ridge, and its two ends: ridge.place({ at: top, axis: '-z', turn: 'x' })
$anchor('seat', [length/2, 0, 0], { axis: '-z', turn: 'x', default: true });
$anchor('gable1', [0, 0, 0], { axis: '-x', turn: 'z' });
$anchor('gable2', [length, 0, 0], { axis: 'x', turn: 'z' });

calc.metric('Tiles', count);

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: length * 0.12, featureAngle: 25, projectionLines: false });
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
        title: 'Ridge tile',
        description: `${$TYPE === 'round' ? 'Half round' : 'Angular'}, ${us ? $SIZE + ' in long' : $SIZE}. ${count} tiles over ${$LENGTH} ${us ? 'ft' : 'mm'}. Covers the ridge or a hip of a tiled roof.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

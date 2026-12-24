// corrugated_sheet
// Sheets with round waves that cover a roof or wall: steel, or fibre cement (EU). As many as the width needs, the last one cut.
// They lie flat on z = 0, side by side along x. The waves run along y, up the slope.

//// SIZES ////
// size: [height of the waves, waves in a sheet, cover width of a sheet, thickness]
// The pitch follows from cover and waves: 76, 175 and 67 mm. A real sheet is wider: it laps over its neighbour

EU = { // mm, named by height and pitch. The last one is fibre cement
    '18/76':  [18, 14, 1064, 0.5],
    '51/177': [51, 6,  1050, 6.5],
};
US = { // inch, 29 and 26 gauge
    '1/2 x 2-2/3, 29 ga': [0.5, 9, 24, 0.014],
    '1/2 x 2-2/3, 26 ga': [0.5, 9, 24, 0.018],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch
long = us ? 304.8 : 1; // the roof is in mm or feet

$PARAMS.define('SIZE', 'options', { label: us ? 'Waves (inch)' : 'Waves (mm)', order: 1, default: Object.keys(sizes)[0], options: Object.keys(sizes) });
$PARAMS.define('WIDTH', 'number', { label: us ? 'Width to cover (ft)' : 'Width to cover (mm)', order: 2, default: us ? 12 : 4000, min: us ? 1 : 300, max: us ? 60 : 20000, step: us ? 0.5 : 10 });
$PARAMS.define('LENGTH', 'number', { label: us ? 'Length of the sheets (ft)' : 'Length of the sheets (mm)', order: 3, default: us ? 8 : 2500, min: us ? 1 : 500, max: us ? 30 : 9000, step: us ? 0.5 : 10 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 4, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('18/76 steel, one sheet of 2.5 m', { LOCALE: 'EU', SIZE: '18/76', WIDTH: 1060, LENGTH: 2500 });
$PARAMS.preset('18/76 steel, 4 x 2.5 m', { LOCALE: 'EU', SIZE: '18/76', WIDTH: 4000, LENGTH: 2500 });
$PARAMS.preset('51/177 fibre cement, one sheet of 2440', { LOCALE: 'EU', SIZE: '51/177', WIDTH: 1050, LENGTH: 2440 });
$PARAMS.preset('51/177 fibre cement, 4 x 2.44 m', { LOCALE: 'EU', SIZE: '51/177', WIDTH: 4000, LENGTH: 2440 });
$PARAMS.preset('29 ga, one sheet of 8 ft', { LOCALE: 'US', SIZE: '1/2 x 2-2/3, 29 ga', WIDTH: 2, LENGTH: 8 });
$PARAMS.preset('29 ga, 12 x 8 ft', { LOCALE: 'US', SIZE: '1/2 x 2-2/3, 29 ga', WIDTH: 12, LENGTH: 8 });
$PARAMS.preset('26 ga, 12 x 12 ft', { LOCALE: 'US', SIZE: '1/2 x 2-2/3, 26 ga', WIDTH: 12, LENGTH: 12 });

//// SIZES IN MM ////

[height, waves, cover, thick] = sizes[$SIZE].map((v, i) => i === 1 ? v : v * unit); // the number of waves is no length
width = $WIDTH * long;
length = $LENGTH * long;
pitch = cover / waves;
count = Math.ceil(width / cover - 0.001); // number of sheets
fibre = $SIZE === '51/177';

//// BODY ////

layer('body').color(fibre ? '#9a9a94' : '#b8bcc2');

// the upper side of one sheet: a wave through points, starting low. The more points, the rounder
points = $DETAIL === 'high' ? 16 : 8;
swing = (height - thick) / 2;
top = Array(waves * points + 1).fill(0).map((v, i) => [i * pitch / points, 0, thick + swing * (1 - Math.cos(2 * Math.PI * i / points))]);

// back along the lower side. The thickness is measured upright
section = polyline(top.concat([...top].reverse().map(([x, y, z]) => [x, y, z - thick]), [top[0]])).hide();
sheet = section.extrude(length, [0, 1, 0]).hide();

parts = collection(Array(count).fill(0).map((v, i) => sheet.copy().show().moveX(i * cover).name(`sheet${i + 1}`)));

// the last sheet is cut to the width
if (count * cover - width > 1)
{
    parts.last().subtract(boxBetween([width, -1, -1], [width + cover, length + 1, height + 1]).tmp());
}

if ($DETAIL === 'low')
{
    parts.hide();
    rectBetween([0, 0, 0], [width, length, 0]).name('bottom');
    rectBetween([0, 0, height], [width, length, height]).name('top');
    Array(count - 1).fill(0).forEach((v, i) => line([(i + 1) * cover, 0, height], [(i + 1) * cover, length, height]).name(`joint${i + 1}`));
}

//// ANCHORS ////

// The middle of the roof, and its lower left corner. The waves run up the slope: sheets.place(roof.select('F||top'))
$anchor('seat', [width/2, length/2, 0], { axis: '-z', turn: 'y', default: true });
$anchor('eave', [0, 0, 0], { axis: '-z', turn: 'y' });

calc.metric('Sheets', count);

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
        title: 'Corrugated sheet',
        description: `${$SIZE} ${us ? 'in' : 'mm'}, ${fibre ? 'fibre cement' : 'steel'}. ${count} sheet${count > 1 ? 's' : ''}, ${$WIDTH} x ${$LENGTH} ${us ? 'ft' : 'mm'}. Covers a roof or wall.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

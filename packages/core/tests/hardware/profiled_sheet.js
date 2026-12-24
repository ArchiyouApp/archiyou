// profiled_sheet
// Steel sheets with trapezoidal ribs that cover a roof or wall: as many as its width needs, the last one cut.
// They lie flat on z = 0, side by side along x. The ribs run along y, up the slope.

//// SIZES ////
// size: [height, pitch of the ribs, cover width of a sheet, flat top of a rib, slope of a side (over x), thickness]
// The number of ribs follows from cover and pitch. The slope of the sides is what the flat parts leave

EU = { // mm, common profiles, named by height and pitch
    '35/207': [35, 207, 1035, 40, 24, 0.63],
    '40/183': [40, 183, 915,  40, 12, 0.63],
    '85/280': [85, 280, 1120, 40, 60, 0.75],
};
US = { // inch, 26 and 24 gauge. The top of the 12 inch rib is chosen
    '1-1/4 x 12':  [1.25, 12,  36, 2,   1,   0.018],
    '1-1/2 x 7.2': [1.5,  7.2, 36, 2.1, 1.5, 0.024],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch
long = us ? 304.8 : 1; // the roof is in mm or feet

$PARAMS.define('SIZE', 'options', { label: us ? 'Profile (inch)' : 'Profile (mm)', order: 1, default: Object.keys(sizes)[0], options: Object.keys(sizes) });
$PARAMS.define('WIDTH', 'number', { label: us ? 'Width to cover (ft)' : 'Width to cover (mm)', order: 2, default: us ? 12 : 4000, min: us ? 1 : 300, max: us ? 60 : 20000, step: us ? 0.5 : 10 });
$PARAMS.define('LENGTH', 'number', { label: us ? 'Length of the sheets (ft)' : 'Length of the sheets (mm)', order: 3, default: us ? 10 : 3000, min: us ? 1 : 500, max: us ? 40 : 12000, step: us ? 0.5 : 10 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 4, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('35/207, one sheet of 3 m', { LOCALE: 'EU', SIZE: '35/207', WIDTH: 1030, LENGTH: 3000 });
$PARAMS.preset('35/207, 4 x 3 m', { LOCALE: 'EU', SIZE: '35/207', WIDTH: 4000, LENGTH: 3000 });
$PARAMS.preset('35/207, 8 x 5 m', { LOCALE: 'EU', SIZE: '35/207', WIDTH: 8000, LENGTH: 5000 });
$PARAMS.preset('40/183, 4 x 3 m', { LOCALE: 'EU', SIZE: '40/183', WIDTH: 4000, LENGTH: 3000 });
$PARAMS.preset('85/280, 6 x 6 m', { LOCALE: 'EU', SIZE: '85/280', WIDTH: 6000, LENGTH: 6000 });
$PARAMS.preset('1-1/4 x 12, one sheet of 10 ft', { LOCALE: 'US', SIZE: '1-1/4 x 12', WIDTH: 3, LENGTH: 10 });
$PARAMS.preset('1-1/4 x 12, 12 x 10 ft', { LOCALE: 'US', SIZE: '1-1/4 x 12', WIDTH: 12, LENGTH: 10 });
$PARAMS.preset('1-1/4 x 12, 24 x 16 ft', { LOCALE: 'US', SIZE: '1-1/4 x 12', WIDTH: 24, LENGTH: 16 });
$PARAMS.preset('1-1/2 x 7.2, 12 x 10 ft', { LOCALE: 'US', SIZE: '1-1/2 x 7.2', WIDTH: 12, LENGTH: 10 });

//// SIZES IN MM ////

[height, pitch, cover, crown, slope, thick] = sizes[$SIZE].map(v => v * unit);
width = $WIDTH * long;
length = $LENGTH * long;
ribs = Math.round(cover / pitch);
count = Math.ceil(width / cover - 0.001); // number of sheets
valley = pitch - crown - 2 * slope;       // the flat part between two ribs

//// BODY ////

layer('body').color('#8f9aa3');

// The upper side of one sheet from left to right: for every rib half a valley, up, the top, down, half a valley
top = Array(ribs).fill(0).flatMap((v, i) => [[0, 0], [valley/2, 0], [valley/2 + slope, 1], [valley/2 + slope + crown, 1], [pitch - valley/2, 0]]
    .map(([x, up]) => [i * pitch + x, 0, thick + up * (height - thick)]))
    .concat([[cover, 0, thick]]);

if ($DETAIL === 'high')
{
    // the bends are not sharp: every corner is cut off, 5 mm to both sides of it
    corners = top;
    top = corners.flatMap((p, i) => i === 0 || i === corners.length - 1 ? [p] : [corners[i - 1], corners[i + 1]].map(q =>
    {
        part = 5 / Math.hypot(q[0] - p[0], q[2] - p[2]);
        return [p[0] + part * (q[0] - p[0]), 0, p[2] + part * (q[2] - p[2])];
    }));
}

// back along the lower side. The thickness is measured upright
section = polyline(top.concat([...top].reverse().map(([x, y, z]) => [x, y, z - thick]), [top[0]])).hide();
sheet = section.extrude(length, [0, 1, 0]).hide();

parts = collection(Array(count).fill(0).map((v, i) => sheet.copy().show().moveX(i * cover).name(`sheet${i + 1}`)));

// the last sheet is cut to the width
rest = count * cover - width;
if (rest > 1)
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

// The middle of the roof, and its lower left corner. The ribs run up the slope: sheets.place(roof.select('F||top'))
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
        title: 'Profiled sheet',
        description: `${$SIZE} ${us ? 'in' : 'mm'}, steel. ${count} sheet${count > 1 ? 's' : ''} with ${ribs} ribs, ${$WIDTH} x ${$LENGTH} ${us ? 'ft' : 'mm'}. Covers a roof or wall.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

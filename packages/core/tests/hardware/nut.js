// nut
// Hexagon nut for metric (EU) or unified coarse thread (US).
// It lies on z = 0, the bolt runs along the z axis.

//// SIZES ////
// size: [thread diameter, across flats, thickness, thread pitch]

EU = { // mm, ISO 4032
    M6:  [6,  10, 5.2,  1],
    M8:  [8,  13, 6.8,  1.25],
    M10: [10, 16, 8.4,  1.5],
    M12: [12, 18, 10.8, 1.75],
    M16: [16, 24, 14.8, 2],
    M20: [20, 30, 18,   2.5],
};
US = { // inch, ASME B18.2.2
    '1/4':  [1/4,  7/16,  7/32,  1/20],
    '5/16': [5/16, 1/2,   17/64, 1/18],
    '3/8':  [3/8,  9/16,  21/64, 1/16],
    '1/2':  [1/2,  3/4,   7/16,  1/13],
    '5/8':  [5/8,  15/16, 35/64, 1/11],
    '3/4':  [3/4,  9/8,   41/64, 1/10],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: 'Thread', order: 1, default: us ? '1/2' : 'M12', options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('M6', { LOCALE: 'EU', SIZE: 'M6' });
$PARAMS.preset('M8', { LOCALE: 'EU', SIZE: 'M8' });
$PARAMS.preset('M10', { LOCALE: 'EU', SIZE: 'M10' });
$PARAMS.preset('M12', { LOCALE: 'EU', SIZE: 'M12' });
$PARAMS.preset('M16', { LOCALE: 'EU', SIZE: 'M16' });
$PARAMS.preset('1/4', { LOCALE: 'US', SIZE: '1/4' });
$PARAMS.preset('5/16', { LOCALE: 'US', SIZE: '5/16' });
$PARAMS.preset('3/8', { LOCALE: 'US', SIZE: '3/8' });
$PARAMS.preset('1/2', { LOCALE: 'US', SIZE: '1/2' });
$PARAMS.preset('5/8', { LOCALE: 'US', SIZE: '5/8' });

//// SIZES IN MM ////

[d, flats, height, pitch] = sizes[$SIZE].map(v => v * unit);
corner = flats / Math.sqrt(3);  // middle of the hexagon to a corner
core = d - 1.08 * pitch;        // inside of the thread

//// BODY ////

layer('body').color('#b8bcc2');

hexagon = polyline([0, 60, 120, 180, 240, 300, 0]
    .map(a => [corner * Math.cos(a * Math.PI/180), corner * Math.sin(a * Math.PI/180), 0])).hide();

if ($DETAIL === 'low')
{
    hexagon.copy().show().name('bottom');
    hexagon.copy().show().moveZ(height).name('top');
    circle(d/2).name('hole');
}

if ($DETAIL !== 'low')
{
    nut = hexagon.extrude(height, [0, 0, 1]);
    bore = polyline([0, 0, -1], [d/2, 0, -1], [d/2, 0, height + 1], [0, 0, height + 1], [0, 0, -1])
        .revolve(360, [0, 0, 0], [0, 0, 1], $DETAIL === 'high' ? 24 : 16).tmp();
    nut.subtract(bore);
}

if ($DETAIL === 'high')
{
    // the corners turned off at both sides by a cone of 30 degrees
    round = 0.47 * flats;
    drop = (corner * 1.02 - round) * Math.tan(Math.PI/6);
    nut.intersect(polyline([0, 0, 0], [round, 0, 0], [corner * 1.02, 0, drop], [corner * 1.02, 0, height - drop], [round, 0, height], [0, 0, height], [0, 0, 0])
        .revolve(360, [0, 0, 0], [0, 0, 1], 24).tmp());

    // the thread: a tooth that points inward, swept along a helix
    turns = Math.floor(height / pitch) - 1;
    z = pitch * 0.5;
    path = helix(d/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([d*0.53, 0, z - pitch*0.45], [core/2, 0, z], [d*0.53, 0, z + pitch*0.45], [d*0.53, 0, z - pitch*0.45]).tmp();
    nut.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());
}

//// ANCHORS ////

// The seat lies against the washer or the wood: nut.place(washer.anchor('bearing'))
$anchor('seat', [0, 0, 0], { axis: '-z', default: true });
$anchor('bearing', [0, 0, height], { axis: 'z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // the detail 'low' has no solid to draw: the sheet then shows the medium one
    solid = $DETAIL === 'low'
        ? hexagon.extrude(height, [0, 0, 1]).tmp().subtract(cylinder(d/2, 4 * height).tmp())
        : nut;
    views = make.foldoutView(collection(solid), { views: ['front', 'right'], gap: height, featureAngle: 25, projectionLines: false });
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
        title: 'Hex nut',
        description: `${$SIZE}, hexagon. Goes on a bolt or threaded rod of the same size.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

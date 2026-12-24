// threaded_rod
// Rod with metric (EU) or unified coarse thread (US) over its whole length, sold long and cut to size.
// It stands on z = 0.

//// SIZES ////
// size: [diameter, thread pitch]

EU = { // mm, DIN 976-1
    M6:  [6,  1],
    M8:  [8,  1.25],
    M10: [10, 1.5],
    M12: [12, 1.75],
    M16: [16, 2],
    M20: [20, 2.5],
};
US = { // inch, unified coarse (UNC)
    '1/4':  [1/4,  1/20],
    '5/16': [5/16, 1/18],
    '3/8':  [3/8,  1/16],
    '1/2':  [1/2,  1/13],
    '5/8':  [5/8,  1/11],
    '3/4':  [3/4,  1/10],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: 'Diameter', order: 1, default: us ? '1/2' : 'M12', options: Object.keys(sizes) });
$PARAMS.define('LENGTH', 'number', { label: us ? 'Length (inch)' : 'Length (mm)', order: 2, default: us ? 12 : 300, min: us ? 4 : 100, max: us ? 72 : 2000, step: us ? 0.5 : 10 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('M8 x 1000', { LOCALE: 'EU', SIZE: 'M8', LENGTH: 1000 });
$PARAMS.preset('M10 x 1000', { LOCALE: 'EU', SIZE: 'M10', LENGTH: 1000 });
$PARAMS.preset('M12 x 1000', { LOCALE: 'EU', SIZE: 'M12', LENGTH: 1000 });
$PARAMS.preset('M16 x 1000', { LOCALE: 'EU', SIZE: 'M16', LENGTH: 1000 });
$PARAMS.preset('M12 x 200', { LOCALE: 'EU', SIZE: 'M12', LENGTH: 200 });
$PARAMS.preset('1/4 x 36', { LOCALE: 'US', SIZE: '1/4', LENGTH: 36 });
$PARAMS.preset('3/8 x 36', { LOCALE: 'US', SIZE: '3/8', LENGTH: 36 });
$PARAMS.preset('1/2 x 36', { LOCALE: 'US', SIZE: '1/2', LENGTH: 36 });
$PARAMS.preset('5/8 x 36', { LOCALE: 'US', SIZE: '5/8', LENGTH: 36 });
$PARAMS.preset('1/2 x 12', { LOCALE: 'US', SIZE: '1/2', LENGTH: 12 });

//// SIZES IN MM ////

[d, pitch] = sizes[$SIZE].map(v => v * unit);
length = $LENGTH * unit;
core = d - 1.23 * pitch; // root of the thread

//// BODY ////

layer('body').color('#b8bcc2');

if ($DETAIL === 'low')
{
    circle(d/2).name('bottom');
    circle(d/2).moveZ(length).name('top');
    line([0, 0, 0], [0, 0, length]).name('axis');
}

if ($DETAIL === 'medium')
{
    rod = polyline([0, 0, 0], [d/2, 0, 0], [d/2, 0, length], [0, 0, length], [0, 0, 0])
        .revolve(360, [0, 0, 0], [0, 0, 1], 16);
}

if ($DETAIL === 'high')
{
    // The thread is modelled at both ends, over 3 times the diameter, and the middle is smooth:
    // a full thread on a rod of 1 m is a file of 14 MB.
    turns = Math.floor(Math.min(3 * d, 0.45 * length) / pitch) - 1; // the two threads never touch
    part = (turns + 1) * pitch;

    rod = polyline([0, 0, 0], [core/2, 0, 0], [core/2, 0, part], [d/2, 0, part], [d/2, 0, length - part],
        [core/2, 0, length - part], [core/2, 0, length], [0, 0, length], [0, 0, 0])
        .revolve(360, [0, 0, 0], [0, 0, 1], 24);

    // the thread: a tooth swept along a helix
    z = pitch * 0.5;
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.47, 0, z - pitch*0.45], [d/2, 0, z], [core*0.47, 0, z + pitch*0.45], [core*0.47, 0, z - pitch*0.45]).tmp();
    thread = tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp();
    rod.union(thread.copy().moveZ(length - part).tmp());
    rod.union(thread);
}

//// HOLE ////

// What to subtract from the wood: 1 mm (EU) or 1/16 inch (US) wider than the rod.
// A helper: hidden, no part of the model, and it comes along with it: post.subtract(rod.hole)
wide = d + (us ? 25.4/16 : 1);
layer('hole').helper();
drill = polyline([0, 0, 0], [wide/2, 0, 0], [wide/2, 0, length], [0, 0, length], [0, 0, 0]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// The rod goes into what it is put on: rod.place(beam.select('F||top'), 'entry')
$anchor('entry', [0, 0, 0], { axis: 'z', default: true });
$anchor('tip', [0, 0, length], { axis: 'z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // the detail 'low' has no solid to draw: the sheet then shows the medium one
    solid = $DETAIL === 'low'
        ? polyline([0, 0, 0], [d/2, 0, 0], [d/2, 0, length], [0, 0, length], [0, 0, 0]).revolve(360, [0, 0, 0], [0, 0, 1], 16).tmp()
        : rod;
    views = make.foldoutView(collection(solid), { views: ['front', 'right'], gap: 3 * d, featureAngle: 25, projectionLines: false });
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
        title: 'Threaded rod',
        description: `${$SIZE} x ${$LENGTH} ${us ? 'in' : 'mm'}, threaded all over. For anchors and through connections; cut to length.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

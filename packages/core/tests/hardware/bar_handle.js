// bar_handle
// Handle for drawers and cabinet doors: a straight bar on two posts, or a bow with its ends bent to the front.
// It stands on z = 0, along x. The screws come from behind.

//// SIZES ////
// distance between the screws: [length of the straight bar, diameter of the bar, height, diameter of the posts, screw]
// The length is chosen for most: 60 mm more than the distance between the screws, as the one of 128

EU = { // mm
    96:  [156, 12, 35, 10, 4],
    128: [188, 12, 35, 10, 4],
    160: [220, 12, 35, 10, 4],
    224: [284, 12, 35, 10, 4],
    320: [380, 12, 35, 10, 4],
};
US = { // inch
    '3':      [5.375,  0.5, 1.375, 0.4, 0.164],
    '3-3/4':  [6.125,  0.5, 1.375, 0.4, 0.164],
    '5-1/16': [7.4375, 0.5, 1.375, 0.4, 0.164],
    '6-5/16': [8.6875, 0.5, 1.375, 0.4, 0.164],
};
INCH = { '3': 3, '3-3/4': 3.75, '5-1/16': 5.0625, '6-5/16': 6.3125 };

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('TYPE', 'options', { label: 'Type', order: 1, default: 'bar', options: ['bar', 'bow'] });
$PARAMS.define('SIZE', 'options', { label: us ? 'Between the screws (inch)' : 'Between the screws (mm)', order: 2, default: us ? '3-3/4' : 128, options: us ? ['3', '3-3/4', '5-1/16', '6-5/16'] : [96, 128, 160, 224, 320] });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Bar 96', { LOCALE: 'EU', TYPE: 'bar', SIZE: 96 });
$PARAMS.preset('Bar 128', { LOCALE: 'EU', TYPE: 'bar', SIZE: 128 });
$PARAMS.preset('Bar 160', { LOCALE: 'EU', TYPE: 'bar', SIZE: 160 });
$PARAMS.preset('Bar 320', { LOCALE: 'EU', TYPE: 'bar', SIZE: 320 });
$PARAMS.preset('Bow 128', { LOCALE: 'EU', TYPE: 'bow', SIZE: 128 });
$PARAMS.preset('Bar 3 in', { LOCALE: 'US', TYPE: 'bar', SIZE: '3' });
$PARAMS.preset('Bar 3-3/4 in', { LOCALE: 'US', TYPE: 'bar', SIZE: '3-3/4' });
$PARAMS.preset('Bar 5-1/16 in', { LOCALE: 'US', TYPE: 'bar', SIZE: '5-1/16' });
$PARAMS.preset('Bow 3-3/4 in', { LOCALE: 'US', TYPE: 'bow', SIZE: '3-3/4' });

//// SIZES IN MM ////

[full, bar, height, post, screw] = sizes[$SIZE].map(v => v * unit);
apart = us ? INCH[$SIZE] * unit : $SIZE;
bow = $TYPE === 'bow';
length = bow ? apart + post : full;
middle = height - (bow ? post : bar) / 2;      // the middle of the bar above the front
high = $DETAIL === 'high';
faces = high ? 24 : 16;

//// BODY ////

layer('body').color('#b8bcc2');

if (bow)
{
    // The line of the left half: up, a quarter of a circle, and along the front. The right half is its mirror image
    radius = 1.2 * post;
    half = [[-apart/2, 0]].concat([0, 30, 60, 90].map(a => [-apart/2 + radius - radius * Math.cos(a * Math.PI/180), middle - radius + radius * Math.sin(a * Math.PI/180)]));
    path = polyline(half.concat([...half].reverse().map(([x, z]) => [-x, z])).map(([x, z]) => [x, 0, z])).tmp();
    section = circle(post/2).moveX(-apart/2).hide();
    handle = section.sweep(path).show().name('handle');
}
else
{
    handle = cylinder(bar/2, length).rotateY(90, [0, 0, 0]).move(-length/2, 0, middle);
    [-1, 1].forEach(sign => handle.union(cylinder(post/2, middle).move(sign * apart/2, 0, 0).tmp()));
}

if (high)
{
    // the holes with thread for the screws, 10 mm deep
    [-1, 1].forEach(sign => handle.subtract(cylinder(screw/2, 20).move(sign * apart/2, 0, -10).tmp()));
}

parts = collection(handle);

if ($DETAIL === 'low')
{
    parts.hide();
    wide = bow ? post : bar;
    rectBetween([-length/2, -wide/2, height], [length/2, wide/2, height]).name('top');
    line([-apart/2, 0, 0], [-apart/2, 0, height]).name('post1');
    line([apart/2, 0, 0], [apart/2, 0, height]).name('post2');
}

//// HOLE ////

// The holes for the screws, through a front of at most 25 mm. Helpers: hidden, no part of the model, and they come along with it: front.subtract(handle.hole)
layer('hole').helper();
[-1, 1].forEach((sign, i) => cylinder(screw/2 + 0.3, 25).move(sign * apart/2, 0, -25).name('hole' + (i + 1)));

//// ANCHORS ////

// Where place() puts it, along x: handle.place({ at: [x, y, z], axis: 'y', turn: 'x' })
$anchor('seat', [0, 0, 0], { axis: '-z', turn: 'x', default: true });
[-1, 1].forEach((sign, i) => $anchor('hole' + (i + 1), [sign * apart/2, 0, 0], { axis: '-z' }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: 40, featureAngle: 25, projectionLines: false });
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
        title: bow ? 'Bow handle' : 'Bar handle',
        description: `${$SIZE} ${us ? 'in' : 'mm'} between the screws (${us ? '#8-32' : 'M4'}). For drawers and cabinet doors.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

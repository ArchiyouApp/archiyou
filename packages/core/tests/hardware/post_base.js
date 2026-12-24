// post_base
// Steel foot that holds a timber post off the ground: a base plate, a tube and a fork for the post.
// The base plate stands on z = 0, the middle of the post is at x = 0, y = 0.

//// SIZES ////
// size: [inside of the fork, depth of the fork, height of the fork, thickness, base plate, anchor and bolt holes]
// Forks and plates are common sizes; the thickness, the tube and where the holes sit are chosen, not those of a product

EU = { // mm, by the width of the post
    '90':  [91,  60, 150, 5, 150, 11],
    '100': [101, 60, 150, 5, 150, 11],
    '120': [121, 60, 150, 5, 180, 11],
    '140': [141, 60, 150, 5, 200, 11],
    '160': [161, 60, 150, 5, 240, 11],
};
US = { // inch, by the nominal size of the post
    '4x4': [3.5625, 3, 5.5,    0.1875, 6,  0.5625],
    '4x6': [3.5625, 5, 7,      0.1875, 6,  0.5625],
    '6x6': [5.5,    5, 6.0625, 0.1875, 8,  0.5625],
    '8x8': [7.5,    7, 7,      0.1875, 10, 0.5625],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Post (inch, nominal)' : 'Post (mm)', order: 1, default: us ? '4x4' : 100, options: us ? Object.keys(US) : [90, 100, 120, 140, 160] });
$PARAMS.define('STANDOFF', 'options', { label: us ? 'Post above ground (inch)' : 'Post above ground (mm)', order: 2, default: us ? 1 : 100, options: us ? [1, 2, 3, 4, 6] : [50, 100, 150, 200] });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('90 mm post, 100 high', { LOCALE: 'EU', SIZE: 90, STANDOFF: 100 });
$PARAMS.preset('100 mm post, 100 high', { LOCALE: 'EU', SIZE: 100, STANDOFF: 100 });
$PARAMS.preset('120 mm post, 100 high', { LOCALE: 'EU', SIZE: 120, STANDOFF: 100 });
$PARAMS.preset('120 mm post, 150 high', { LOCALE: 'EU', SIZE: 120, STANDOFF: 150 });
$PARAMS.preset('140 mm post, 150 high', { LOCALE: 'EU', SIZE: 140, STANDOFF: 150 });
$PARAMS.preset('4x4 post, 1 inch high', { LOCALE: 'US', SIZE: '4x4', STANDOFF: 1 });
$PARAMS.preset('4x6 post, 1 inch high', { LOCALE: 'US', SIZE: '4x6', STANDOFF: 1 });
$PARAMS.preset('6x6 post, 1 inch high', { LOCALE: 'US', SIZE: '6x6', STANDOFF: 1 });
$PARAMS.preset('6x6 post, 3 inch high', { LOCALE: 'US', SIZE: '6x6', STANDOFF: 3 });
$PARAMS.preset('8x8 post, 1 inch high', { LOCALE: 'US', SIZE: '8x8', STANDOFF: 1 });

//// SIZES IN MM ////

[width, depth, height, thick, base, hole] = sizes[$SIZE].map(v => v * unit);
seat = $STANDOFF * unit; // the post stands on this height
half = width/2;
tube = 0.2 * width;      // radius of the tube

// where the holes sit: near the corners of the base plate, and the height of those through the fork
edge = base/2 - 1.5 * hole;
spots = [[-edge, -edge], [edge, -edge], [edge, edge], [-edge, edge]];
bolts = [seat + 0.3 * height, seat + 0.75 * height];

//// BODY ////

layer('body').color('#b8bcc2');

// the fork seen from the front: a U with the post in it
fork = polyline([-half - thick, 0, seat - thick], [half + thick, 0, seat - thick], [half + thick, 0, seat + height], [half, 0, seat + height], [half, 0, seat],
    [-half, 0, seat], [-half, 0, seat + height], [-half - thick, 0, seat + height], [-half - thick, 0, seat - thick])
    .moveY(-depth/2).hide();
foot = rect(base, base).hide();

// the tube runs a little into both plates, to merge well
pole = polyline([0, 0, thick/2], [tube, 0, thick/2], [tube, 0, seat - thick/2], [0, 0, seat - thick/2], [0, 0, thick/2]).hide();

if ($DETAIL === 'low')
{
    foot.copy().show().name('base');
    line([0, 0, 0], [0, 0, seat]).name('tube');
    fork.copy().show().name('front');
    fork.copy().show().moveY(depth).name('back');
}

if ($DETAIL !== 'low')
{
    shoe = foot.extrude(thick, [0, 0, 1]);
    shoe.union(pole.revolve(360, [0, 0, 0], [0, 0, 1], $DETAIL === 'high' ? 32 : 16).tmp());
    shoe.union(fork.extrude(depth, [0, 1, 0]).tmp());
}

if ($DETAIL === 'high')
{
    // anchor holes in the base plate
    pinZ = polyline([0, 0, -thick], [hole/2, 0, -thick], [hole/2, 0, 1.4 * thick], [0, 0, 1.4 * thick], [0, 0, -thick]).revolve(360, [0, 0, 0], [0, 0, 1], 16).tmp();
    holes = spots.map(([x, y]) => pinZ.copy().move(x, y, 0));

    // bolt holes through both sides of the fork
    pinX = polyline([-width, 0, 0], [-width, hole/2, 0], [width, hole/2, 0], [width, 0, 0], [-width, 0, 0]).revolve(360, [0, 0, 0], [1, 0, 0], 16).tmp();
    bolts.forEach(z => holes.push(pinX.copy().move(0, 0, z)));

    // all holes are cut in one go
    shoe.subtract(collection(holes).tmp());
}

//// ANCHORS ////

// The seat stands on the ground, the end of the post on 'post': base.place(slab.select('F||top'))
$anchor('seat', [0, 0, 0], { axis: '-z', turn: 'x', default: true });
$anchor('post', [0, 0, seat], { axis: 'z', turn: 'x' });

// the holes: four in the base plate, two through the fork
spots.forEach(([x, y], i) => $anchor(`hole${i + 1}`, [x, y, thick], { axis: 'z' }));
bolts.forEach((z, i) => $anchor(`bolt${i + 1}`, [half + thick, 0, z], { axis: 'x' }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // the detail 'low' has no solid to draw: the sheet then shows the medium one
    solid = $DETAIL === 'low'
        ? foot.extrude(thick, [0, 0, 1]).tmp().union(pole.revolve(360, [0, 0, 0], [0, 0, 1], 16).tmp()).union(fork.extrude(depth, [0, 1, 0]).tmp())
        : shoe;
    views = make.foldoutView(collection(solid), { views: ['front', 'right'], gap: base * 0.3, featureAngle: 25, projectionLines: false });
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
        title: 'Post base',
        description: `For a ${$SIZE} ${us ? 'in' : 'mm'} post, ${$STANDOFF} ${us ? 'in' : 'mm'} above the ground. Keeps the end of the post dry.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

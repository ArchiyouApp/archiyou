// washer
// Flat washer: spreads the load of a bolt head or nut. The large ones are for wood.
// It lies on z = 0, the bolt runs along the z axis.

//// SIZES ////
// size: [hole, outside diameter, thickness]

EU = { // mm, DIN 125
    M6:  [6.4, 12, 1.6],
    M8:  [8.4, 16, 1.6],
    M10: [10.5, 20, 2],
    M12: [13, 24, 2.5],
    M16: [17, 30, 3],
    M20: [21, 37, 3],
};
LARGE = { // mm, DIN 9021
    M6:  [6.4, 18, 1.6],
    M8:  [8.4, 24, 2],
    M10: [10.5, 30, 2.5],
    M12: [13, 37, 3],
    M16: [17, 50, 3],
    M20: [22, 60, 4],
};
US = { // inch, ASME B18.21.1 type A wide (USS)
    '1/4':  [5/16,  3/4,   1/16],
    '5/16': [3/8,   7/8,   5/64],
    '3/8':  [7/16,  1,     5/64],
    '1/2':  [9/16,  1.375, 7/64],
    '5/8':  [11/16, 1.75,  9/64],
    '3/4':  [13/16, 2,     5/32],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';

// the US washer is a wide one by itself
$PARAMS.define('TYPE', 'options', { label: 'Type', order: 2, default: 'standard', options: us ? ['standard'] : ['standard', 'large'] });

sizes = us ? US : $TYPE === 'large' ? LARGE : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: 'For bolt', order: 1, default: us ? '1/2' : 'M12', options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('M8', { LOCALE: 'EU', SIZE: 'M8', TYPE: 'standard' });
$PARAMS.preset('M10', { LOCALE: 'EU', SIZE: 'M10', TYPE: 'standard' });
$PARAMS.preset('M12', { LOCALE: 'EU', SIZE: 'M12', TYPE: 'standard' });
$PARAMS.preset('M10 large', { LOCALE: 'EU', SIZE: 'M10', TYPE: 'large' });
$PARAMS.preset('M12 large', { LOCALE: 'EU', SIZE: 'M12', TYPE: 'large' });
$PARAMS.preset('M16 large', { LOCALE: 'EU', SIZE: 'M16', TYPE: 'large' });
$PARAMS.preset('1/4', { LOCALE: 'US', SIZE: '1/4', TYPE: 'standard' });
$PARAMS.preset('3/8', { LOCALE: 'US', SIZE: '3/8', TYPE: 'standard' });
$PARAMS.preset('1/2', { LOCALE: 'US', SIZE: '1/2', TYPE: 'standard' });
$PARAMS.preset('5/8', { LOCALE: 'US', SIZE: '5/8', TYPE: 'standard' });

//// SIZES IN MM ////

[inside, outside, height] = sizes[$SIZE].map(v => v * unit);

//// BODY ////

layer('body').color('#b8bcc2');

// the section of the ring, to turn around the z axis
section = polyline([inside/2, 0, 0], [outside/2, 0, 0], [outside/2, 0, height], [inside/2, 0, height], [inside/2, 0, 0]).hide();

if ($DETAIL === 'low')
{
    circle(outside/2).name('bottom');
    circle(outside/2).moveZ(height).name('top');
    circle(inside/2).name('hole');
}

if ($DETAIL === 'medium')
{
    washer = section.revolve(360, [0, 0, 0], [0, 0, 1], 24);
}

if ($DETAIL === 'high')
{
    // punched from sheet: the top edge is a little rounded
    soft = height * 0.2;
    washer = polyline([inside/2, 0, 0], [outside/2, 0, 0], [outside/2, 0, height - soft], [outside/2 - soft*0.3, 0, height - soft*0.3],
        [outside/2 - soft, 0, height], [inside/2, 0, height], [inside/2, 0, 0])
        .revolve(360, [0, 0, 0], [0, 0, 1], 48);
}

//// ANCHORS ////

// The seat lies on the wood, the head of the bolt or the nut goes on the bearing: bolt.place(washer.anchor('bearing'))
$anchor('seat', [0, 0, 0], { axis: '-z', default: true });
$anchor('bearing', [0, 0, height], { axis: 'z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // the detail 'low' has no solid to draw: the sheet then shows the medium one
    solid = $DETAIL === 'low' ? section.revolve(360, [0, 0, 0], [0, 0, 1], 24).tmp() : washer;
    views = make.foldoutView(collection(solid), { views: ['front', 'right'], gap: outside/4, featureAngle: 25, projectionLines: false });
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
        title: 'Washer',
        description: `${$SIZE} ${$TYPE}. Under a bolt head or nut, to spread the load on the wood.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

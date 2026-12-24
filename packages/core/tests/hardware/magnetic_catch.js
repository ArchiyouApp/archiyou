// magnetic_catch
// Keeps a cabinet door shut: a magnet that is screwed on, with a steel plate for the door, or a push latch in a drilled hole.
// Magnet: it lies on z = 0 along x, the door is at -y. Push latch: the edge of the cabinet side is at z = 0, the latch goes down into it.

//// SIZES ////

// magnet: [length, width, height, between the holes, length of the plate, its width, its thickness, between its holes]
// push: [bore, depth of the bore, how far the pin comes out]. Lengths of the body and diameter of the pin are chosen
EU = { // mm
    'magnet 46': ['magnet', 46, 15, 13.5, 37, 45, 12.5, 1.5, 35],
    'magnet 63': ['magnet', 63, 19, 14,   53, 49, 15,   2,   40],
    'push 50':   ['push', 10, 50, 18],
    'push 76':   ['push', 10, 76, 38],
};
US = { // in mm too: the same parts
    'magnet 1-13/16 in': ['magnet', 46, 15, 13.5, 38, 45, 12, 1.25, 35],
    'magnet 2-1/2 in':   ['magnet', 63, 19, 14,   53, 49, 15, 2,    40],
    'push 2 in':         ['push', 10, 50, 18],
    'push 3 in':         ['push', 10, 76, 38],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: 'Type', order: 1, default: Object.keys(sizes)[0], options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Magnet 46', { LOCALE: 'EU', SIZE: 'magnet 46' });
$PARAMS.preset('Magnet 63', { LOCALE: 'EU', SIZE: 'magnet 63' });
$PARAMS.preset('Push latch 50', { LOCALE: 'EU', SIZE: 'push 50' });
$PARAMS.preset('Push latch 76', { LOCALE: 'EU', SIZE: 'push 76' });
$PARAMS.preset('Magnet 1-13/16 in', { LOCALE: 'US', SIZE: 'magnet 1-13/16 in' });
$PARAMS.preset('Magnet 2-1/2 in', { LOCALE: 'US', SIZE: 'magnet 2-1/2 in' });
$PARAMS.preset('Push latch 2 in', { LOCALE: 'US', SIZE: 'push 2 in' });
$PARAMS.preset('Push latch 3 in', { LOCALE: 'US', SIZE: 'push 3 in' });

//// BODY ////

high = $DETAIL === 'high';
magnet = sizes[$SIZE][0] === 'magnet';

if (magnet)
{
    [length, width, height, apart, plateLong, plateWide, plateThick, plateApart] = sizes[$SIZE].slice(1);
    house = 0.65 * length;       // the block between the two ears
    ear = 4.5;                   // thickness of the ears
    mid = Math.max(height, plateWide) - plateWide/2;  // height of the middle of the magnet and the plate
    front = -width/2 - 1.5;      // the magnet stands 1.5 mm out of the block

    layer('body').color('#e4e2dc');

    body = boxBetween([-length/2, -width/2, 0], [length/2, width/2, ear]);
    body.union(boxBetween([-house/2, -width/2, 0], [house/2, width/2, height]).tmp());
    // the ears have slots at the detail 'high', to set the distance to the door
    [-1, 1].forEach(sign =>
    {
        body.subtract(cylinder(2, 10).move(sign * apart/2, 0, -2).tmp());
        if (high)
        {
            body.subtract(boxBetween([sign * apart/2 - 2, -2, -2], [sign * apart/2 + 2, 2, ear + 1]).tmp());
            [-2, 2].forEach(y => body.subtract(cylinder(2, 10).move(sign * apart/2, y, -2).tmp()));
        }
    });

    layer('magnet').color('#3d4045');

    // two steel strips with the magnet between them, that come out of the block. The magnet itself stays back at the detail 'high'
    core = boxBetween([-0.4 * house, front, mid - 3], [0.4 * house, -width/2, mid + 3]);
    if (high) { core.subtract(boxBetween([-house, front - 1, mid - 1.5], [house, front + 0.7, mid + 1.5]).tmp()); }

    layer('plate').color('#b8bcc2');

    // the steel plate for the back of the door, drawn against the magnet
    plate = boxBetween([-plateLong/2, front - plateThick, mid - plateWide/2], [plateLong/2, front, mid + plateWide/2]);
    [-1, 1].forEach(sign => plate.subtract(cylinder(1.6, 10).rotateX(90, [0, 0, 0]).move(sign * plateApart/2, front + 2, mid).tmp()));

    parts = collection(body, core, plate);
    back = [-length/2, length/2, front - plateThick, width/2, Math.min(0, mid - plateWide/2), height];
}
else
{
    [bore, deep, out] = sizes[$SIZE].slice(1);

    layer('body').activate().color('#e4e2dc');

    // Half the outline of the tube, to turn around the z axis: with a rim on the wood, and hollow
    body = polyline([[3.6, 0.6], [6, 0.6], [6, 0], [bore/2, 0], [bore/2, 3 - deep], [bore/2 - 1, 2 - deep], [0, 2 - deep], [0, 4 - deep], [3.6, 4 - deep], [3.6, 0.6]].map(([r, z]) => [r, 0, z]))
        .revolve(360, [0, 0, 0], [0, 0, 1], high ? 24 : 16);

    layer('pin').color('#3d4045');

    // the pin, pushed out, with a magnet as its tip
    pin = polyline([[0, out], [3, out], [3.5, out - 0.5], [3.5, 6 - deep], [0, 6 - deep], [0, out]].map(([r, z]) => [r, 0, z])).revolve(360, [0, 0, 0], [0, 0, 1], high ? 24 : 16);

    parts = collection(body, pin);
}

if ($DETAIL === 'low')
{
    parts.hide();
    layer('body').activate();
    if (magnet)
    {
        rectBetween([back[0], -width/2, 0], [back[1], back[3], 0]).name('bottomLine');
        polyline([-plateLong/2, back[2], back[4]], [plateLong/2, back[2], back[4]], [plateLong/2, back[2], back[5]], [-plateLong/2, back[2], back[5]], [-plateLong/2, back[2], back[4]]).name('plateLine');
    }
    else
    {
        circle(6).name('rim');
        line([0, 0, out], [0, 0, 2 - deep]).name('axis');
    }
}

//// HOLE ////

if (!magnet)
{
    // The hole to drill. A helper: hidden, no part of the model, and it comes along with it: side.subtract(latch.hole)
    layer('hole').helper();
    cylinder(bore/2, deep).moveZ(-deep).name('hole1');
}

//// ANCHORS ////

// Where place() puts it. The magnet: on the side or the top of the cabinet, with x along its front. The push latch: in the front edge of the side
if (magnet)
{
    $anchor('seat', [0, 0, 0], { axis: '-z', turn: 'x', default: true });
    $anchor('door', [0, front - plateThick, mid], { axis: '-y', turn: 'x' });
    [-1, 1].forEach((sign, i) => $anchor('hole' + (i + 1), [sign * apart/2, 0, ear], { axis: 'z' }));
}
else
{
    $anchor('entry', [0, 0, 0], { axis: '-z', default: true });
    $anchor('door', [0, 0, out], { axis: 'z' });
}

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: 30, featureAngle: 25, projectionLines: false });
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
        title: magnet ? 'Magnetic catch' : 'Push latch',
        description: magnet ? `${length} x ${width} x ${height} mm, with a steel plate for the door. Keeps a cabinet door shut.` : `For a hole of ${bore} x ${deep} mm, pushes the door ${out} mm open. For doors without a handle.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

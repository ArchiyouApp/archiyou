// caster
// Swivel wheel under furniture: two wheels under a hood, or one wheel in a fork, on a plate with four screws.
// The floor is at z = 0, the plate is on top. The wheel stands to the side of -x.

//// SIZES ////
// size: [shape, wheel diameter, width over the wheels, height, plate length, plate width, plate thickness, between the holes along, across, hole diameter, from the stem to the axle]
// From the stem to the axle is chosen for the twin wheels: 0.3 times the wheel

EU = { // mm
    'twin 40':   ['twin',   40, 41, 56, 42, 42, 2, 32, 32, 5,   12],
    'twin 50':   ['twin',   50, 45, 64, 42, 42, 2, 32, 32, 5,   16],
    'single 50': ['single', 50, 19, 71, 60, 60, 2, 48, 48, 6.2, 23],
};
US = { // inch. The plate of the single wheel, and its width, are those of the metric one
    'twin 1-5/8': ['twin',   1.625, 1.625, 2.25, 1.6875, 1.6875, 0.0625, 1.25, 1.25, 0.184, 0.47],
    'twin 2':     ['twin',   2,     1.75,  2.5,  1.6875, 1.6875, 0.0625, 1.25, 1.25, 0.184, 0.63],
    'single 2':   ['single', 2,     0.75,  2.75, 2.36,   2.36,   0.08,   1.88, 1.49, 0.25,  0.98],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Type and wheel (inch)' : 'Type and wheel (mm)', order: 1, default: us ? 'twin 2' : 'twin 50', options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Twin 40', { LOCALE: 'EU', SIZE: 'twin 40' });
$PARAMS.preset('Twin 50', { LOCALE: 'EU', SIZE: 'twin 50' });
$PARAMS.preset('Single 50', { LOCALE: 'EU', SIZE: 'single 50' });
$PARAMS.preset('Twin 1-5/8 in', { LOCALE: 'US', SIZE: 'twin 1-5/8' });
$PARAMS.preset('Twin 2 in', { LOCALE: 'US', SIZE: 'twin 2' });
$PARAMS.preset('Single 2 in', { LOCALE: 'US', SIZE: 'single 2' });

//// SIZES IN MM ////

twin = sizes[$SIZE][0] === 'twin';
[wheel, wide, height, plateX, plateY, thick, apartX, apartY, bore, offset] = sizes[$SIZE].slice(1).map(v => v * unit);
radius = wheel / 2;
under = height - thick;                                                       // the underside of the plate
spots = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => [x * apartX/2, y * apartY/2]);
high = $DETAIL === 'high';
faces = high ? 48 : 24;

//// BODY ////

layer('plate').color('#b8bcc2');

plate = boxBetween([-plateX/2, -plateY/2, under], [plateX/2, plateY/2, height]);
plate.subtract(collection(spots.map(([x, y]) => cylinder(bore/2, 10).move(x, y, height - 6).tmp())));

layer('wheels').color('#3d4045');

// One wheel, or two with the hood between them: [from y, to y]
places = twin ? [[-wide/2, -0.15 * wide], [0.15 * wide, wide/2]] : [[-wide/2, wide/2]];
edge = high ? 2 : 0.5;      // the bevel on the edges of a wheel
wheels = places.map(([from, to], i) => polyline([0, from, 0], [radius - edge, from, 0], [radius, from + edge, 0], [radius, to - edge, 0], [radius - edge, to, 0], [0, to, 0], [0, from, 0])
    .hide().revolve(360, [0, 0, 0], [0, 1, 0], faces).show().move(-offset, 0, radius).name('wheel' + (i + 1)));

layer('holder').color(twin ? '#5c6168' : '#b8bcc2');

if (twin)
{
    // The hood: a cover over the upper half of the wheels, with a wall between them, and a stem up to the plate
    holder = cylinder(radius + 3, wide).rotateX(90, [0, 0, 0]).moveY(wide/2);
    holder.subtract(cylinder(radius + 1, wide).rotateX(90, [0, 0, 0]).moveY(wide + 0.14 * wide).tmp());
    holder.subtract(cylinder(radius + 1, wide).rotateX(90, [0, 0, 0]).moveY(-0.14 * wide).tmp());
    holder.subtract(boxBetween([-wheel, -wheel, -wheel], [wheel, wheel, -0.2 * radius]).tmp());
    holder.move(-offset, 0, radius);
    holder.union(cylinder(5, under - radius).moveZ(radius).tmp());
}
else
{
    // The fork: two plates from the ball race to the axle, and the race itself under the plate
    top = under - 8;
    holder = polyline([14, -wide/2 - 5, top + 1], [-18, -wide/2 - 5, top + 1], [-offset - 8, -wide/2 - 5, radius], [-offset - 5, -wide/2 - 5, radius - 7], [-offset + 5, -wide/2 - 5, radius - 7], [-offset + 10, -wide/2 - 5, radius + 2], [14, -wide/2 - 5, top + 1])
        .hide().extrude(wide + 10, [0, 1, 0]).show();
    holder.subtract(boxBetween([-wheel, -wide/2 - 3, 0], [wheel, wide/2 + 3, wheel + 2]).tmp());
    holder.union(cylinder(20, 8).moveZ(top).tmp());
    // the axle
    holder.union(cylinder(4, wide + 14).rotateX(90, [0, 0, 0]).move(-offset, wide/2 + 7, radius).tmp());
    wheels[0].subtract(cylinder(4.2, wide + 14).rotateX(90, [0, 0, 0]).move(-offset, wide/2 + 7, radius).tmp());
}

parts = collection(plate, ...wheels, holder);
[left, right] = twin ? [-offset - radius - 3, Math.max(plateX/2, radius + 3 - offset)] : [-offset - radius, plateX/2];
half = twin ? wide/2 : wide/2 + 7;

if ($DETAIL === 'low')
{
    parts.hide();
    layer('plate').activate();
    rectBetween([-plateX/2, -plateY/2, height], [plateX/2, plateY/2, height]).name('plateLine');
    layer('wheels').activate();
    circle(radius).rotateX(90, [0, 0, 0]).move(-offset, 0, radius).name('wheel');
    layer('holder').activate();
    line([0, 0, radius], [0, 0, height]).name('stem');
    rectBetween([left, -half, radius], [Math.min(right, radius + 3 - offset), half, radius]).name('room');
}

//// ANCHORS ////

// Where place() puts it: under the furniture, caster.place(cabinet.select('F||bottom'))
$anchor('seat', [0, 0, height], { axis: 'z', turn: 'x', default: true });
$anchor('floor', [-offset, 0, 0], { axis: '-z', turn: 'x' });

// the holes, for the screws up into the furniture
spots.forEach(([x, y], i) => $anchor('hole' + (i + 1), [x, y, under], { axis: '-z' }));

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
        title: 'Caster',
        description: `${twin ? 'Twin wheel' : 'Single wheel'} of ${$SIZE.split(' ')[1]} ${us ? 'in' : 'mm'}, swivels, plate with four screws. ${us ? sizes[$SIZE][3] + ' in' : height + ' mm'} high.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

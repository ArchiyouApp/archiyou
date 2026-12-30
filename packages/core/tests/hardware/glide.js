// glide
// Small foot under a chair leg or cabinet, that protects the floor: a felt pad that sticks, or a dome on a nail.
// The floor is at z = 0, the leg stands on top of it.

//// SIZES ////
// size: [diameter, thickness, nail diameter, nail length]. Without a nail it is a felt pad. All nail diameters are chosen

EU = { // mm
    'felt 20': [20, 3, 0,   0],
    'felt 28': [28, 3, 0,   0],
    'felt 40': [40, 5, 0,   0],
    'nail 20': [20, 5, 1.8, 20],
    'nail 25': [25, 6, 1.8, 20],
    'nail 28': [28, 4, 1.8, 22],
};
US = { // inch
    'felt 3/4':     [0.75,  0.219, 0, 0],
    'felt 1':       [1,     0.219, 0, 0],
    'felt 1-1/2':   [1.5,   0.219, 0, 0],
    'nail 7/8':     [0.875, 0.375, 0.07, 0.719],
    'nail 1-1/16':  [1.063, 0.375, 0.07, 0.719],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Type and diameter (inch)' : 'Type and diameter (mm)', order: 1, default: us ? 'nail 7/8' : 'nail 20', options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Felt 20', { LOCALE: 'EU', SIZE: 'felt 20' });
$PARAMS.preset('Felt 28', { LOCALE: 'EU', SIZE: 'felt 28' });
$PARAMS.preset('Nail 20', { LOCALE: 'EU', SIZE: 'nail 20' });
$PARAMS.preset('Nail 28', { LOCALE: 'EU', SIZE: 'nail 28' });
$PARAMS.preset('Felt 3/4 in', { LOCALE: 'US', SIZE: 'felt 3/4' });
$PARAMS.preset('Felt 1 in', { LOCALE: 'US', SIZE: 'felt 1' });
$PARAMS.preset('Nail 7/8 in', { LOCALE: 'US', SIZE: 'nail 7/8' });
$PARAMS.preset('Nail 1-1/16 in', { LOCALE: 'US', SIZE: 'nail 1-1/16' });

//// SIZES IN MM ////

[d, thick, nail, long] = sizes[$SIZE].map(v => v * unit);
felt = nail === 0;
high = $DETAIL === 'high';

//// BODY ////

layer('body').color(felt ? '#8a7f72' : '#b8bcc2');

if (felt)
{
    glide = cylinder(d/2, thick);
}
else
{
    // Half the outline of the dome, to turn around the z axis:
    // a quarter of an ellipse from the flat part on the floor to its edge, with the nail on top
    dome = arcAround([0.3 * d, 0, 0.8 * thick], [0.2 * d, 0.8 * thick], -90, 0, 'xz').tmp();
    glide = polyline([0, 0, 0], dome.start())
        .connect(dome)
        .connect(polyline(dome.end(), [d/2, 0, thick], [nail/2, 0, thick], [nail/2, 0, thick + long - 1.5 * nail], [0, 0, thick + long]).tmp())
        .close()
        .revolve(360, [0, 0, 0], [0, 0, 1], high ? 32 : 16);
}

parts = collection(glide);

if ($DETAIL === 'low')
{
    parts.hide();
    circle(d/2).moveZ(thick).name('top');
    line([0, 0, 0], [0, 0, thick + long]).name('axis');
}

//// HOLE ////

if (!felt)
{
    // The nail needs no hole. This one keeps it apart from the wood in a model. A helper: hidden, and it comes along with the glide: leg.subtract(glide.hole)
    layer('hole').helper();
    cylinder(0.4 * nail, long).moveZ(thick).name('hole1');
}

//// ANCHORS ////

// Where place() puts it: under a leg, glide.place(leg.select('F||bottom'))
$anchor('seat', [0, 0, thick], { axis: 'z', default: true });
$anchor('floor', [0, 0, 0], { axis: '-z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: d, featureAngle: 25, projectionLines: false });
    return {
        views: views,
        iso: solids.iso([-1, -1, 1], { dims: false, featureAngle: 25 }),
    };
});

docs.create('spec')
    .pipeline('spec')
    .page('spec').size('A4').orientation('landscape').padding('1cm')
    .titleblock({
        title: felt ? 'Felt pad' : 'Nail glide',
        description: `${$SIZE.split(' ')[1]} ${us ? 'in' : 'mm'}, ${felt ? 'self-adhesive' : 'on a nail'}. Protects the floor under chair legs and furniture.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

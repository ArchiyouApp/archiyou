// wall_plug
// Nylon plug for a drilled hole in brick or concrete. The screw presses its split end against the wall.
// The face of the wall is at z = 0, the plug points down into it.

//// SIZES ////
// size: [drill diameter, length, collar diameter, thickness of the collar, screw diameter]
// The EU plug has no collar. The US collar and all inner sizes are chosen

EU = { // mm, by drill diameter
    5:  [5,  25, 0, 0, 4],
    6:  [6,  30, 0, 0, 5],
    8:  [8,  40, 0, 0, 6],
    10: [10, 50, 0, 0, 8],
    12: [12, 60, 0, 0, 10],
};
US = { // inch, by screw gauge
    '#4-6':   [0.1875, 0.875, 0.27, 0.04, 0.138],
    '#6-8':   [0.1875, 1,     0.27, 0.04, 0.164],
    '#8-10':  [0.25,   1.25,  0.35, 0.04, 0.190],
    '#12-14': [0.3125, 1.5,   0.44, 0.04, 0.242],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'For screw' : 'Drill diameter (mm)', order: 1, default: us ? '#8-10' : 8, options: us ? Object.keys(US) : [5, 6, 8, 10, 12] });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('5x25', { LOCALE: 'EU', SIZE: 5 });
$PARAMS.preset('6x30', { LOCALE: 'EU', SIZE: 6 });
$PARAMS.preset('8x40', { LOCALE: 'EU', SIZE: 8 });
$PARAMS.preset('10x50', { LOCALE: 'EU', SIZE: 10 });
$PARAMS.preset('12x60', { LOCALE: 'EU', SIZE: 12 });
$PARAMS.preset('#4-6 x 7/8', { LOCALE: 'US', SIZE: '#4-6' });
$PARAMS.preset('#6-8 x 1', { LOCALE: 'US', SIZE: '#6-8' });
$PARAMS.preset('#8-10 x 1-1/4', { LOCALE: 'US', SIZE: '#8-10' });
$PARAMS.preset('#12-14 x 1-1/2', { LOCALE: 'US', SIZE: '#12-14' });

//// SIZES IN MM ////

[d, length, collar, rim, screw] = sizes[$SIZE].map(v => v * unit);
bore = 0.6 * screw;           // the hole for the screw is narrower than the screw
neck = -0.25 * length;        // above this the plug does not open
end = -0.85 * length;         // the point starts here

//// BODY ////

layer('body').color('#c9ccd1');

high = $DETAIL === 'high';

// the part that opens has teeth at the detail 'high': two points in the outline for each, outside and inside
tooth = (neck - end) / 6;
teeth = high ? Array(6).fill(0).flatMap((v, i) => [[0.41 * d, 0, neck - i * tooth], [d/2, 0, neck - (i + 0.9) * tooth]]) : [];

// half the outline with the bore open at the top, to turn around the z axis
top = collar ? [[collar/2, 0, rim], [collar/2, 0, 0]] : [];
plug = polyline([[bore/2, 0, rim]].concat(top, [[d/2, 0, 0], [d/2, 0, neck]], teeth, [[d/2, 0, end], [0.35 * d, 0, -length], [0, 0, -length], [0, 0, end], [bore/2, 0, end], [bore/2, 0, rim]]))
    .revolve(360, [0, 0, 0], [0, 0, 1], high ? 24 : 16);

if (high)
{
    // the slot that splits the plug in two
    plug.subtract(boxBetween([-d, -0.06 * d, end], [d, 0.06 * d, neck]).tmp());
}

parts = collection(plug);

if ($DETAIL === 'low')
{
    parts.hide();
    circle(Math.max(collar, d)/2).moveZ(rim).name('top');
    circle(d/2).name('wall');
    line([0, 0, 0], [0, 0, -length]).name('axis');
}

//// HOLE ////

// The hole to drill in the wall: deeper than the plug by the diameter of the screw, that comes out at the end.
// A helper: hidden, no part of the model, and it comes along with it: wall.subtract(plug.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [d/2, 0, 0], [d/2, 0, -length - screw], [0, 0, -length - screw], [0, 0, 0]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// Where place() puts it, and where its screw goes in: screw.place(plug.anchor('screw'))
$anchor('entry', [0, 0, 0], { axis: '-z', default: true });
$anchor('screw', [0, 0, rim], { axis: 'z' });
$anchor('tip', [0, 0, -length], { axis: '-z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: d, featureAngle: 25, projectionLines: false });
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
        title: 'Wall plug',
        description: `${us ? `For ${$SIZE} screws, ${sizes[$SIZE][1]} in long, drill ${sizes[$SIZE][0]} in` : `${d} x ${length} mm, for screws of ${screw} mm`}, nylon. Holds a screw in brick or concrete.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

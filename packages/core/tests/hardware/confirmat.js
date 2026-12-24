// confirmat
// Thick screw with a deep thread for chipboard: joins the side of a cabinet to the edge of a shelf.
// The top of the head is at z = 0, the screw points down. The same metric sizes are used in the EU and the US.

//// SIZES ////
// size: [thread diameter, thread root, head diameter, height of the head, smooth part under the head, pitch, drill for the thread, [lengths]]
// The heads, smooth parts and pitches are measured from a drawing, those of size 5 are chosen

EU = { // mm
    5: [5, 3, 7.6, 1.5, 11, 2,   3.5, [40]],
    7: [7, 5, 10,  1.8, 11, 2.4, 5,   [38, 50, 70]],
};
US = EU; // sold in mm too

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: 'Diameter (mm)', order: 1, default: 7, options: [5, 7] });

lengths = sizes[$SIZE][7];

$PARAMS.define('LENGTH', 'options', { label: 'Length (mm)', order: 2, default: lengths.at(1) ?? lengths[0], options: lengths });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 3, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('5x40', { LOCALE: 'EU', SIZE: 5, LENGTH: 40 });
$PARAMS.preset('7x38', { LOCALE: 'EU', SIZE: 7, LENGTH: 38 });
$PARAMS.preset('7x50', { LOCALE: 'EU', SIZE: 7, LENGTH: 50 });
$PARAMS.preset('7x70', { LOCALE: 'EU', SIZE: 7, LENGTH: 70 });
$PARAMS.preset('7x50 US', { LOCALE: 'US', SIZE: 7, LENGTH: 50 });
$PARAMS.preset('7x70 US', { LOCALE: 'US', SIZE: 7, LENGTH: 70 });

//// SIZES IN MM ////

[d, core, head, sink, smooth, pitch, pilot] = sizes[$SIZE];
length = $LENGTH;
start = -sink - smooth;       // where the thread starts

//// BODY ////

layer('body').color('#b8bcc2');

high = $DETAIL === 'high';
out = high ? core/2 : d/2; // without the thread itself, the medium screw is as thick as the thread

screw = polyline([0, 0, 0], [head/2, 0, 0], [d/2, 0, -sink], [d/2, 0, start + 2], [out, 0, start], [out, 0, 1 - length], [out - 1, 0, -length], [0, 0, -length], [0, 0, 0])
    .revolve(360, [0, 0, 0], [0, 0, 1], 16);

if (high)
{
    turns = Math.floor((start + length) / pitch) - 1.5;
    z = pitch - length;
    // the thread: a tooth swept along a helix, from the point up
    path = helix(core/2, turns * pitch, turns * 360, [0, 0, z]).tmp();
    tooth = polyline([core*0.45, 0, z - pitch*0.3], [d/2, 0, z], [core*0.45, 0, z + pitch*0.3], [core*0.45, 0, z - pitch*0.3]).tmp();
    screw.union(tooth.sweep(path, true, false, null, [0, 0, 1], 24).tmp());

    // cross recess in the head
    slot = box(0.6 * head, 0.14 * head, 5).tmp();
    screw.subtract(slot).subtract(slot.copy().rotateZ(90).tmp());
}

parts = collection(screw);

if ($DETAIL === 'low')
{
    parts.hide();
    circle(head/2).name('head');
    line([0, 0, 0], [0, 0, -length]).name('shank');
}

//// HOLE ////

// The stepped hole to drill through the side into the edge of the shelf: for the head, the smooth part and the thread.
// A helper: hidden, no part of the model, and it comes along with it: panel.subtract(screw.hole)
layer('hole').helper();
drill = polyline([0, 0, 0], [head/2, 0, 0], [d/2, 0, -sink], [d/2, 0, start], [pilot/2, 0, start], [pilot/2, 0, -length - 3], [0, 0, -length - 3], [0, 0, 0]); // half its outline
drill.revolve(360, [0, 0, 0], [0, 0, 1], 8).name('hole');
drill.tmp(); // only the solid is the hole

//// ANCHORS ////

// Where place() puts it: screw.place(beam.select('F||top'))
$anchor('entry', [0, 0, 0], { axis: '-z', default: true });
$anchor('head', [0, 0, 0], { axis: 'z' });
$anchor('tip', [0, 0, -length], { axis: '-z' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: head, featureAngle: 25, projectionLines: false });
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
        title: 'Confirmat screw',
        description: `${$SIZE} x ${$LENGTH} mm, flat head. Joins chipboard panels of a cabinet, drill ${pilot} mm for the thread and ${d} mm for the shank.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

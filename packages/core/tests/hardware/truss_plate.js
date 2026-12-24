// truss_plate
// Steel plate with teeth punched out of it, pressed into the wood over a joint, one on both sides. For roof trusses.
// The plate lies on the wood at z = 0, its length along x, its teeth point down into the wood.

//// SIZES ////
// size: [width, length]

EU = { // mm, after the metric pattern of a German approval
    '51x102':  [51, 102],
    '76x127':  [76, 127],
    '102x152': [102, 152],
    '127x203': [127, 203],
    '152x305': [152, 305],
};
US = { // inch, 20 gauge
    '2x4':  [2, 4],
    '3x4':  [3, 4],
    '3x6':  [3, 6],
    '4x6':  [4, 6],
    '5x8':  [5, 8],
    '6x12': [6, 12],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('SIZE', 'options', { label: us ? 'Size (inch)' : 'Size (mm)', order: 1, default: us ? '3x6' : '76x127', options: Object.keys(sizes) });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('51x102', { LOCALE: 'EU', SIZE: '51x102' });
$PARAMS.preset('76x127', { LOCALE: 'EU', SIZE: '76x127' });
$PARAMS.preset('102x152', { LOCALE: 'EU', SIZE: '102x152' });
$PARAMS.preset('127x203', { LOCALE: 'EU', SIZE: '127x203' });
$PARAMS.preset('3x4', { LOCALE: 'US', SIZE: '3x4' });
$PARAMS.preset('3x6', { LOCALE: 'US', SIZE: '3x6' });
$PARAMS.preset('4x6', { LOCALE: 'US', SIZE: '4x6' });
$PARAMS.preset('5x8', { LOCALE: 'US', SIZE: '5x8' });

//// SIZES IN MM ////

[width, length] = sizes[$SIZE].map(v => v * unit);
thick = us ? 0.9 : 1;    // thickness of the steel
long = 8.5;              // length of a tooth below the plate
wide = 3.18;             // width of a tooth, across the plate
slot = 11.5;             // each slot is punched into two teeth, one at both ends of it: this is from outside to outside
step = 25.4;             // from slot to slot in a row
row = 6.35;              // from row to row
shift = 3.8;             // every other row starts this much further

//// BODY ////

layer('body').color('#b8bcc2');

// As many slots as fit, in the middle of the plate: where they start along x, and the rows along y
count = Math.floor((length - slot - shift - 2) / step) + 1;
rows = Math.floor((width - wide - 2) / row) + 1;
starts = Array(count).fill(0).map((v, i) => i * step - ((count - 1) * step + slot + shift) / 2);
lines = Array(rows).fill(0).map((v, i) => i * row - (rows - 1) * row / 2);
slots = lines.flatMap((y, i) => starts.map(x => [x + (i % 2) * shift, y]));

plate = boxBetween([-length/2, -width/2, 0], [length/2, width/2, thick]).name('plate');

if ($DETAIL === 'high')
{
    // the slots that the teeth came out of, all cut at once: that is much faster than one by one
    plate.subtract(collection(slots.map(([x, y]) => boxBetween([x + thick, y - wide/2, -1], [x + slot - thick, y + wide/2, thick + 1]).tmp())));
}

layer('teeth').color('#8d939b');

// Every tooth is a small plate with a point, that stands down from the end of a slot
tooth = polyline([0, -wide/2, 0], [0, wide/2, 0], [0, wide/2, 3 - long], [0, 0, -long], [0, -wide/2, 3 - long], [0, -wide/2, 0]).hide();
teeth = slots.flatMap(([x, y]) => [x, x + slot - thick].map(a => tooth.copy().move(a, y, 0).extrude(thick, [1, 0, 0]).show().name('tooth')));

parts = collection(plate, ...teeth);

if ($DETAIL === 'low')
{
    parts.hide();
    layer('body').activate();
    rectBetween([-length/2, -width/2, 0], [length/2, width/2, 0]).moveZ(thick).name('outline');
    layer('teeth').activate();
    rectBetween([starts[0], lines[0] - wide/2, -long], [starts.at(-1) + slot + shift, lines.at(-1) + wide/2, -long]).name('ends');
}

//// ANCHORS ////

// Where place() puts it, with its length along x: plate.place(truss.select('F||front')). Its teeth need no holes
$anchor('entry', [0, 0, 0], { axis: '-z', turn: 'x', default: true });
$anchor('outside', [0, 0, thick], { axis: 'z', turn: 'x' });

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: width/2, featureAngle: 25, projectionLines: false });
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
        title: 'Truss plate',
        description: `${$SIZE} ${us ? 'in, 20 gauge' : `x ${thick} mm`}, ${2 * count * rows} teeth. Pressed in on both sides of a joint, for roof trusses.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

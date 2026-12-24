// cabinet_hanger
// Hangs a kitchen cabinet on the wall: a bracket inside the cabinet with a hook, and the rail on the wall that it hangs on.
// Bracket: the side of the cabinet is at z = 0, the back of the cabinet at x = 0, its top at y = 0. The hook comes out to -x.
// Rail: the wall is at z = 0, the rail runs along x, y is up.

//// SIZES ////
// rail: [height, how far it stands out, thickness, distance between the holes]. The holes of the lowest and highest rails are chosen

EU = { // mm
    27: [27, 6,   1.75, 16],
    29: [29, 6.5, 2,    20],
    55: [55, 10,  1.5,  20],
};
US = { // inch
    '1-1/16': [1.063, 0.236, 0.069, 0.63],
    '1-1/8':  [1.142, 0.256, 0.079, 0.787],
};

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('TYPE', 'options', { label: 'Part', order: 1, default: 'bracket', options: ['bracket', 'rail'] });
$PARAMS.define('HAND', 'options', { label: 'Bracket for the side', order: 2, default: 'left', options: ['left', 'right'] });
$PARAMS.define('RAIL', 'options', { label: us ? 'Height of the rail (inch)' : 'Height of the rail (mm)', order: 3, default: us ? '1-1/16' : 27, options: us ? ['1-1/16', '1-1/8'] : [27, 29, 55] });
$PARAMS.define('LENGTH', 'number', { label: us ? 'Length of the rail (inch)' : 'Length of the rail (mm)', order: 4, default: us ? 24 : 600, min: us ? 4 : 100, max: us ? 80 : 2000, step: us ? 1 : 10 });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 5, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Bracket left', { LOCALE: 'EU', TYPE: 'bracket', HAND: 'left', RAIL: 27, LENGTH: 600 });
$PARAMS.preset('Bracket right', { LOCALE: 'EU', TYPE: 'bracket', HAND: 'right', RAIL: 27, LENGTH: 600 });
$PARAMS.preset('Rail 27 x 600', { LOCALE: 'EU', TYPE: 'rail', HAND: 'left', RAIL: 27, LENGTH: 600 });
$PARAMS.preset('Rail 27 x 2000', { LOCALE: 'EU', TYPE: 'rail', HAND: 'left', RAIL: 27, LENGTH: 2000 });
$PARAMS.preset('Rail 55 x 2000', { LOCALE: 'EU', TYPE: 'rail', HAND: 'left', RAIL: 55, LENGTH: 2000 });
$PARAMS.preset('Bracket left US', { LOCALE: 'US', TYPE: 'bracket', HAND: 'left', RAIL: '1-1/16', LENGTH: 24 });
$PARAMS.preset('Bracket right US', { LOCALE: 'US', TYPE: 'bracket', HAND: 'right', RAIL: '1-1/16', LENGTH: 24 });
$PARAMS.preset('Rail 1-1/16 x 80 in', { LOCALE: 'US', TYPE: 'rail', HAND: 'left', RAIL: '1-1/16', LENGTH: 80 });

//// BODY ////

layer('body').color('#b8bcc2');

high = $DETAIL === 'high';
bracket = $TYPE === 'bracket';
hand = $HAND === 'left' ? 1 : -1;     // the right one is the mirror image

if (bracket)
{
    // In mm, the same part in the EU and the US: a plate on the side of the cabinet, and a box on it
    [plateHigh, boxHigh, boxDeep, out, sheet] = [46, 30, 55, 15.5, 1.5];
    spots = [[11, -39], [43, -39]];   // the screws: 32 mm apart
    body = boxBetween([0, -plateHigh, 0], [60 * hand, 0, sheet]);
    body.union(boxBetween([2 * hand, -boxHigh, sheet/2], [(2 + boxDeep) * hand, 0, out]).tmp());
    spots.forEach(([x, y]) => body.subtract(cylinder(2.2, 10).move(x * hand, y, -5).tmp()));

    if (high)
    {
        // the two screws that set the height and the depth
        [-9, -21].forEach(y => body.subtract(cylinder(3.5, 10).rotateY(90 * hand, [0, 0, 0]).move((2 + boxDeep - 4) * hand, y, out/2 + 1).tmp()));
    }

    // the hook goes through the back of the cabinet and down behind the edge of the rail: 12 wide, 2.5 thick, 10 down (chosen)
    layer('hook').color('#8d939b');
    hook = polyline([[2, -8], [-10, -8], [-10, -20.5], [-7.5, -20.5], [-7.5, -10.5], [2, -10.5], [2, -8]].map(([x, y]) => [x * hand, y, 2.5])).hide().extrude(12, [0, 0, 1]).show();
    parts = collection(body, hook);
    [wide, high1, low1] = [60, 0, -plateHigh];
}
else
{
    [railHigh, out, sheet, step] = sizes[$RAIL].map(v => v * unit);
    length = $LENGTH * unit;

    // The section, as points of z (away from the wall) and y: the lower part on the wall, a step to the front, and a free edge up
    bendY = 0.62 * railHigh;
    section = [[0, 0], [sheet, 0], [sheet, bendY - sheet], [out, bendY - sheet], [out, railHigh], [out - sheet, railHigh], [out - sheet, bendY], [0, bendY], [0, 0]];
    rail = polyline(section.map(([z, y]) => [0, y, z])).hide().extrude(length, [1, 0, 0]).show();

    // The holes in a row, as many as fit. At the lower levels of detail only the first and the last.
    // The drill has 8 sides: with round holes a rail of 2 m is slow
    count = Math.floor((length - step) / step) + 1;
    first = (length - (count - 1) * step) / 2;
    row = Array(count).fill(0).map((v, i) => first + i * step).filter((x, i) => high || i === 0 || i === count - 1);
    drill = polyline([0, 45, 90, 135, 180, 225, 270, 315, 0].map(a => [3 * Math.cos(a * Math.PI/180), 0.31 * railHigh + 3 * Math.sin(a * Math.PI/180), -5])).tmp().extrude(10, [0, 0, 1]).tmp();
    rail.subtract(collection(row.map(x => drill.copy().moveX(x).tmp())));
    spots = [row[0], row.at(-1)].map(x => [x, 0.31 * railHigh]);
    parts = collection(rail);
    [wide, high1, low1] = [length, railHigh, 0];
}

if ($DETAIL === 'low')
{
    parts.hide();
    layer('body').activate();
    left = bracket ? -10 * hand : 0;
    rectBetween([left, low1, 0], [bracket ? wide * hand : wide, high1, 0]).name('outline');
    line([left, bracket ? -8 : high1, 0], [left, bracket ? -8 : high1, out]).name('edge');
}

//// HOLE ////

if (bracket)
{
    // The opening in the back of the cabinet for the hook. A helper: hidden, and it comes along with the bracket: back.subtract(hanger.hole)
    layer('hole').helper();
    boxBetween([-12 * hand, -28, 0], [0.01 * hand, 0, 24]).name('hole1');
}

//// ANCHORS ////

// Where place() puts it. Bracket: the top corner at the back, on the side of the cabinet. Rail: the lower corner, on the wall. Both with y up
$anchor('seat', [0, 0, 0], { axis: '-z', turn: 'y', default: true });
if (bracket) { $anchor('hook', [-7.5 * hand, -10.5, 8.5], { axis: '-y', turn: 'z' }); }
else { $anchor('hook', [length/2, railHigh, out - sheet/2], { axis: 'y', turn: 'x' }); }

// the holes for the screws
spots.forEach(([x, y], i) => $anchor('hole' + (i + 1), [x * (bracket ? hand : 1), y, sheet], { axis: 'z' }));

//// SPEC DOCUMENT ////

$pipeline('spec', () =>
{
    // a copy, as the solids are hidden at the detail 'low'
    solids = parts.copy().show();
    views = make.foldoutView(solids, { views: ['front', 'right'], gap: 60, featureAngle: 25, projectionLines: false });
    views.getAnnotations().forEach(dim => dim.roundDecimals = 0);
    return {
        views: views,
        iso: solids.iso([-1, -1, 1], { dims: false, featureAngle: 25 }),
    };
});

docs.create('spec')
    .pipeline('spec')
    .page('spec').size('A4').orientation('landscape').padding('1cm')
    .titleblock({
        title: bracket ? 'Cabinet hanger' : 'Hanging rail',
        description: bracket ? `Bracket for the ${$HAND} side of a cabinet, two for each cabinet. Its hook hangs on a rail on the wall.` : `${$RAIL} x ${$LENGTH} ${us ? 'in' : 'mm'}, ${count} holes. On the wall, for the hooks of kitchen cabinets.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

// hinge_plate
// Mounting plate on the side of a cabinet, that carries the arm of a cup hinge.
// It lies on z = 0 with its body along x (from the front of the cabinet to the back) and a wing with a screw at both sides.

//// SIZES ////

EU = [0, 2, 3, 6];   // mm, how much higher than the lowest plate: each mm makes the overlay of the door one less
US = [0, 3, 6];      // sold in mm too

//// PARAMETERS ////

$PARAMS.define('LOCALE', 'options', { label: 'Market', order: 0, default: 'EU', options: ['EU', 'US'] });

us = $LOCALE === 'US';
sizes = us ? US : EU;
unit = us ? 25.4 : 1; // the tables are in mm or inch

$PARAMS.define('HEIGHT', 'options', { label: 'Height (mm)', order: 1, default: 0, options: sizes });
$PARAMS.define('DETAIL', 'options', { label: 'Level of detail', order: 2, default: 'medium', options: ['low', 'medium', 'high'] });

$PARAMS.preset('Height 0', { LOCALE: 'EU', HEIGHT: 0 });
$PARAMS.preset('Height 2', { LOCALE: 'EU', HEIGHT: 2 });
$PARAMS.preset('Height 3', { LOCALE: 'EU', HEIGHT: 3 });
$PARAMS.preset('Height 0 US', { LOCALE: 'US', HEIGHT: 0 });
$PARAMS.preset('Height 3 US', { LOCALE: 'US', HEIGHT: 3 });

//// SIZES IN MM ////

// measured from a drawing
long = 42;              // the body
wide = 17;
rise = 8.9 + $HEIGHT;
span = 47;              // over both wings
wing = 20;
sheet = 1.5;            // chosen
apart = 32;             // between the screws

//// BODY ////

layer('body').color('#b8bcc2');

high = $DETAIL === 'high';

plate = boxBetween([-wing/2, -span/2, 0], [wing/2, span/2, sheet]);
plate.union(boxBetween([-long/2, -wide/2, 0], [long/2, wide/2, rise]).tmp());

// the holes: at the detail 'high' slots, to set the height of the door
[-1, 1].forEach(sign =>
{
    plate.subtract(cylinder(2.25, 10).move(0, sign * apart/2, -5).tmp());
    if (high)
    {
        plate.subtract(boxBetween([-2.25, sign * apart/2 - 3, -5], [2.25, sign * apart/2 + 3, 5]).tmp());
        plate.subtract(cylinder(2.25, 10).move(0, sign * apart/2 - 3, -5).tmp());
        plate.subtract(cylinder(2.25, 10).move(0, sign * apart/2 + 3, -5).tmp());
    }
});

if (high)
{
    // the body is folded from sheet, and has a thread for the screw of the arm
    plate.subtract(boxBetween([-long/2 + sheet, -wide/2 + sheet, -1], [long/2 - sheet, wide/2 - sheet, rise - sheet]).tmp());
    plate.subtract(cylinder(2.5, 10).move(10, 0, rise - 5).tmp());
}

parts = collection(plate);

if ($DETAIL === 'low')
{
    parts.hide();
    rectBetween([-wing/2, -span/2, 0], [wing/2, span/2, 0]).name('wings');
    rectBetween([-long/2, -wide/2, rise], [long/2, wide/2, rise]).name('top');
}

//// ANCHORS ////

// Where place() puts it, with its body along x: plate.place(hinge.anchor('side')), or 37 mm behind the front of the cabinet
$anchor('seat', [0, 0, 0], { axis: '-z', turn: 'x', default: true });
$anchor('arm', [0, 0, rise], { axis: 'z', turn: 'x' });
[-1, 1].forEach((sign, i) => $anchor('hole' + (i + 1), [0, sign * apart/2, sheet], { axis: 'z' }));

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
        title: 'Hinge plate',
        description: `Height ${$HEIGHT} mm, screws 32 mm apart, 37 mm behind the front of the cabinet. Carries a cup hinge.`,
        designer: 'Archiyou', designLicense: 'CC-BY', manualLicense: 'CC-BY-NC',
    })
    .view('views').shapes('views').pivot('topleft').position(0, 1).width(0.6).height(0.75)
    .view('iso').shapes('iso').pivot('topright').position(1, 1).width(0.35).height(0.55);

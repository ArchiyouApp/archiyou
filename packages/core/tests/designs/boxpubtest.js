// boxpubtest
// test server test server

$PARAMS.define('SIZE', 'number', { units: "mm", order: 0, default: 50, minimum: 10, maximum: 100, multipleOf: 1 });

// Archiyou 0.5

block = box($SIZE).name('block');

//// SPEC DOCUMENT ////

// The page every design has: the plan with its elevations folded out around it, an isometry with
// the letters of the parts, the list of those parts, and a title block saying what it is
$pipeline('spec', () =>
{
    const solids = all().onlyVisible().solids();
    parts = make.parts(solids);
    parts.list(); // the table 'parts list', and the letters on the parts

    return {
        views: make.foldoutView(solids, { views: ['front', 'right'] }),
        iso: solids.iso([-1,-1,1], { dims: false }),
    };
});

docs.create('spec')
    .pipeline('spec')
    .page('spec')
    .size('A4')
    .orientation('landscape')
    .padding('1cm')
    .titleblock({
        title: 'Box',
        description: 'The smallest script there is: one cube of a given size, to test publishing.',
        designer: 'Archiyou',
    })
    .view('views')
    .shapes('views')
    .pivot('topleft')
    .position(0, 1)
    .width(0.58)
    .height(0.56)
    .view('iso')
    .shapes('iso')
    .pivot('topright')
    .position(1, 1)
    .width(0.4)
    .height(0.56)
    .table('parts list', { title: 'Parts' })
    .pivot('bottomleft')
    .position(0, 0)
    .width(0.74)
    .height(0.41);

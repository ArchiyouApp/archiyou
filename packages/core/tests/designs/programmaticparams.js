// programmaticparams
// A box whose params and a preset are defined entirely in code via $PARAMS.define()/$PARAMS.preset().

units('mm');

// The script spawns its own params — no external param data needed.
$PARAMS.define('WIDTH',  'number',  { minimum: 20, maximum: 400, multipleOf: 10, default: 200, group: 'Size' });
$PARAMS.define('DEPTH',  'number',  { minimum: 20, maximum: 400, multipleOf: 10, default: 120, group: 'Size' });
$PARAMS.define('HEIGHT', 'number',  { minimum: 20, maximum: 400, multipleOf: 10, default: 80,  group: 'Size' });
$PARAMS.define('SHOW_LID', 'boolean', { default: true });

// A named preset (combination of values), also declared in code.
$PARAMS.preset('SMALL', { WIDTH: 80,  DEPTH: 60,  HEIGHT: 40 }, { description: 'Compact version' });
$PARAMS.preset('LARGE', { WIDTH: 400, DEPTH: 300, HEIGHT: 200 });

// The defined params are immediately usable in the same run.
base = box($WIDTH, $DEPTH, $HEIGHT).color('blue').name('base');

if ($SHOW_LID)
{
    lid = box($WIDTH, $DEPTH, 5).moveZ($HEIGHT / 2 + 5).color('red').name('lid');
}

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
        title: 'Box with a lid',
        description: 'A box whose parameters and presets are defined in code, to show how a script does that.',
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

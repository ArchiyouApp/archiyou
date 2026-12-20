---
title: "Pipelines: drawings and other outputs"
order: 311
---
Your script makes a model. Often you also want something made *from* that model: the drawings of it, a cutting plan of its parts, an offer. A **pipeline** is a named step that runs after the model and makes such an output, kept apart from the model itself.

## Make a pipeline

```js
b = box(1000, 500, 300);

$pipeline('drawings', function()
{
    iso = all().iso();
    front = all().elevation('front').autoDim();
    return { iso, front };
});
```

What the pipeline **returns** is its output: here two layers, `iso` and `front`. A pipeline that returns nothing outputs the shapes it made.

A pipeline reads everything of your script: its shapes, variables and functions. What it makes stays with the pipeline:

* the shapes it makes are not added to the model
* the variables it assigns are its own: two pipelines can both have an `iso`
* the dimensions it adds belong to its output

One thing it cannot undo: changing a shape of the model itself (`b.move(100)`). Make a copy first (`b.copy().move(100)`).

## See and export a pipeline

When your script has pipelines, a chip shows next to the run button. Pick a pipeline there and the viewer shows only its output; a flat output like a drawing is shown straight on, without perspective. Pick *Model* to go back.

*Export to…* in the main menu exports what you picked. So for a drawing pipeline, *Export to… ▸ DXF* gives you the drawings as DXF, with a layer per returned key.

## Check a pipeline in the model

While you write a pipeline, `.show()` puts what it makes in the model too, next to what you model, so you see it without switching:

```js
$pipeline('techdraw', function()
{
    return { front: all().elevation('front').autoDim() };
}).show();
```

The pipeline runs after your script, and copies of the shapes it made land in a layer `techdraw (pipeline)`, with their dimensions. Shapes of the model it returns are there already. The pipeline's own output does not change. Take `.show()` out when the pipeline is done: as long as it is there, the exports of the model contain the drawings too.

## Pipelines in documents

A document can show what a pipeline makes. Give it the name of the pipeline and refer to the returned keys in its views:

```js
docs.create('spec')
    .pipeline('drawings')
    .page('main')
    .view('iso').shapes('iso')
    .view('front').shapes('front');
```

You can also give the document the function itself. It then becomes a pipeline named after the document (`spec` here), which you can pick and export like any other:

```js
docs.create('spec')
    .pipeline(function(){ return { iso: all().iso() } })
    .page('main')
    .view('iso').shapes('iso');
```

A pipeline only runs when one of its outputs is asked for, or a document that uses it is made, and then only once.

## How drawings look

A drawing writes what each line is as a class: `cut` for what a section cuts through, `visible`, `outline` for the outer contour, `hidden`, `dashed`. It also writes what the shape is: the classes you give it with `addClass()`, and the name and group of its material (`osb`, `wood`). The **styler** draws those classes, in millimeters on paper, so a line has the same weight at 1:20 as at 1:100:

```js
stud = box(38, 184, 2400).addClass('timber');
insulation = box(500, 184, 2400).moveX(300).addClass('insulation');

styler.set('cut', { weight: 0.5 });                       // every cut line 0.5mm
styler.set('cut.insulation', { fill: '#eeeeee' });        // cut insulation filled grey
styler.set('hidden', { visible: false });                 // no hidden lines

$pipeline('plan', function()
{
    return { plan: all().section([0, 0, 1000]) };
});

docs.create('plan').pipeline('plan')
    .page('main').view('plan', { scale: '1:20' }).shapes('plan')
    .style({ 'cut.timber': { weight: 0.7 } });            // this view only
```

A rule has `weight`, `color`, `fill`, `dash` (mm on paper, like `[3, 2]`), `opacity` and `visible`. A rule names one class (`cut`) or several that a line has together (`cut.timber`). The rule with more classes wins (`cut.timber` over `cut`), and between rules with as many classes the later one. A document draws in the styler's ink, not in the colours of the model: say `color: 'model'` in a rule to draw a line in its model colour.

What a section cuts is filled white by default, so the lines beyond it do not show through. A rule can fill or hatch it instead:

```js
styler.set('cut.insulation', { hatch: 'insulation' });                 // a pattern by name
styler.set('cut.steel', { hatch: { pattern: 'lines', angle: 45, spacing: 1 } });  // your own, mm on paper
styler.set('cut.timber', { hatch: { image: 'douglas' } });             // the texture of a material
styler.set('cut.concrete', { fill: '#dddddd', hatch: 'concrete' });   // a hatch over a grey fill
```

The patterns by name are `diagonal`, `diagonal-back`, `horizontal`, `vertical`, `cross`, `grid`, `dots`, `insulation`, `metal`, `masonry` and `concrete`. A hatch of lines keeps its spacing on paper at any scale; say `anchor: 'model'` to have it scale with the drawing. A bitmap is laid at the size its material says its texture covers, or at `size: [width, height]` in model units. The lines of one part that a section cuts are one shape, so a hole through it (the inside of a tube) stays open.

The DXF export draws by the same rules: line weights, colours, dashes, and what is not drawn. Fills and hatches become HATCH entities under the lines, with a hole in a part kept open. Two things stay on paper: the white fill of a cut (in CAD it would only be a white patch) and a bitmap, which a HATCH cannot hold.

## Fold-out views

A spec sheet or a building permit often shows the plan with the four elevations folded out around it, in a cross. `make.foldoutView()` draws that in one go:

```js
$pipeline('sheet', function()
{
    return { sheet: make.foldoutView(all().onlyVisible().solids(), { cutHeight: 1500 }) };
});

docs.create('spec').pipeline('sheet')
    .page('main').view('sheet').shapes('sheet');
```

Each elevation is turned so it shares an axis with the plan, and a corner of the plan lies on one line with the same corner in the view. Thin **projection lines** (class `projection`) join them, and **dimension lines** give the width and depth of the plan in the gaps and the height beside the first view.

* `cutHeight`: the plan is a horizontal section at that height, like a floor plan at 1500. Without it, the plan is the top view. A section draws what lies below the cut, never what is above it (the roof).
* `views`: which elevations, like `['front', 'right']`.
* `projection`: `'third'` angle (the default) puts each view on the side it looks at, its top toward the plan; `'first'` angle (ISO) on the other side, its base toward the plan.
* `gap`: between the plan and the views, in model units.
* `projectionLines`: `'outline'` (the default) from the outer corners of the plan, `'features'` from every corner seen from that side, `false` for none.
* `dims`: `'overall'` (the default), `'views'` for the width and height of every view as well, `false` for none.
* `at`: where the centre of the plan goes. Use it rather than moving the result: dimension lines do not follow a move.

The result is one group in the scene with the groups `plan`, `front`, `back`, `left`, `right` and `projectionLines`, so you can style or hide one of them: `styler.set('projection', { dash: [3, 2] })`.

## Pipelines of a component

A component's pipelines are yours to use too: pick one before you take its model or documents.

```js
cutting = $component('./panel').pipeline('cut').model();     // what pipeline 'cut' of the component returns
sheets = $component('./panel').pipeline('cut').docs();       // the documents that use it
```

## Arguments: what a pipeline needs to know

Some pipelines need more than the model. A calculation of a timber frame needs the height of the house it stands in and the weight of the roof on it, and neither changes the frame itself. Declare such a value as an **argument** of the pipeline with `.arg()`. The pipeline reads it as `$NAME`, like a parameter:

```js
$PARAMS.define('SPAN', 'number', { default: 5000, min: 2000, max: 8000 });
frame = box($SPAN, 100, 3000);

struct = $pipeline('struct', function()
{
    load = $ROOF_WEIGHT * $ROOF_WIDTH / 1000; // kN/m
    calc.table('loads', [[load, $TERRAIN]], ['kN/m', 'terrain']);
})
.arg('ROOF_WIDTH', 'number', { units: 'mm', label: 'Width of roof on this frame' })
.arg('ROOF_WEIGHT', 'number', { default: 0.97, units: 'kN/m²', label: 'Roof per m²' })
.arg('TERRAIN', 'options', { options: ['unbuilt', 'built'], default: 'unbuilt' });
```

The script that uses the frame knows the house, and gives the values:

```js
loads = $component('./frame', { SPAN: 4800 })
    .pipeline('struct', { ROOF_WIDTH: 4000, TERRAIN: 'built' })
    .get('struct/tables')
    .table('loads');
```

**Parameter or argument?** What changes the shape is a parameter. What only changes the output of a pipeline is an argument: it does not show in the Parameters panel or in a configurator.

* An argument is a `'number'`, a `'boolean'`, a `'text'` or one of `'options'`. Give a list or an object as separate arguments, each with a name of its own.
* A number has no range unless you give `min` or `max`.
* **Without a `default` an argument has to be given.** The pipeline then stops and says which one is missing. Do this for a value nobody should guess. Such a pipeline does not run from the chip in the editor, where you cannot give arguments.
* A name the pipeline does not have, or a value that does not fit, is an error too.
* An argument cannot have the name of a parameter of the script.
* `$NAME` only has a value while the pipeline runs. A document that shows it gets its pages in the pipeline: `report = docs.create('report').pipeline('struct')` in the script, `report.page('loads').text($ROOF_WIDTH)` in the pipeline.

`struct.args()` gives the arguments with their values. `given` is false when nobody gave it, so a report can say what was assumed:

```js
struct.args().forEach(a => print(`${a.label ?? a.name}: ${a.value}${a.given ? '' : ' (assumed)'}`));
```

From the command line: `archiyou run frame.js --pipeline struct:dxf --arg struct.ROOF_WIDTH=4000`.

## The environment: what many scripts need to know

Some values belong to no script in particular. The country a house stands in and the height of the building matter to the frame, the wall and the roof alike. Handing them down by name to every component, and from there to the components under it, does not last. Say them once, in the **environment**:

```js
// the house
$env.set({ 'site.country': 'NL', 'building.height': 9200, 'building.depth': $DEPTH });
frame = $component('./frame').pipeline('struct').docs();   // the frame reads them, and so does what it uses
```

```js
// the frame
print($env.get('building.height'));     // 9200
```

An argument of a pipeline can name what it is in the environment with `from`. The declaration still says everything the pipeline needs; the environment only fills it in:

```js
$pipeline('struct', function(){ /* … $HOUSE_HEIGHT … */ })
.arg('HOUSE_HEIGHT', 'number', { units: 'mm', label: 'Ground to ridge', from: 'building.height' });
```

Its value is then, in this order: what the pipeline was given, what the environment was given, its own default, what the environment assumes. A length comes in the argument's units: `units: 'm'` reads 9200 mm as 9.2.

* **Names** are words with a dot in between: `site.…` for where it is, `building.…` for what it is part of. You can use names of your own, like `site.windArea`.
* **Values** are a number, a text or true/false.
* **Known names** have a meaning, a unit and often a value to assume when nobody gave one. They are on the large side for a house, since a larger building catches more wind and carries more:

| Name | | Assumed |
|---|---|---|
| `site.country` | Two letters, like `NL`: the rules that apply | |
| `site.place` | The town or village | |
| `site.lat`, `site.lon` | Degrees | |
| `site.altitude` | m above sea level | |
| `building.use` | | `house` |
| `building.width` | mm, across the ridge | 8000 |
| `building.depth` | mm, along the ridge | 12000 |
| `building.height` | mm, ground to ridge | 9000 |
| `building.storeys` | The one under the roof included | 2 |

* `$env.given(name)` is false for a value that is only assumed, and `$env.all()` lists every name with its value, so a report can show what it went by. In `struct.args()` an argument says where its value is from: `source` is `'given'`, `'env'` or `'default'`.
* A component gets the environment of the script that asks for it, as it is at that moment. What a component sets is for itself and the components under it. For one component with other values: `$component('./frame').env({ 'building.height': 3000 })`.

**Parameter, argument or environment?** A parameter changes the model. An argument is what one pipeline asks for. The environment is what many scripts ask for, given once.

From the command line: `archiyou run house.js --env site.country=NL --env building.height=9200`.

## Tables worked out ahead: look up instead of run

A pipeline that calculates is slow to run for every component of a house. What it gives over a range of inputs can be worked out once and looked up after: the beam a frame needs per span and height of the house.

The pipeline says which of its tables, and over which inputs:

```js
$pipeline('struct', function()
{
    // … the calculation …
    calc.table('frame', [{ beam: '70x270', used: 90 }]);
})
.arg('HOUSE_HEIGHT', 'number', { units: 'mm', from: 'building.height' })
.tabulate('frame', { over: { SPAN: [4000, 5000, 6000], HOUSE_HEIGHT: [6000, 9000, 12000] }, worst: 'used' });
```

* The first row of the table is the result. Keep it to plain values: numbers, texts, true or false.
* An input is an argument of the pipeline, a param of the script, or a name of the environment (`'site.windArea'`). Numbers go up; a text is one of a list.
* Nothing runs when the script runs. The table is made with `archiyou tabulate frame.js`: one run per combination of the values (3 × 3 = 9 here, 400 at most), written next to the script as `frame.design.json`. A combination that fails is kept with its reason.

The script that uses the component looks it up:

```js
frame = $component('./frame', { SPAN: 4882 }).pipeline('struct').lookup('frame');
frame.values.beam   // '70x270'
frame.from          // 'exact', 'neighbour' or 'run'
```

* It reads the inputs as a run would: the params and arguments given, what the environment says, else their defaults.
* **Between two values** it takes no average. It takes the results at the values around it (4000 and 5000 for a span of 4882; four of them when two inputs are in between) and gives the worst one whole, by the `worst` column: the larger, or the smaller with `worst: { column, order: 'min' }`. `at` says which point that was. This is safe only where the worst of the neighbours is on the safe side for everything in between; a table of a calculation should have its values close enough for that.
* **Outside the table** (a span of 7000, a text that is not in it, a point that failed) the pipeline runs as it would have, and the result says so: `from: 'run'`, with `why`. `lookup('frame', { run: false })` gives `null` instead.
* Without a `worst` column only the exact points are answered.
* **What does not vary** is kept with the table: the other params and arguments, and each name of the environment the runs read. A component asked with another value of one of them (a roof of another weight, another wind area) is another calculation: the pipeline runs, and `why` says which value it was. So a table never answers for something it was not made for.
* A table also says which code it was made from. After a change of the script it no longer answers (the pipeline runs) until you make it again.
* A table for other values of the params than the defaults: `archiyou tabulate frame.js -p WIDTH=200`.

## Outputs by path

Outside the editor (the API, the publish menu, components) outputs are asked for by path: `pipeline/category/name/format`. The model is the `default` pipeline:

* `default/model/glb`: the model
* `drawings/model/dxf`: the output of pipeline `drawings` as DXF
* `drawings/docs/*/pdf`: the documents that use `drawings`
* `default/docs/*/pdf`: all documents

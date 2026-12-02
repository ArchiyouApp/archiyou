// builder_times
// A builder sets their own hours of work per phase on a reference component of MAKE_DATABASE and
// publishes them: a record in the dataset '<author>/builder_times', one per builder and component.
//
// Published with a fulfillment of the type Record: key COMPONENT, output the table `times`.
// Read back with calc.records('<author>/builder_times', { table: 'times' }) and laid over the
// make database's hours with make.estimate(null, { times, builder }).
//
// An hours param left at 0 means: the norm of the make database for that phase.

units('mm');

//// PARAMS ////

// The components of MAKE_DATABASE (snapshot 2026-12-01.3). A component added to the sheet is
// added here; one that is not in the run's make database is said in the run.
COMPONENTS = ['ground_screw_foundation', 'timber_frame_wall', 'timber_frame_wall_esb', 'timber_frame_wall_140', 'upper_floor', 'roof', 'truss',
    'facade', 'fixed_window', 'tilt_turn_window', 'roof_window', 'front_door', 'sliding_door', 'stair', 'toilet', 'bathroom_small',
    'bathroom_large', 'kitchen', 'electrical', 'heating', 'deck'];
// The phases of work, in the order they happen. Material is not a builder's to set here.
PHASES = ['preparation', 'assembly', 'installation', 'onsite', 'finishing'];

$PARAMS.define('COMPONENT', 'options', { label: 'Reference component', group: 'component', order: 0, default: 'timber_frame_wall', options: COMPONENTS });
PHASES.forEach((phase, i) => $PARAMS.define(phase.toUpperCase(), 'number', {
    label: `${phase[0].toUpperCase()}${phase.slice(1)} (hours, 0 = norm)`, group: 'your hours', units: 'h', order: i + 1,
    default: 0, minimum: 0, maximum: 500, multipleOf: 0.05,
}));

//// THE COMPONENT IN THE MAKE DATABASE ////

db = make.db();
spec = make.components().find(c => c.id === $COMPONENT);
if (!spec) { throw new Error(`builder_times: the make database ${db.version} has no component '${$COMPONENT}'`); }

num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
// the row of the sheet that introduces the component: its representative width, height and depth
head = db.table('components').find(row => row.component === $COMPONENT) ?? {};
size = spec.size || 1;
unit = spec.unit || 'pcs';
name = spec.info.name || $COMPONENT;

// the norm: per phase the hours and the cost (excl. margins) of the representative component
norm = Object.fromEntries(PHASES.map(phase => [phase, { hours: num(spec.hours[phase]), cost: num(spec.costs[phase]) }]));
material = num(spec.costs.material);
rate = num(db.setting('settings.rate_labor'));
margin = {
    material: 1 + num(db.setting('outputs.margins.material') ?? db.setting('settings.margin_material')) / 100,
    labor: 1 + num(db.setting('outputs.margins.labor') ?? db.setting('settings.margin_labor')) / 100,
};

//// THE BUILDER'S HOURS ////

own = { preparation: $PREPARATION, assembly: $ASSEMBLY, installation: $INSTALLATION, onsite: $ONSITE, finishing: $FINISHING };
round = (v, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits;

times = PHASES.map(phase =>
{
    const n = norm[phase];
    const hours = own[phase] > 0 ? own[phase] : n.hours;
    // the builder's hours at the make database's cost per hour of this phase, else the labour rate
    const cost = n.hours > 0 ? n.cost * hours / n.hours : hours * rate;
    return { phase, hours: round(hours, 4), 'norm hours': round(n.hours, 4), cost: round(cost), 'norm cost': round(n.cost), own: own[phase] > 0 };
});

hours = times.reduce((sum, row) => sum + row.hours, 0);
normHours = times.reduce((sum, row) => sum + row['norm hours'], 0);
price = (material * margin.material + times.reduce((sum, row) => sum + row.cost, 0) * margin.labor) / size;
normPrice = (material * margin.material + times.reduce((sum, row) => sum + row['norm cost'], 0) * margin.labor) / size;

calc.table('times', times);

//// THE REFERENCE COMPONENT, AS A MASS ////

w = num(head['representative width (mm)']) || 1000;
h = num(head['representative height (mm)']) || 1000;
d = num(head['representative depth (mm)']) || 200;
box(w, d, h).move(w / 2, d / 2, h / 2).name($COMPONENT).color('orange');

//// WHAT THE BUILDER SEES ////

calc.metric('production_time', round(hours), { label: `Your hours (${name})`, unit: 'h' });
calc.metric('size', round(normHours), { label: 'Norm hours', unit: 'h' });
calc.metric('price', round(price), { label: `Your price per ${unit}`, pre: '€' });
calc.metric('price_est', round(normPrice), { label: `Norm price per ${unit}`, pre: '€' });

// builder
// A builder's own prices: their hourly rate, margins and surcharges, and how fast they work per
// phase against the norm times of the make database. They publish them as a record in the
// dataset '<author>/builders', one per builder; an offer prices with them:
//
//     make.pricing().with('archiyou/builders', { owner: 'vera' })
//
// Published with a fulfillment of the type Record (dataset 'builders', no key), its outputs the
// tables `settings` and `operations`. What is left at the default is not in the record: the
// make database's (make.settings()) then holds.
//
// The builder sees what their numbers make of a reference element: a timber frame wall (the
// timberwall component, its esb preset) as it was published.

units('mm');

//// THE DEFAULTS ////

defaults = make.settings();
db = make.db();
PHASES = ['onsite', 'preparation', 'assembly', 'installation', 'finishing'];

//// PARAMS ////

$PARAMS.define('RATE', 'number', { label: `Hourly rate (${defaults.currency}, excl. VAT)`, group: 'rate', order: 0,
    default: defaults.rate, minimum: 0, maximum: 250, multipleOf: 0.5 });
[['MARGIN_MATERIAL', 'Margin on material', defaults.margins.material], ['MARGIN_LABOR', 'Margin on labour', defaults.margins.labor],
    ['MARGIN_GENERAL', 'Margin on both', defaults.margins.general]]
    .forEach(([name, label, value], i) => $PARAMS.define(name, 'number', { label: `${label} (%)`, group: 'margins', order: i,
        default: value, minimum: 0, maximum: 100, multipleOf: 0.5 }));
Object.entries(defaults.surcharges).forEach(([key, value], i) => $PARAMS.define(`SURCHARGE_${key.toUpperCase()}`, 'number', {
    label: `${key[0].toUpperCase()}${key.slice(1)} (% of the subtotal)`, group: 'surcharges', order: i,
    default: value, minimum: 0, maximum: 100, multipleOf: 0.5 }));
// how fast: 100 % is the norm time of the make database, 120 % takes a fifth longer
PHASES.forEach((phase, i) => $PARAMS.define(`TIME_${phase.toUpperCase()}`, 'number', {
    label: `${phase[0].toUpperCase()}${phase.slice(1)}: time against the norm (%)`, group: 'times', order: i,
    default: 100, minimum: 25, maximum: 400, multipleOf: 5 }));

//// WHAT THE BUILDER PUBLISHES ////

own = {
    rate: $RATE,
    margins: { material: $MARGIN_MATERIAL, labor: $MARGIN_LABOR, general: $MARGIN_GENERAL },
    surcharges: { overhead: $SURCHARGE_OVERHEAD, profit: $SURCHARGE_PROFIT, project: $SURCHARGE_PROJECT, risk: $SURCHARGE_RISK, site: $SURCHARGE_SITE },
};
// only what differs from the defaults
settingsRows = [
    ['rate', own.rate, defaults.rate],
    ...Object.entries(own.margins).map(([k, v]) => [`margins.${k}`, v, defaults.margins[k]]),
    ...Object.entries(own.surcharges).map(([k, v]) => [`surcharges.${k}`, v, defaults.surcharges[k]]),
].filter(([, v, d]) => v !== d).map(([setting, value]) => ({ setting, value }));

speed = { onsite: $TIME_ONSITE / 100, preparation: $TIME_PREPARATION / 100, assembly: $TIME_ASSEMBLY / 100, installation: $TIME_INSTALLATION / 100, finishing: $TIME_FINISHING / 100 };
operationRows = db.table('operations')
    .filter(op => speed[op.phase] !== undefined && speed[op.phase] !== 1)
    .map(op => ({ operation: op.name, phase: op.phase, time: Math.round(Number(op['time (seconds)']) * speed[op.phase]) }));

calc.table('settings', settingsRows.length ? settingsRows : [{ setting: '', value: '' }]);
calc.table('operations', operationRows.length ? operationRows : [{ operation: '', phase: '', time: '' }]);

//// WHAT THAT MAKES OF A REFERENCE WALL ////

wall = $component('timberwall').preset('esb').parts();
mine = make.pricing().with({ label: 'you', settings: { rate: own.rate, margins: own.margins, surcharges: own.surcharges }, operations: operationRows });
area = wall.info().measures.area;
round = (v, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits;
norm = wall.cost();
yours = wall.cost(mine);

layer('reference');
wallShape = box(wall.info().measures.length * 1000, wall.info().measures.thickness * 1000, wall.info().measures.height * 1000).color('orange').name('reference wall');

calc.metric('price', round(yours.excl_vat / area), { label: 'Your price per m2 of wall, excl. VAT', pre: defaults.currency === 'EUR' ? '€' : defaults.currency });
calc.metric('price_norm', round(norm.excl_vat / area), { label: 'Norm price per m2 of wall, excl. VAT', pre: defaults.currency === 'EUR' ? '€' : defaults.currency });
calc.metric('hours', round(wall.hours(mine), 1), { label: `Your hours for ${round(area, 1)} m2 of wall`, unit: 'h' });
calc.metric('hours_norm', round(wall.hours(), 1), { label: 'Norm hours', unit: 'h' });

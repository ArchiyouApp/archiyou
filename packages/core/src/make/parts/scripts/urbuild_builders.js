// urbuild_builders
// The builders' dashboard of URBUILD: what one component of an URHOUSE (ur_house_sketch) costs,
// with one builder's prices.
//
//  - Component: walls, roof (both by the preset asked: its insulation), foundation or upper floor, the element
//    its script published. Its material (excl. margins) and its hours per phase start at
//    URBUILD's, from the make database; change them to price the component your way. Choosing
//    another component (or insulation) puts URBUILD's back.
//  - Builder: URBUILD (make.settings()), a builder who published their prices (the dataset
//    archiyou/builders), or 'Own prices': an hourly rate, margins and surcharges entered here.
//  - The metrics: the component's price excl. VAT in whole euros, in total and per m2 (wall:price,
//    wall:price/m2), its time in total (wall:time) and its hours per phase.
//  - The tables 'material cost' (a line per product) and 'labour cost' (a line per operation), each
//    cost excl. margins and price incl. them; and 'total', down to the price incl. VAT.
//  - Downloads: the pipeline 'overview' makes the tables component, details, prices, builders
//    and pricing, each as xlsx or html (overview/tables/<name>/xlsx).
//
// With 'Own prices' the speed per phase is the hours given on the component against URBUILD's,
// as a factor: it holds for every other part in the overview too.
//
// Replaces the scripts builder and builder_prices.

units('mm');

//// THE DEFAULTS ////

defaults = make.settings();
CURRENCY = defaults.currency === 'EUR' ? '€' : defaults.currency;
PHASES = ['onsite', 'preparation', 'assembly', 'installation', 'finishing'];

URBUILD = 'URBUILD';
OWN = 'Own prices';
// the builders who published their prices: a record each (the newest one per builder)
publishedBuilders = $records('archiyou/builders').toData();
BUILDERS = [...new Set(publishedBuilders.map(row => row.owner))].filter(owner => owner && owner !== URBUILD && owner !== OWN);

// the insulation levels of ur_house_sketch, with the preset of the walls and the roof
INSULATION_PRESETS = { 'None': 'none', 'Light (Rc 3)': 'rc3', 'Medium (Rc 5/6)': 'rc5', 'Heavy (Rc 8)': 'rc8' };
COMPONENTS = ['Walls', 'Roof', 'Foundation', 'Upper floor'];
INSULATED = ['Walls', 'Roof'];

round = (v, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits;
capital = (word) => `${word[0].toUpperCase()}${word.slice(1)}`;

/** The parts of a component as its script published them; the walls and the roof by a preset */
function partsOf(component, preset)
{
    if (component === 'Walls') { return $component('timberwall').preset(preset).parts(); }
    if (component === 'Roof') { return $component('ur_roof').preset(preset).parts(); }
    if (component === 'Foundation') { return $component('ur_floor_foundation').parts(); }
    return $component('ur_floor').parts();
}

/** Material (excl. margins) and paid hours per phase of parts, by a pricing */
function workOf(parts, prices)
{
    const c = parts.cost(prices);
    const rate = prices.settings().rate;
    const phases = Object.keys(c.phases).filter(phase => phase !== 'material');
    return { material: c.material, hours: Object.fromEntries(phases.map(phase => [phase, rate ? c.phases[phase] / rate : 0])) };
}

//// PARAMS: THE COMPONENT ////

$PARAMS.define('SHOW', 'options', { label: 'Component', group: 'component', order: 0, default: 'Walls', options: COMPONENTS });
$PARAMS.define('PRESET', 'options', { label: 'Preset', group: 'component', order: 1, default: 'Medium (Rc 5/6)',
    options: Object.keys(INSULATION_PRESETS) });
$PARAMS.PRESET.visibleIf(INSULATED.includes($SHOW));

COMPONENT_PRESET = INSULATED.includes($SHOW) ? (INSULATION_PRESETS[$PRESET] ?? 'rc5') : '';
PARTS = partsOf($SHOW, COMPONENT_PRESET);
MEASURES = PARTS.info().measures;
AREA = MEASURES.area;
norm = make.pricing();
NORM = workOf(PARTS, norm);
normHours = (phase) => NORM.hours[phase] ?? 0;

// what the component takes, URBUILD's to start with: for the element as published
$PARAMS.define('MATERIAL', 'number', { label: `Material, excl. margins (${defaults.currency}, element of ${round(AREA)} m2)`, group: 'component', order: 2,
    default: round(NORM.material), minimum: 0, maximum: 100000, multipleOf: 0.01 });
PHASES.forEach((phase, i) =>
{
    $PARAMS.define(`HOURS_${phase.toUpperCase()}`, 'number', { label: capital(phase), units: 'h', group: 'component', order: 3 + i,
        default: round(normHours(phase)), minimum: 0, maximum: 1000, multipleOf: 0.01 });
});
// which component and insulation the values above are for: another one starts at URBUILD's again
$PARAMS.define('PRICED_FOR', 'text', { label: 'Priced for', group: 'component', order: 99, default: '' });
$PARAMS.PRICED_FOR.hide();
PRICED_FOR = [$SHOW, COMPONENT_PRESET].filter(Boolean).join(' ');
if ($PRICED_FOR !== PRICED_FOR)
{
    $PARAMS.MATERIAL.set(round(NORM.material), { rerun: false });
    PHASES.forEach(phase => $PARAMS[`HOURS_${phase.toUpperCase()}`].set(round(normHours(phase)), { rerun: false }));
    $PARAMS.PRICED_FOR.set(PRICED_FOR, { rerun: false });
}
GIVEN = { material: $MATERIAL, hours: { onsite: $HOURS_ONSITE, preparation: $HOURS_PREPARATION, assembly: $HOURS_ASSEMBLY, installation: $HOURS_INSTALLATION, finishing: $HOURS_FINISHING } };

//// PARAMS: THE BUILDER ////

$PARAMS.define('BUILDER', 'options', { label: 'Builder', group: 'builder', order: 0, default: URBUILD, options: [URBUILD, ...BUILDERS, OWN] });
// a builder's own prices: shown with 'Own prices'
$PARAMS.define('RATE', 'number', { label: `Hourly rate (${defaults.currency}, excl. VAT)`, group: 'builder', order: 1,
    default: defaults.rate, minimum: 0, maximum: 250, multipleOf: 0.5 });
OWN_PARAMS = ['RATE'];
[['MARGIN_MATERIAL', 'Margin on material', defaults.margins.material], ['MARGIN_LABOR', 'Margin on labour', defaults.margins.labor],
    ['MARGIN_GENERAL', 'Margin on both', defaults.margins.general]]
    .forEach(([name, label, value], i) =>
    {
        $PARAMS.define(name, 'number', { label: `${label} (%)`, group: 'builder', order: 2 + i, default: value, minimum: 0, maximum: 100, multipleOf: 0.5 });
        OWN_PARAMS.push(name);
    });
Object.entries(defaults.surcharges).forEach(([key, value], i) =>
{
    $PARAMS.define(`SURCHARGE_${key.toUpperCase()}`, 'number', { label: `${capital(key)} (% of the subtotal)`,
        group: 'own surcharges', order: i, default: value, minimum: 0, maximum: 100, multipleOf: 0.5 });
    OWN_PARAMS.push(`SURCHARGE_${key.toUpperCase()}`);
});
OWN_PARAMS.forEach(name => $PARAMS[name].visibleIf($BUILDER === OWN));

//// THE BUILDER'S OWN PRICES ////

own = {
    rate: $RATE,
    margins: { material: $MARGIN_MATERIAL, labor: $MARGIN_LABOR, general: $MARGIN_GENERAL },
    surcharges: { overhead: $SURCHARGE_OVERHEAD, profit: $SURCHARGE_PROFIT, project: $SURCHARGE_PROJECT, risk: $SURCHARGE_RISK, site: $SURCHARGE_SITE },
};
// the speed per phase: the hours given against URBUILD's on this component, as a factor (1 for a
// phase without work on it)
phaseRows = PHASES.map(phase => ({ phase, factor: normHours(phase) > 0 ? round(GIVEN.hours[phase] / normHours(phase), 4) : 1 }));


//// THE PRICES: URBUILD'S, AND THE BUILDER'S OVER THEM ////

/** What a builder lays over URBUILD's prices: their record, the own prices, or nothing (URBUILD) */
function layerOf(builder, records, ownLayer)
{
    if (builder === OWN) { return ownLayer; }
    return records.find(row => row.owner === builder) ?? null;
}
ownLayer = { label: OWN.toLowerCase(), settings: { rate: own.rate, margins: own.margins, surcharges: own.surcharges }, phases: phaseRows };
builderLayer = layerOf($BUILDER, publishedBuilders, ownLayer);
pricing = builderLayer ? make.pricing(builderLayer) : norm;

/** The component's price from its material and hours (URBUILD's speed), by a pricing: a published
 *  builder works at their own speed per phase (their hours on these parts against URBUILD's); the
 *  own prices at the hours given */
function componentPrice(given, prices, speedOf)
{
    const s = prices.settings();
    const hours = Object.fromEntries(Object.entries(given.hours).map(([phase, h]) => [phase, h * speedOf(phase)]));
    const labor = Object.values(hours).reduce((sum, h) => sum + h, 0) * s.rate;
    const general = 1 + s.margins.general / 100;
    const subtotal = given.material * (1 + s.margins.material / 100) * general + labor * (1 + s.margins.labor / 100) * general;
    const excl_vat = subtotal * (1 + Object.values(s.surcharges).reduce((sum, perc) => sum + perc, 0) / 100);
    return { material: given.material, hours, labor, subtotal, excl_vat, total: excl_vat * (1 + s.vat / 100) };
}

/** A published builder's speed on a phase of these parts, against URBUILD's */
function speedOf(parts, prices, builder)
{
    if (!builder || builder === OWN) { return () => 1; }
    const theirs = workOf(parts, prices).hours;
    return (phase) => normHours(phase) > 0 ? (theirs[phase] ?? 0) / normHours(phase) : 1;
}

// the phases the make database has besides these (none, today) stay at URBUILD's hours
EXTRA = Object.fromEntries(Object.entries(NORM.hours).filter(([phase]) => !PHASES.includes(phase)));
given = { material: GIVEN.material, hours: { ...EXTRA, ...GIVEN.hours } };
SPEED = speedOf(PARTS, pricing, builderLayer ? $BUILDER : null);
price = componentPrice(given, pricing, SPEED);
priceUrbuild = componentPrice({ material: NORM.material, hours: NORM.hours }, norm, () => 1);

//// THE CALCULATION: MATERIAL, LABOUR, AND THE TOTAL ////

/** The component's lines as the make database has them (URBUILD's quantities and norm times),
 *  priced like componentPrice(): the material given spread over the products by their cost, the
 *  hours given of each phase (at the builder's speed) over its operations by their hours, at the
 *  builder's rate and margins. So the lines add up to the price of the metrics.
 *  A line's kind and phase are words in the user's language: its phase is found instead by a
 *  pricing that slows every phase by another power of ten */
function calculationRows(parts, prices, given, speed)
{
    const s = prices.settings();
    const general = 1 + s.margins.general / 100;
    const onMaterial = (1 + s.margins.material / 100) * general;
    const onLabor = (1 + s.margins.labor / 100) * general;
    // prices() leaves its table in the run: moved onto 'material cost', which is then filled
    const linesOf = (p) =>
    {
        const table = parts.prices(p);
        calc.db.renameTable(table, MATERIAL_COST);
        return table.toData();
    };
    const lines = linesOf(norm);
    const probe = linesOf(make.pricing({ label: 'phases', phases: PHASES.map((phase, i) => ({ phase, factor: 10 ** (i + 1) })) }));
    const costColumn = Object.keys(lines[0] ?? {}).find(column => column.startsWith('cost')) ?? 'cost';
    const sorted = lines.map((line, i) =>
    {
        const slow = probe[i]?.hours ?? 0;
        const step = slow > 0 && line.hours > 0 ? Math.round(Math.log10(slow / line.hours)) : 0;
        const phase = step >= 1 && step <= PHASES.length ? PHASES[step - 1] : null;
        // the hours more precisely: the slowed ones, back by their factor
        return { line, work: slow > 0 || line.hours > 0, phase, hours: phase ? slow / 10 ** step : line.hours };
    });
    const materialTotal = sorted.filter(l => !l.work).reduce((sum, l) => sum + (l.line[costColumn] || 0), 0);
    const phaseTotal = (phase) => sorted.filter(l => l.phase === phase).reduce((sum, l) => sum + l.hours, 0);
    return sorted.map(({ line, work, phase, hours }) =>
    {
        const h = !work ? 0 : (phase ? (phaseTotal(phase) > 0 ? hours / phaseTotal(phase) * (given.hours[phase] ?? 0) * speed(phase) : 0) : hours);
        const cost = work ? h * s.rate : (materialTotal > 0 ? (line[costColumn] || 0) / materialTotal * given.material : 0);
        // where the numbers come from: the hours and the material as given, or the make database's
        const asGiven = (value, norm) => Math.abs(value - norm) > 0.005;
        const time = !phase ? 'catalog'
            : asGiven(given.hours[phase] ?? 0, normHours(phase)) ? 'as given'
            : Math.abs(speed(phase) - 1) > 0.0005 ? `${prices.sourceOf('rate')}'s speed` : 'catalog';
        const source = work
            ? `time: ${time}, rate: ${prices.sourceOf('rate')}`
            : `${line.source}${asGiven(given.material, NORM.material) ? ', scaled to the material given' : ''}`;
        return { work, id: line.id, phase: line.phase, quantity: line.quantity, unit: line.unit, hours: round(h),
            cost: round(cost), price: round(cost * (work ? onLabor : onMaterial)), source };
    });
}

MATERIAL_COST = 'material cost';
LABOR_COST = 'labour cost';
LINES = calculationRows(PARTS, pricing, given, SPEED);
// the material: a line per product, its cost excl. margins and its price incl. them
MATERIAL_TABLE = calc.table(MATERIAL_COST, LINES.filter(l => !l.work).map(l => ({ product: l.id, quantity: l.quantity, unit: l.unit, cost: l.cost, price: l.price, source: l.source })),
    ['product', 'quantity', 'unit', 'cost', 'price', 'source'], { replace: true });
MATERIAL_TABLE.footer({ product: 'total', cost: 'sum', price: 'sum' }, { line: true, bold: true });
// the labour: a line per operation, its hours at the builder's rate; the hours per phase under it
LABOR_TABLE = calc.table(LABOR_COST, LINES.filter(l => l.work).map(l => ({ operation: l.id, phase: l.phase, quantity: l.quantity, unit: l.unit, hours: l.hours,
    rate: pricing.settings().rate, cost: l.cost, price: l.price, source: l.source })),
    ['operation', 'phase', 'quantity', 'unit', 'hours', 'rate', 'cost', 'price', 'source'], { replace: true });
LABOR_TABLE.footer({ operation: 'total', hours: 'sum', cost: 'sum', price: 'sum' }, { line: true, bold: true });

/** From material and labour to the price incl. VAT: a row each */
function totalRows(p, prices)
{
    const s = prices.settings();
    const row = (item, hours, cost, value) => ({ item, hours: hours === null ? null : round(hours), cost: cost === null ? null : round(cost), price: round(value) });
    const hours = Object.values(p.hours).reduce((sum, h) => sum + h, 0);
    return [
        row(`material (margin ${s.margins.material} %${s.margins.general ? ` + ${s.margins.general} %` : ''})`, null, p.material, p.subtotal - p.labor * (1 + s.margins.labor / 100) * (1 + s.margins.general / 100)),
        row(`labour (margin ${s.margins.labor} %${s.margins.general ? ` + ${s.margins.general} %` : ''})`, hours, p.labor, p.labor * (1 + s.margins.labor / 100) * (1 + s.margins.general / 100)),
        row('subtotal', hours, p.material + p.labor, p.subtotal),
        ...Object.entries(s.surcharges).map(([key, perc]) => row(`${key} ${perc} %`, null, null, p.subtotal * perc / 100)),
        row('excl. VAT', null, null, p.excl_vat),
        row(`VAT ${s.vat} %`, null, null, p.total - p.excl_vat),
        row('incl. VAT', null, null, p.total),
        row(`excl. VAT per m2 (${round(AREA)} m2)`, null, null, p.excl_vat / AREA),
    ];
}
calc.table('total', totalRows(price, pricing), ['item', 'hours', 'cost', 'price'], { replace: true });

//// METRICS: THE COMPONENT ////

NAME = `${$SHOW}${COMPONENT_PRESET ? ` (${$PRESET})` : ''}`;
// by the component's short name: wall:price, wall:price/m2 (a / in the name itself would split
// its output path)
SHORT = { 'Walls': 'wall', 'Roof': 'roof', 'Foundation': 'foundation', 'Upper floor': 'floor' }[$SHOW];
calc.metric(`${SHORT}:price`, Math.round(price.excl_vat), { label: `${SHORT}:price`, pre: CURRENCY });
calc.metric(`${SHORT}:price per m2`, Math.round(price.excl_vat / AREA), { label: `${SHORT}:price/m2`, pre: CURRENCY });
calc.metric(`${SHORT}:time`, round(Object.values(price.hours).reduce((sum, h) => sum + h, 0), 1), { label: `${SHORT}:time`, unit: 'h' });
PHASES.forEach(phase => calc.metric(`${phase} hours`, round(price.hours[phase], 1), { label: capital(phase), unit: 'h' }));

//// THE MODEL: THE COMPONENT ////

layer('shown');
if ($SHOW === 'Walls') { shown = $component('timberwall').preset(COMPONENT_PRESET).model(); }
else if ($SHOW === 'Roof') { shown = $component('ur_roof').preset(COMPONENT_PRESET).model(); }
else if ($SHOW === 'Foundation') { shown = $component('ur_floor_foundation').model(); }
else { shown = $component('ur_floor').model(); }

//// EVERY PART OF AN URHOUSE: FOR THE OVERVIEW ////

// the products, as ur_house_sketch counts them: windows by their area, the others by the piece
// or by the floor area
PRODUCTS = [
    { item: 'Window, fixed', per: 'm2', description: 'down to the floor, 1000 x 2400', rows: [{ product: 'window-fixed-1000x2400', pcs: 1 / 2.4, area: 1 }] },
    { item: 'Window, tilt and turn', per: 'm2', description: '1000 x 1400', rows: [{ product: 'window-tilt-turn-1000x1400', pcs: 1 / 1.4, area: 1 }] },
    { item: 'Front door', per: 'pcs', description: '1000 x 2100, complete', rows: [{ product: 'front-door-1000x2100-complete', pcs: 1 }] },
    { item: 'Lift-slide door', per: 'pcs', description: '2400 x 2300', rows: [{ product: 'lift-slide-door-2400x2300', pcs: 1 }] },
    { item: 'Stair', per: 'pcs', description: 'straight, to the upper floor', rows: [{ product: 'straight-stair', pcs: 1 }] },
    { item: 'Bathroom', per: 'pcs', description: 'basic, with toilet', rows: [{ product: 'bathroom-basic', pcs: 1 }] },
    { item: 'Kitchen', per: 'pcs', description: 'basic, without appliances', rows: [{ product: 'kitchen-basic', pcs: 1 }] },
    { item: 'Meter box', per: 'pcs', description: 'complete', rows: [{ product: 'meter-box-complete', pcs: 1 }] },
    { item: 'Electrical', per: 'm2 floor', description: 'basic, by the floor area (gross)', rows: [{ product: 'electrical-basic', area: 1 }] },
    { item: 'Plumbing', per: 'm2 floor', description: 'basic, by the floor area (gross)', rows: [{ product: 'plumbing-basic', area: 1 }] },
    { item: 'Heating and cooling', per: 'pcs', description: 'by air', rows: [{ product: 'air-heating-cooling-system', pcs: 1 }] },
    { item: 'Crane truck', per: 'day', description: 'the elements to the site and placed', rows: [{ product: 'crane-truck-day', pcs: 1 }] },
];
// the facade is no part in ur_house_sketch: a fixed price per m2 (material and labour, excl.
// margins), on which a builder's margins and surcharges come; its labour is no hours
FACADE = { item: 'Facade', per: 'm2', description: 'Larch cladding, battens, trims', material: 64.37 / 1.1, labor: 42.24 / 1.1, phase: 'installation' };

/** The facade's cost per m2 as cost() gives it, by a pricing's margins and surcharges */
function facadeCost(facade, prices)
{
    const s = prices.settings();
    const general = 1 + s.margins.general / 100;
    const subtotal = facade.material * (1 + s.margins.material / 100) * general + facade.labor * (1 + s.margins.labor / 100) * general;
    const excl_vat = subtotal * (1 + Object.values(s.surcharges).reduce((sum, perc) => sum + perc, 0) / 100);
    return { material: facade.material, labor: facade.labor, hours: 0, excl_vat, total: excl_vat * (1 + s.vat / 100) };
}

/** Every part of an URHOUSE with its parts and how many units they are: a component's parts are
 *  the element it was published at (so many m2), a product's one unit; the facade has none.
 *  The walls and the roof as insulated as asked */
function itemsOf(products, facade)
{
    const insulation = INSULATION_PRESETS[$PRESET] ?? 'rc5';
    return [
        ...COMPONENTS.map(component =>
        {
            const parts = partsOf(component, insulation);
            const m = parts.info().measures;
            return { item: component, per: 'm2', parts, preset: INSULATED.includes(component) ? insulation : '',
                description: `element of ${round(m.length)} x ${round(m.height)} m (${round(m.area)} m2) as published`, units: m.area };
        }),
        ...products.map(p => ({ ...p, preset: '', parts: make.parts(p.rows), units: 1 })),
        { ...facade, preset: '', parts: null, units: 1 },
    ];
}

/** What one unit of an item costs by a pricing: material, labour, hours, excl. and incl. VAT */
function unitCost(item, prices)
{
    if (!item.parts) { return facadeCost(item, prices); }
    const c = item.parts.cost(prices);
    const per = (v) => v / item.units;
    return { material: per(c.material), labor: per(c.labor), hours: per(item.parts.hours(prices)), excl_vat: per(c.excl_vat), total: per(c.total) };
}

//// THE OVERVIEW: TABLES TO DOWNLOAD ////

/** The component as priced: what was given (material, hours per phase) and what it comes to,
 *  beside URBUILD's */
function componentRows(mine, base)
{
    const row = (what, unit, value, urbuild) => ({ what, unit, [NAME]: round(value), [`${URBUILD}`]: round(urbuild) });
    return [
        row('material, excl. margins', CURRENCY, mine.material, base.material),
        ...PHASES.map(phase => row(phase, 'h', mine.hours[phase] ?? 0, base.hours[phase] ?? 0)),
        row('labour, excl. margins', CURRENCY, mine.labor, base.labor),
        row('subtotal, incl. margins', CURRENCY, mine.subtotal, base.subtotal),
        row('excl. VAT', CURRENCY, mine.excl_vat, base.excl_vat),
        row('incl. VAT', CURRENCY, mine.total, base.total),
        row('excl. VAT per m2', CURRENCY, mine.excl_vat / AREA, base.excl_vat / AREA),
    ];
}

/** The price per unit of every part of an URHOUSE: the builder's and URBUILD's, and the difference */
function pricesRows(items, prices, base, builder)
{
    return items.map(item =>
    {
        const mine = unitCost(item, prices);
        const theirs = unitCost(item, base);
        return {
            item: item.item, description: item.description, preset: item.preset, unit: item.per,
            material: round(mine.material), labor: round(mine.labor), hours: round(mine.hours, 2),
            'excl. VAT': round(mine.excl_vat), 'incl. VAT': round(mine.total),
            [`${URBUILD} excl. VAT`]: round(theirs.excl_vat),
            difference: theirs.excl_vat ? `${round((mine.excl_vat / theirs.excl_vat - 1) * 100, 1)} %` : '',
            builder,
        };
    });
}

/** A line per product and per operation of the component's parts (the element as published), by
 *  the builder's prices and the make database's quantities and norm times: excl. surcharges and VAT */
function detailRows(parts, prices)
{
    // prices() leaves its table in the run: moved onto 'details', which the overview then fills
    const lines = parts.prices(prices);
    calc.db.renameTable(lines, 'details');
    return lines.toData().map(line => ({ component: NAME, ...line }));
}

/** The price per unit excl. VAT of every part by every builder who published, URBUILD first */
function buildersRows(items, base, records, extra)
{
    const all = [[URBUILD, base], ...records.map(row => [row.owner, make.pricing(row)]), ...(extra ? [extra] : [])];
    return items.map(item => ({
        item: item.item, unit: item.per,
        ...Object.fromEntries(all.map(([name, prices]) => [name, round(unitCost(item, prices).excl_vat)])),
    }));
}

/** The settings the builder's prices reckon with, URBUILD's beside them, and where they came from */
function pricingRows(prices, base)
{
    const s = prices.settings();
    const b = base.settings();
    const row = (setting, value, urbuild) => ({ setting, value, [URBUILD]: urbuild, source: prices.sourceOf(setting) });
    return [
        row('currency', s.currency, b.currency),
        row('rate', s.rate, b.rate),
        ...Object.keys(s.margins).map(k => row(`margins.${k}`, s.margins[k], b.margins[k])),
        ...Object.keys(s.surcharges).map(k => row(`surcharges.${k}`, s.surcharges[k], b.surcharges[k])),
        row('vat', s.vat, b.vat),
    ];
}

$pipeline('overview', function()
{
    const builder = $BUILDER;
    const extra = builder === OWN ? [OWN, pricing] : null;
    const items = itemsOf(PRODUCTS, FACADE);
    const component = calc.table('component', componentRows(price, priceUrbuild));
    const details = calc.table('details', detailRows(PARTS, pricing), undefined, { replace: true });
    const prices = calc.table('prices', pricesRows(items, pricing, norm, builder));
    const builders = calc.table('builders', buildersRows(items, norm, publishedBuilders, extra));
    const settings = calc.table('pricing', pricingRows(pricing, norm));
    return { component, details, prices, builders, pricing: settings };
});

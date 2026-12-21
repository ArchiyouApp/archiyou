// urbuild_builders
// The builders' dashboard of URBUILD: what the parts of an URHOUSE (ur_house_sketch) cost with
// one builder's prices.
//
//  - Builder: URBUILD (the make database's own prices, with make.settings()), a builder who
//    published their prices (the dataset archiyou/builders), or 'Own prices': a builder's hourly
//    rate, margins, surcharges and speed per phase, entered here.
//  - The metrics: the price excl. VAT per unit of every part an URHOUSE is made of. The
//    components (foundation, walls, upper floor, roof) per m2 of the element their script
//    published (the walls and the roof as insulated as asked), the products per piece or per m2,
//    as ur_house_sketch counts them; and an example house, a preset of ur_house_sketch, whole.
//  - The model: one component at a time (Show), or the example house.
//  - Downloads: the pipeline 'overview' makes the tables prices, details, house, builders and
//    pricing, each as xlsx or html (overview/tables/<name>/xlsx).
//
// A builder publishes their own prices with a fulfillment of the type Record (dataset 'builders',
// no key) on the tables `settings` and `phases`, with Builder at 'Own prices'. A setting left at
// the default is not in the record: the make database's then holds, also when it changes later.
// The speed is a factor per phase, so it stays relative to the norm times when those change.
//
// The example house gets the builder's prices through the argument PRICING of ur_house_sketch's
// pipeline 'offer'. A version of ur_house_sketch without it prices the house at URBUILD's, and
// says so in the metric.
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

// the presets of ur_house_sketch, as its script has them; and its insulation levels with the preset
// of the walls and the roof
HOUSE_PRESETS = $component('ur_house_sketch').presets();
INSULATION_PRESETS = { 'None': 'none', 'Light (Rc 3)': 'rc3', 'Medium (Rc 5/6)': 'rc5', 'Heavy (Rc 8)': 'rc8' };

//// PARAMS ////

$PARAMS.define('BUILDER', 'options', { label: 'Builder', group: 'builder', order: 0, default: URBUILD, options: [URBUILD, ...BUILDERS, OWN] });
$PARAMS.define('SHOW', 'options', { label: 'Show', group: 'view', order: 0, default: 'Walls',
    options: ['Walls', 'Roof', 'Foundation', 'Upper floor', 'House'] });
$PARAMS.define('INSULATION', 'options', { label: 'Insulation of walls and roof', group: 'view', order: 1, default: 'Medium (Rc 5/6)',
    options: Object.keys(INSULATION_PRESETS) });
$PARAMS.define('HOUSE', 'options', { label: 'Example house (URHOUSE preset)', group: 'view', order: 2, default: HOUSE_PRESETS.includes('Starter') ? 'Starter' : HOUSE_PRESETS[0], options: HOUSE_PRESETS });

// a builder's own prices: shown with 'Own prices'
$PARAMS.define('RATE', 'number', { label: `Hourly rate (${defaults.currency}, excl. VAT)`, group: 'own prices', order: 0,
    default: defaults.rate, minimum: 0, maximum: 250, multipleOf: 0.5 });
OWN_PARAMS = ['RATE'];
[['MARGIN_MATERIAL', 'Margin on material', defaults.margins.material], ['MARGIN_LABOR', 'Margin on labour', defaults.margins.labor],
    ['MARGIN_GENERAL', 'Margin on both', defaults.margins.general]]
    .forEach(([name, label, value], i) =>
    {
        $PARAMS.define(name, 'number', { label: `${label} (%)`, group: 'own margins', order: i, default: value, minimum: 0, maximum: 100, multipleOf: 0.5 });
        OWN_PARAMS.push(name);
    });
Object.entries(defaults.surcharges).forEach(([key, value], i) =>
{
    $PARAMS.define(`SURCHARGE_${key.toUpperCase()}`, 'number', { label: `${key[0].toUpperCase()}${key.slice(1)} (% of the subtotal)`,
        group: 'own surcharges', order: i, default: value, minimum: 0, maximum: 100, multipleOf: 0.5 });
    OWN_PARAMS.push(`SURCHARGE_${key.toUpperCase()}`);
});
// how fast: 100 % is the norm time of the make database, 120 % takes a fifth longer
PHASES.forEach((phase, i) =>
{
    $PARAMS.define(`TIME_${phase.toUpperCase()}`, 'number', { label: `${phase[0].toUpperCase()}${phase.slice(1)}: time against the norm (%)`,
        group: 'own times', order: i, default: 100, minimum: 25, maximum: 400, multipleOf: 5 });
    OWN_PARAMS.push(`TIME_${phase.toUpperCase()}`);
});
OWN_PARAMS.forEach(name => $PARAMS[name].visibleIf($BUILDER === OWN));

//// THE BUILDER'S OWN PRICES: WHAT THEY PUBLISH ////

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
// the time against the norm per phase, as a factor: every phase, so the table is never empty
speed = { onsite: $TIME_ONSITE, preparation: $TIME_PREPARATION, assembly: $TIME_ASSEMBLY, installation: $TIME_INSTALLATION, finishing: $TIME_FINISHING };
phaseRows = PHASES.map(phase => ({ phase, factor: speed[phase] / 100 }));

calc.table('settings', settingsRows.length ? settingsRows : [{ setting: '', value: '' }]);
calc.table('phases', phaseRows);

//// THE PRICES: URBUILD'S, AND THE BUILDER'S OVER THEM ////

/** What a builder lays over URBUILD's prices: their record, the own prices, or nothing (URBUILD) */
function layerOf(builder, records, ownLayer)
{
    if (builder === OWN) { return ownLayer; }
    return records.find(row => row.owner === builder) ?? null;
}
ownLayer = { label: OWN.toLowerCase(), settings: { rate: own.rate, margins: own.margins, surcharges: own.surcharges }, phases: phaseRows };
builderLayer = layerOf($BUILDER, publishedBuilders, ownLayer);
norm = make.pricing();
pricing = builderLayer ? make.pricing(builderLayer) : norm;

//// WHAT AN URHOUSE IS MADE OF ////

WALL_PRESET = INSULATION_PRESETS[$INSULATION] ?? 'rc5';
// the components: their parts as their scripts published them, for the element they were made
// at; priced per m2 of it. Upper floor: on a house of two storeys
COMPONENTS = [
    { item: 'Foundation', per: 'm2', parts: $component('ur_floor_foundation').parts(), preset: '' },
    { item: 'Walls', per: 'm2', parts: $component('timberwall').preset(WALL_PRESET).parts(), preset: WALL_PRESET },
    { item: 'Upper floor', per: 'm2', parts: $component('ur_floor').parts(), preset: '' },
    { item: 'Roof', per: 'm2', parts: $component('ur_roof').preset(WALL_PRESET).parts(), preset: WALL_PRESET },
];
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

round = (v, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits;

/** The facade's cost per m2 as cost() gives it, by a pricing's margins and surcharges */
function facadeCost(facade, prices)
{
    const s = prices.settings();
    const general = 1 + s.margins.general / 100;
    const subtotal = facade.material * (1 + s.margins.material / 100) * general + facade.labor * (1 + s.margins.labor / 100) * general;
    const excl_vat = subtotal * (1 + Object.values(s.surcharges).reduce((sum, perc) => sum + perc, 0) / 100);
    return { material: facade.material, labor: facade.labor, hours: 0, excl_vat, total: excl_vat * (1 + s.vat / 100) };
}

/** Every item of the house with its parts and how many units they are: a component's parts are
 *  the element it was published at (so many m2), a product's one unit; the facade has none */
function itemsOf(components, products, facade)
{
    return [
        ...components.map(c =>
        {
            const m = c.parts.info().measures;
            return { ...c, description: `element of ${round(m.length)} x ${round(m.height)} m (${round(m.area)} m2) as published`, units: m.area };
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

ITEMS = itemsOf(COMPONENTS, PRODUCTS, FACADE);

//// THE EXAMPLE HOUSE ////

/** The offer of ur_house_sketch's preset by a layer of prices (null: URBUILD's): its rows, its
 *  vars (margins, surcharges, VAT, the floor area) and its totals; `priced` says by whom, as
 *  the house had them (URBUILD when ur_house_sketch takes no PRICING yet). */
function houseOffer(preset, layer)
{
    const offerOf = (args) =>
    {
        const tables = $component('ur_house_sketch').preset(preset).pipeline('offer', args).get('offer/tables');
        const name = tables.tables().find(n => /offer/.test(n));
        if (!name) { throw new Error(`ur_house_sketch made no offer table (tables: ${tables.tables().join(', ')})`); }
        return tables.table(name);
    };
    let table = null;
    let priced = layer ? 'builder' : URBUILD;
    if (layer)
    {
        try { table = offerOf({ PRICING: JSON.stringify(layer) }); }
        catch (e)
        {
            if (!/no argument PRICING/.test(String(e?.message ?? e))) { throw e; }
            print(`The example house is at URBUILD's prices: this version of ur_house_sketch takes no PRICING in its pipeline 'offer'`);
            priced = URBUILD;
        }
    }
    table = table ?? offerOf({});
    const vars = table.vars();
    const price = table.columns().find(column => column.startsWith('price'));
    const subtotal = table.toData().reduce((sum, row) => sum + (Number(row[price]) || 0), 0);
    const excl_vat = subtotal * (1 + Object.values(vars.surcharges ?? {}).reduce((sum, perc) => sum + perc, 0) / 100);
    const total = excl_vat * (1 + (vars.vat ?? 0) / 100);
    return { table, price, area: vars.area, subtotal, excl_vat, total, priced };
}

house = houseOffer($HOUSE, builderLayer);

//// METRICS ////

// a price excl. VAT per unit of every item, with the builder's prices; then the example house incl. VAT
ITEMS.forEach(item =>
{
    const cost = unitCost(item, pricing);
    calc.metric(item.item, round(cost.excl_vat), { label: `${item.item}${item.preset ? ` (${$INSULATION})` : ''}, per ${item.per} excl. VAT`, pre: CURRENCY });
});
houseBy = house.priced === URBUILD ? `${URBUILD}'s prices` : ($BUILDER === OWN ? 'your own prices' : `${$BUILDER}'s prices`);
calc.metric('house', Math.round(house.total), { label: `${$HOUSE} (${house.area} m2), incl. VAT, at ${houseBy}`, pre: CURRENCY, icon: 'house' });
calc.metric('house per m2', Math.round(house.total / house.area), { label: `${$HOUSE} per m2 floor area (net), incl. VAT`, pre: CURRENCY });

//// THE MODEL: ONE COMPONENT, OR THE EXAMPLE HOUSE ////

layer('shown');
if ($SHOW === 'Walls') { shown = $component('timberwall').preset(WALL_PRESET).model(); }
else if ($SHOW === 'Roof') { shown = $component('ur_roof').preset(WALL_PRESET).model(); }
else if ($SHOW === 'Foundation') { shown = $component('ur_floor_foundation').model(); }
else if ($SHOW === 'Upper floor') { shown = $component('ur_floor').model(); }
else { shown = $component('ur_house_sketch').preset($HOUSE).model(); }

//// THE OVERVIEW: TABLES TO DOWNLOAD ////

/** The price per unit of every item: the builder's and URBUILD's, and the difference */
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

/** A line per product and per operation of every item (a component: the element as published,
 *  `units` m2 of it), by the builder's prices: excl. surcharges and VAT */
function detailRows(items, prices)
{
    return items.flatMap(item =>
    {
        const head = { item: item.item, 'for': `${round(item.units)} ${item.per}` };
        if (!item.parts)
        {
            // as prices() has its lines: the cost excl. margins, the price incl. margins
            const s = prices.settings();
            const general = 1 + s.margins.general / 100;
            const line = (kind, phase, cost, margin) => ({ ...head, kind, id: 'facade', phase, quantity: 1, unit: item.per, hours: 0,
                [`cost (${s.currency})`]: round(cost), [`price (${s.currency})`]: round(cost * (1 + margin / 100) * general), source: 'ur_house_sketch (fixed price per m2)' });
            return [line('product', 'material', item.material, s.margins.material), line('operation', item.phase, item.labor, s.margins.labor)];
        }
        // prices() leaves its table in the run: moved onto 'details', which the overview then fills
        const lines = item.parts.prices(prices);
        calc.db.renameTable(lines, 'details');
        return lines.toData().map(line => ({ ...head, ...line }));
    });
}

/** The house offer of ur_house_sketch (a table of its run) as a table of this one, by `name`:
 *  its rows and the footers of the offer itself (subtotal to price per m2; not the added costs
 *  of its budget, the footers with a group), numbers rounded to cents. Its number formats stay
 *  behind: a text in a number column ('DIY') would not go to xlsx */
function copyOf(name, source)
{
    const cents = (v) => typeof v === 'number' ? round(v) : v;
    const rows = source.toData().map(row => Object.fromEntries(Object.entries(row).map(([column, v]) => [column, cents(v)])));
    const table = calc.table(name, rows, source.columns(), { replace: true });
    source.computeFooterRows().filter(f => !f.values.group).forEach(f => table.footer(
        Object.fromEntries(Object.entries(f.values).filter(([, v]) => v !== '' && v !== null && v !== undefined).map(([column, v]) => [column, () => cents(v)])),
        { line: f.line !== false, bold: f.bold !== false }));
    return table;
}

/** The price per unit excl. VAT of every item by every builder who published, URBUILD first */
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
    const prices = calc.table('prices', pricesRows(ITEMS, pricing, norm, builder));
    const details = calc.table('details', detailRows(ITEMS, pricing), undefined, { replace: true });
    const builders = calc.table('builders', buildersRows(ITEMS, norm, publishedBuilders, extra));
    const settings = calc.table('pricing', pricingRows(pricing, norm));
    return { prices, details, house: copyOf('house', house.table), builders, pricing: settings };
});

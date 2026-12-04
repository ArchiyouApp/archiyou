// builder_prices
// The builders side by side: what each one's published prices (the builder configurator, dataset
// '<author>/builders') make of a reference element, against the make database's own. Reads and
// never writes; publish it with a fulfillment of the type Record on the table `builder_prices`
// to keep a run of it.
//
// The reference: the timberwall component as its esb preset published it (a wall of about 8 m2).

DATASET = 'archiyou/builders';

round = (v, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits;

wall = $component('timberwall').preset('esb').parts();
area = wall.info().measures.area;

// every builder who published, and the make database's own prices as the first row
builders = [...new Set(calc.records(DATASET).toData().map(row => row.owner))];
pricings = [['norm', make.pricing()], ...builders.map(owner => [owner, make.pricing().with(DATASET, { owner })])];

rows = pricings.map(([builder, pricing]) =>
{
    const cost = wall.cost(pricing);
    return {
        builder,
        rate: pricing.settings().rate,
        hours: round(wall.hours(pricing), 1),
        material: round(cost.material),
        labor: round(cost.labor),
        'excl. VAT': round(cost.excl_vat),
        'per m2 excl. VAT': round(cost.excl_vat / area),
        'incl. VAT': round(cost.total),
    };
});

calc.table('builder_prices', rows);
calc.metric('builders', builders.length, { label: 'Builders' });

// builder_prices
// The keeper's pipeline over what builders published with builder_times: reads the dataset
// '<author>/builder_times' and makes two tables of it.
//
//   builder_prices    one row per builder and component: their hours and labour cost against the norm
//   component_times   one row per component: how many builders, and the spread of their hours
//
// A run reads and never writes. To keep the result, publish this script with a fulfillment of
// the type Record on the table `builder_prices` (dataset 'builder_prices', public), and publish
// a run of it: the Publish button in the editor, or from the command line
//
//   archiyou run builder_prices.json --api <server> --publish prices:public
//
// It reads what its reader may see: as the dataset's author, the records shared with the author too.

DATASET = 'urbuild/builder_times';

round = (v, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits;
num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
sum = (rows, column) => rows.reduce((total, row) => total + num(row[column]), 0);
// rows by the value of a column, in the order the values first come
by = (rows, column) => rows.reduce((groups, row) => groups.set(row[column], [...(groups.get(row[column]) ?? []), row]), new Map());

//// THE BUILDERS' HOURS PER PHASE ////

times = calc.records(DATASET, { table: 'times' }).toData();

//// PER BUILDER AND COMPONENT ////

prices = [...by(times, 'owner')].flatMap(([builder, own]) => [...by(own, 'key')].map(([component, rows]) =>
{
    const hours = sum(rows, 'hours');
    const norm = sum(rows, 'norm hours');
    return {
        builder,
        component,
        hours: round(hours),
        'norm hours': round(norm),
        // 1.2: this builder takes a fifth longer than the norm
        factor: norm > 0 ? round(hours / norm, 3) : null,
        'labour cost': round(sum(rows, 'cost')),
        'norm labour cost': round(sum(rows, 'norm cost')),
        // the phases this builder set themselves; the others are the norm
        'own phases': rows.filter(row => row.own).map(row => row.phase).join(', '),
    };
}));

//// PER COMPONENT ////

components = [...by(prices, 'component')].map(([component, rows]) =>
{
    const hours = rows.map(row => row.hours);
    return {
        component,
        builders: rows.length,
        'norm hours': rows[0]['norm hours'],
        'lowest hours': Math.min(...hours),
        'mean hours': round(sum(rows, 'hours') / rows.length),
        'highest hours': Math.max(...hours),
    };
});

calc.table('builder_prices', prices);
calc.table('component_times', components);

calc.metric('builders', by(prices, 'builder').size, { label: 'Builders' });
calc.metric('records', prices.length, { label: 'Builders × components' });

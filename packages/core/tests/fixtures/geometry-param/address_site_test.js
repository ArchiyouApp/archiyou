// A search param: type an address, pick it, and the plot comes in with what may be built there
// without a permit and the buildings around it (vergunningvrij.org: CityJSON with 3D BAG roofs).
$PARAMS.define('SITE', 'search', {
    label: 'Address',
    suggest: { url: 'https://vergunningvrij.org/api/suggest?q={q}', items: 'suggestions', detail: 'context', pick: 'plot' },
    load: 'https://vergunningvrij.org/api/plot/{id}/cityjson',
    formats: ['cityjson'],
    lod: 2.2,
    default: { id: '0307010000479240', label: 'Engweg 78, 3828 CJ Hoogland' },
});

const site = $SITE;
const role = (r) => site.toArray().filter(s => s.metadata?.role === r);
const colors = {
    'plot': '#9bc27a',
    'neighbour-parcel': '#d8e6c8',
    'house': '#c9785c',
    'neighbour-building': '#cfcac2',
    'permit-free-extension': '#4f9bd9',
    'permit-free-outbuilding': '#4f9bd9',
    'example-outbuilding': '#e0a33a',
};
Object.entries(colors).forEach(([r, color]) => role(r).forEach(s => s.color(color)));

const plot = $PARAMS.SITE.info?.plot;
if (plot) print(`${plot.address}, ${plot.place}: ${plot.buildableM2} m² may still be built without a permit`);

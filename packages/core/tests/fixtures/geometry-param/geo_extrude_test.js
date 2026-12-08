// geo_extrude_test: a test of geometry params. Upload a GeoJSON site: it comes in at its real size
// (WGS84 degrees or a CRS in metres such as RD New), in mm, around the middle of the feature with
// role 'plot'. Footprints with a height are extruded by the reader (extrude: true: `height`, or
// 3D BAG's roof minus ground); shapes without one are extruded here by HEIGHT.

$PARAMS.define('SITE', 'geometry', { label: 'GeoJSON', formats: ['geojson'], maxBytes: 500_000, extrude: true });
$PARAMS.define('HEIGHT', 'number', { label: 'Height without a height property', min: 1000, max: 50000, step: 500, default: 6000, units: 'mm' });

const info = $PARAMS.SITE.info;

if ($SITE.isEmpty())
{
    print(info.errors.length ? `SITE refused: ${info.errors[0]}` : 'No GeoJSON yet: upload one in SITE');
    placeholder = box(10000, 10000, 100).name('placeholder');
}
else
{
    print(`SITE: ${info.shapes} shape(s), ${info.crs}, origin ${info.origin.slice(0, 2).join(', ')}`);
    print(`roles: ${Object.entries(info.roles).map(([role, n]) => `${role || 'none'} ${n}`).join(', ')}`);

    // what the reader left flat (no height): the plot, say
    flat = $SITE.toArray()
        .filter(shape => shape.isCurve() && shape.isClosed())
        .map(shape => shape.metadata.role === 'plot' ? shape.extrude(100) : shape.extrude($HEIGHT))
        .filter(volume => volume);

    print(`extruded here: ${flat.length} shape(s)`);
}

// geo_extrude_test: a test of geometry params. Upload a GeoJSON site: it comes in at its real size
// (WGS84 degrees or a CRS in metres such as RD New), in mm, around the middle of the feature with
// role 'plot'. Footprints with a height are extruded by the reader (extrude: true: `height`, or
// 3D BAG's roof minus ground); shapes without one are extruded here by HEIGHT.
// Upload a CityJSON (3D BAG, e.g. site-jordaan.city.jsonl) in SITE3D for the buildings with their
// real roofs, lined up with SITE: those then replace SITE's block extrusions.

$PARAMS.define('SITE', 'geometry', { label: 'GeoJSON', formats: ['geojson'], maxBytes: 500_000, extrude: true });
$PARAMS.define('SITE3D', 'geometry', { label: 'CityJSON (roofs)', formats: ['cityjson'], maxBytes: 1_000_000, origin: 'SITE', lod: 2.2, surfaces: true });
$PARAMS.define('HEIGHT', 'number', { label: 'Height without a height property', min: 1000, max: 50000, step: 500, default: 6000, units: 'mm' });

const info = $PARAMS.SITE.info;
const info3d = $PARAMS.SITE3D.info;

if ($SITE.isEmpty() && $SITE3D.isEmpty())
{
    print(info.errors.length ? `SITE refused: ${info.errors[0]}` : 'No GeoJSON yet: upload one in SITE');
    placeholder = box(10000, 10000, 100).name('placeholder');
}

if (!$SITE.isEmpty())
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

if (!$SITE3D.isEmpty())
{
    print(`SITE3D: ${info3d.shapes} shape(s) of ${Object.values(info3d.roles).reduce((a, b) => a + b, 0)} object(s), ${info3d.crs}, origin ${info3d.origin.slice(0, 2).join(', ')}`);
    info3d.warnings.forEach(w => print(`SITE3D: ${w}`));

    // the real roofs replace the block extrusions of the same buildings
    $SITE.toArray().filter(shape => shape.metadata.role === 'building').forEach(shape => shape.hide());
}
else if (info3d.errors.length)
{
    print(`SITE3D refused: ${info3d.errors[0]}`);
}

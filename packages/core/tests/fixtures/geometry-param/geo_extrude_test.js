// geo_extrude_test: a test of geometry params. Upload a GeoJSON and every shape in it is
// extruded: by its `height` property when it has one, else by HEIGHT.
// For now GeoJSON coordinates are read as they are, so the test file is in metres (RD New)
// and the model is too. Projection to model units comes with the next step of geometry params.

units('m');

$PARAMS.define('SITE', 'geometry', { label: 'GeoJSON', formats: ['geojson'], maxBytes: 500_000 });
$PARAMS.define('HEIGHT', 'number', { label: 'Height without a height property', min: 1, max: 50, step: 0.5, default: 6, units: 'm' });

const info = $PARAMS.SITE.info;

if ($SITE.isEmpty())
{
    print(info.errors.length ? `SITE refused: ${info.errors[0]}` : 'No GeoJSON yet: upload one in SITE');
    placeholder = box(10, 10, 0.1).name('placeholder');
}
else
{
    print(`SITE: ${info.shapes} shape(s) from ${info.format.toUpperCase()}, ${Math.round(info.bytes / 100) / 10} KB`);
    print(`origin in the file: ${info.origin.slice(0, 2).join(', ')}`);

    volumes = $SITE.toArray()
        .map((shape, i) =>
        {
            const height = Number(shape.metadata?.height) || $HEIGHT;
            const volume = shape.extrude(height);
            return volume?.name(`${shape.metadata?.role ?? 'shape'}_${i}`);
        })
        .filter(volume => volume);

    print(`extruded ${volumes.length} shape(s)`);
}

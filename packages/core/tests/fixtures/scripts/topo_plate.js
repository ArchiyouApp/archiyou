// topo_plate
// A plate with holes: the edges of its holes, the faces inside them, and what is a sharp corner.
// The same script on both kernels: the mesh one has a round hole as flat pieces, brep as one face.

units('mm');

$PARAMS.define('HOLES', 'number', { label: 'Holes', default: 4, min: 1, max: 10, step: 1 });
$PARAMS.define('THICKNESS', 'number', { label: 'Thickness', units: 'mm', default: 12, min: 3, max: 40, step: 1 });

STEP = 80; LENGTH = $HOLES * STEP; R = 15;
plate = Array.from({ length: $HOLES }, (_, i) => cylinder(R, $THICKNESS * 4).move((i + 0.5) * STEP - LENGTH / 2, 0, -2 * $THICKNESS))
    .reduce((plate, drill) => plate.subtract(drill.removeFromScene()), box(LENGTH, 100, $THICKNESS))
    .color('lightgrey');

t = plate.topology();
top = t.faces(f => f.normal[2] > 0.99)[0];
top.shape().addToScene().moveZ(40).color('red').name('top');    // the face alone, holes and all
print(`Top: ${top.holes().length} holes, ${Math.round(top.area)} mm2`);

// the edges of the holes: of the top, and not on its outside
outside = new Set(top.vertices());
rims = top.edges().filter(e => !outside.has(e.start)).tag('rim');
print(`Rims: ${Math.round(rims.reduce((sum, e) => sum + e.length, 0))} mm in all`);

print(`Sharp edges: ${t.edges(e => e.angle > 45).length}, closed: ${t.closed()}`);
genus = 1 - (t.vertices().length - t.edges().length + t.faces().reduce((sum, f) => sum + 1 - f.holes().length, 0)) / 2;
print(`Holes right through: ${genus}`);

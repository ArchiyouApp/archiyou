// topo_floorplan
// Rooms from the centre lines of walls: topology({ rooms: true }) splits the lines where they meet
// and makes a face of every region they enclose.

units('mm');

$PARAMS.define('WIDTH', 'number', { label: 'Width', units: 'mm', default: 9000, min: 6000, max: 15000, step: 100 });
$PARAMS.define('DEPTH', 'number', { label: 'Depth', units: 'mm', default: 7000, min: 6000, max: 12000, step: 100 });
$PARAMS.define('HALL', 'number', { label: 'Hall width', units: 'mm', default: 1500, min: 1000, max: 2500, step: 50 });

W = $WIDTH; D = $DEPTH; MIDDLE = D / 2; H = $HALL / 2;
walls = collection(
    rectBetween([0, 0, 0], [W, D, 0]),
    line([0, MIDDLE - H, 0], [W, MIDDLE - H, 0]),       // the hall, from side to side
    line([0, MIDDLE + H, 0], [W, MIDDLE + H, 0]),
    line([W * 0.4, 0, 0], [W * 0.4, MIDDLE - H, 0]),    // ends halfway other walls
    line([W * 0.6, MIDDLE + H, 0], [W * 0.6, D, 0]),
    line([W * 0.8, MIDDLE + H, 0], [W * 0.8, D, 0]),
);

t = walls.topology({ rooms: true });
rooms = t.faces().map((face, i) => ({ face, name: 'room' + (i + 1) }));
rooms.forEach(({ face, name }) => {
    face.shape().addToScene().color('lightblue').name(name);
    const next = rooms.filter(r => face.neighbours().includes(r.face)).map(r => r.name);
    print(`${name}: ${(face.area / 1e6).toFixed(1)} m2, next to ${next.join(', ')}`);
});

// a wall between two rooms, or one to the outside
inside = t.edges(e => e.faces().length === 2).tag('inside');
outside = t.edges(e => e.boundary).tag('outside');
metres = (set) => (set.reduce((sum, e) => sum + e.length, 0) / 1000).toFixed(1);
print(`Walls inside: ${metres(inside)} m, outside: ${metres(outside)} m`);

inside.forEach(e => boxBetween([e.start.x - 50, e.start.y - 50, 0], [e.end.x + 50, e.end.y + 50, 2600]).color('white'));
outside.forEach(e => boxBetween([e.start.x - 150, e.start.y - 150, 0], [e.end.x + 150, e.end.y + 150, 2600]).color('grey').opacity(0.3));

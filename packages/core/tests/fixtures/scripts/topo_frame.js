// topo_frame
// A frame of lines as a graph: which members it hangs on alone, how many come together in a
// joint, and the way from the top down to the ground.

units('mm');

$PARAMS.define('BAYS', 'number', { label: 'Bays', default: 3, min: 1, max: 8, step: 1 });
$PARAMS.define('STOREYS', 'number', { label: 'Storeys', default: 2, min: 1, max: 6, step: 1 });

BAY = 4000; STOREY = 3000; DEPTH = 5000;
range = (n) => Array.from({ length: n }, (_, i) => i);
top = $STOREYS * STOREY;

members = collection(
    range($STOREYS).flatMap(k => [0, DEPTH].flatMap(y => [
        ...range($BAYS + 1).map(i => line([i * BAY, y, k * STOREY], [i * BAY, y, (k + 1) * STOREY])),
        ...range($BAYS).map(i => line([i * BAY, y, (k + 1) * STOREY], [(i + 1) * BAY, y, (k + 1) * STOREY])),
        line([0, y, k * STOREY], [BAY, y, (k + 1) * STOREY]),       // a brace in the first bay
    ])),
    range($STOREYS).flatMap(k => range($BAYS + 1).map(i => line([i * BAY, 0, (k + 1) * STOREY], [i * BAY, DEPTH, (k + 1) * STOREY]))),
    line([0, 0, top], [0, 0, top + 1500]),                          // a mast
).color('grey');

t = members.topology();
g = t.graph();

weak = g.bridges().tag('weak');
weak.shapes().addToScene().color('red');
print(`${t}, in ${g.components().length} piece(s)`);
print(`${weak.length} members it hangs on alone, ${g.cycles().length} rings`);
print(`Members in a joint: ${Math.max(...t.vertices().map(v => v.valence))} at most`);

// down from the mast to the nearest foot
mast = t.vertices().reduce((high, v) => v.z > high.z ? v : high);
feet = t.vertices(v => v.z < 1);
feet.forEach(foot => box(300, 300, 40).move(foot.x, foot.y, -20).color('grey').name('base' + foot.id));
down = feet.map(foot => g.path(mast, foot)).reduce((best, way) => way.length < best.length ? way : best);
down.edges.shapes().addToScene().color('blue');
print(`From the mast to the ground: ${down.nodes.join(' > ')}, ${Math.round(down.length)} mm`);
t.check().forEach(issue => print(issue.message));

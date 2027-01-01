// panelize_meshes
// make.panelize() on other meshes than a dome: a house with a wing (valleys between the roofs, walls
// with a slanted top), a canopy of flat four-sided faces, and a folding screen with a window. They have
// beams of the same timber. Boards go on the roofs and the screen, or on both sides of everything. Those
// larger than a sheet are divided, with studs behind the seams.

units('mm');

$PARAMS.define('BEAM_WIDTH', 'number', { label: 'Timber thickness', units: 'mm', default: 45, min: 28, max: 60, step: 1 });
$PARAMS.define('BEAM_DEPTH', 'number', { label: 'Beam depth', units: 'mm', default: 95, min: 50, max: 160, step: 5 });
$PARAMS.define('ROOF_ANGLE', 'number', { label: 'Roof angle', units: '°', default: 40, min: 20, max: 55, step: 1 });
$PARAMS.define('CORNER', 'options', { label: 'Corners', default: 'butt', options: ['mitre', 'butt'] });
$PARAMS.define('BOARDS', 'options', { label: 'Boards', default: 'some', options: ['none', 'some', 'all'] });

BEAMS = { width: $BEAM_WIDTH, depth: $BEAM_DEPTH, gap: 2, corner: $CORNER };
// what goes on a face: what is asked for there, or both sides of everything
SHEET = [2500, 1250];
boards = (some) => $BOARDS === 'all' ? { outside: 12, inside: 9, sheet: SHEET } : $BOARDS === 'some' ? { ...some, sheet: SHEET } : undefined;
toFaces = (rings) => collection(rings.map(ring => polyline(ring).close().tmp().toFace()));

//// 1. A HOUSE: a solid, made by joining two

gable = (width, length, eaves) =>
{
    const ridge = eaves + width / 2 * Math.tan($ROOF_ANGLE * Math.PI / 180);
    return polyline([-width / 2, 0, 0], [width / 2, 0, 0], [width / 2, 0, eaves], [0, 0, ridge], [-width / 2, 0, eaves]).close().tmp().toFace().tmp().extrude(length).tmp();
};
main = gable(4000, 8000, 2400), wing = gable(3000, 4000, 2400);
main.move(0, -main.bbox().center().y, 0);
wing.rotateZ(90);
wing.move(-wing.bbox().minX(), -wing.bbox().center().y, 0);
// all its faces but the floor. What is open there lies flat, so the lowest beams are cut level
walls = main.union(wing).tmp().topology().faces(face => face.normal[2] > -0.9).shapes();
house = make.panelize(walls, { ...BEAMS, boards: face => boards(face.normal[2] > 0.1 ? { outside: 18 } : {}) }).name('house');      // on the roofs

//// 2. A CANOPY: one line moved along another gives faces with four corners that are always flat

arch = (i, n, span, rise) => [span * (i / n - 0.5), rise * (1 - (2 * i / n - 1) ** 2)];
at = (i, j) =>
{
    const [x, up] = arch(i, 6, 5000, 1100), [y, more] = arch(j, 5, 6000, 900);
    return [x - 5200, y, 2400 + up + more];
};
cells = [0, 1, 2, 3, 4, 5].flatMap(i => [0, 1, 2, 3, 4].map(j => [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]));
canopy = make.panelize(toFaces(cells), { ...BEAMS, boards: boards({ outside: 9 }) }).name('canopy');

//// 3. A FOLDING SCREEN: it turns one way and then the other, and one panel has a window

post = (i) => [5500 + (i % 2) * 500, -3000 + i * 1100];
leaves = [0, 1, 2, 3, 4].map(i =>
{
    const [a, b] = [post(i), post(i + 1)], high = [2100, 2400, 2400, 2100, 1800, 1800];
    return [[...b, 0], [...a, 0], [...a, high[i]], [...b, high[i + 1]]];
});
between = ([ax, ay], [bx, by], part, z) => [ax + (bx - ax) * part, ay + (by - ay) * part, z];
pane = polyline([[0.25, 900], [0.75, 900], [0.75, 1800], [0.25, 1800]].map(([part, z]) => between(post(1), post(2), part, z))).close().tmp().toFace().tmp();
screenFaces = leaves.map((ring, i) =>
{
    const leaf = polyline(ring).close().tmp().toFace().tmp();
    return i === 1 ? leaf.subtract(pane) : leaf;
});
screen = make.panelize(collection(screenFaces), { ...BEAMS, boards: boards({ inside: 9, edges: 'square' }) }).name('screen');

//// WHAT TO CUT

frames = { house, canopy, screen };
COLORS = { house: '#c8553d', canopy: '#588157', screen: '#3d6b99' };
Object.entries(frames).forEach(([name, { beams, studs, boards: sheets, panels, cutlist, boardlist, issues }]) =>
{
    beams.color(COLORS[name]);
    studs?.color(COLORS[name]);
    sheets?.color('#d9cbb0');
    calc.table(name, cutlist);
    if (boardlist.length) { calc.table(`${name} boards`, boardlist); }
    print(`${name}: ${panels.length} panels, ${beams.length} beams and ${studs?.length ?? 0} studs of ${cutlist.length} sorts, bevels ${[...new Set(cutlist.map(row => row.bevel))].sort((a, b) => a - b).join(', ')}°, ${sheets?.length ?? 0} boards of ${boardlist.length} sorts`);
    issues.forEach(issue => print(`${name}: ${issue.message}`));
});

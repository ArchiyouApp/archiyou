// Smoke test of the raw binding: what the kernel does with the shapes Archiyou makes.
// Run: node tests/smoke.mjs
import { readFileSync } from 'node:fs';
import init, * as raw from '../pkg/cadrs_wasm.js';

// An array of shapes handed to the kernel is consumed (its handles are moved): hand it copies.
const copies = (a) => (Array.isArray(a) && a.length && a[0] instanceof raw.KShape) ? a.map((s) => s.copy()) : a;
const guard = (fn, self) => (...args) => fn.apply(self, args.map(copies));
const k = new Proxy(raw, { get: (o, p) => (typeof o[p] === 'function' && p !== 'KShape') ? guard(o[p], o) : o[p] });
['filleted', 'chamfered', 'hollowed'].forEach((m) =>
{
    const f = raw.KShape.prototype[m];
    raw.KShape.prototype[m] = function(...args){ return f.apply(this, args.map(copies)); };
});

await init({ module_or_path: readFileSync(new URL('../pkg/cadrs_wasm_bg.wasm', import.meta.url)) });

const results = [];
function t(name, fn)
{
    const t0 = performance.now();
    try
    {
        const r = fn();
        results.push([name, 'ok', r, Math.round(performance.now() - t0)]);
    }
    catch (e)
    {
        results.push([name, 'FAIL', String(e.message ?? e).slice(0, 160), Math.round(performance.now() - t0)]);
    }
}
const r3 = (v) => Array.from(v).map((x) => Math.round(x * 1000) / 1000);
const info = (s) => `${s.shapeType()} V=${r3([s.volume()])} A=${r3([s.area()])} f=${s.subShapes('Face').length} e=${s.subShapes('Edge').length} v=${s.subShapes('Vertex').length} valid=${s.valid()}`;
const rect = (x0, y0, x1, y1, z = 0) => k.makePolygon([x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z], true);
const face = (x0, y0, x1, y1, z = 0) => k.makeFace(rect(x0, y0, x1, y1, z), []);
const M = (tx, ty, tz) => [1, 0, 0, tx, 0, 1, 0, ty, 0, 0, 1, tz];

console.log(k.kernelInfo(), 'tolerance', k.tolerance());

const box = k.makeBox(100, 50, 30, [0, 0, 0]);
t('box', () => info(box));
t('box bbox', () => r3(box.bbox()));
t('box obbox', () => r3(box.obbox()));
t('box center', () => r3(box.center()));
const box2 = box.transformed(M(50, 25, 10));
t('fuse', () => info(k.fuse(box, [box2])));
t('cut', () => info(k.cut(box, [box2])));
t('common', () => info(k.common(box, [box2])));
t('fuse touching', () => info(k.fuse(box, [box.transformed(M(100, 0, 0))])));
t('fuse apart', () => info(k.fuse(box, [box.transformed(M(300, 0, 0))])));
t('common apart', () => info(k.common(box, [box.transformed(M(300, 0, 0))])));
const cyl = k.makeCylinder(10, 60, [50, 25, -10], [0, 0, 1], 360);
t('cylinder', () => info(cyl));
const drilled = k.cut(box, [cyl]);
t('box - cylinder', () => info(drilled));
t('sphere', () => info(k.makeSphere(20, [0, 0, 0])));
t('cone', () => info(k.makeCone(20, 5, 40, [0, 0, 0], [0, 0, 1], 360)));
t('fillet all', () => info(box.filleted(3, box.subShapes('Edge'))));
t('fillet one', () => info(box.filleted(3, [box.subShapes('Edge')[0]])));
t('chamfer', () => info(box.chamfered(3, -1, [box.subShapes('Edge')[0]])));
t('fillet drilled', () => info(drilled.filleted(2, drilled.subShapes('Edge').filter((e) => e.geomType() === 'CIRCLE'))));
t('hollow', () => info(box.hollowed([box.subShapes('Face')[5]], -2, true)));
t('offset solid', () => info(box.offsetSolid(2, true)));
t('offset solid round', () => info(box.offsetSolid(2, false)));

// faces
const f = face(0, 0, 100, 50);
t('face', () => info(f));
t('face normal', () => r3(f.normalAt([])));
t('face plane', () => r3(f.plane()));
t('face outer wire', () => info(f.outerWire()));
t('face w/ hole', () => info(k.makeFace(rect(0, 0, 100, 50), [k.makeWire([k.makeCircle(10, [50, 25, 0], [0, 0, 1], 0, 360)])])));
t('extrude face', () => info(f.extruded([0, 0, 20])));
t('extrude wire', () => info(rect(0, 0, 10, 10).extruded([0, 0, 20])));
t('extrude edge', () => info(k.makeLine([0, 0, 0], [10, 0, 0]).extruded([0, 0, 20])));
t('revolve face', () => info(face(10, 0, 20, 10).revolved(360, [0, 0, 0], [0, 1, 0])));
t('thicken face', () => info(f.thickened(5, 0, true)));

// 2D booleans
const f2 = face(50, 25, 150, 75);
t('face fuse', () => info(k.fuse(f, [f2])));
t('face cut', () => info(k.cut(f, [f2])));
t('face common', () => info(k.common(f, [f2])));
t('face common solid', () => info(k.common(face(-10, -10, 200, 200, 15), [box])));
t('solid common face', () => info(k.common(box, [face(-10, -10, 200, 200, 15)])));
t('solid cut face', () => info(k.cut(box, [face(-10, -10, 200, 200, 15)])));
t('edge common solid', () => info(k.common(k.makeLine([-50, 25, 15], [200, 25, 15]), [box])));
t('edge cut solid', () => info(k.cut(k.makeLine([-50, 25, 15], [200, 25, 15]), [box])));
t('edge fuse edge', () => info(k.fuse(k.makeLine([0, 0, 0], [10, 0, 0]), [k.makeLine([5, -5, 0], [5, 5, 0])])));
t('edge common face', () => info(k.common(k.makeLine([-50, 25, 0], [200, 25, 0]), [f])));

// curves
const circle = k.makeCircle(10, [0, 0, 0], [0, 0, 1], 0, 360);
const arc = k.makeArc([0, 0, 0], [5, 5, 0], [10, 0, 0]);
const spline = k.makeSpline([0, 0, 0, 10, 10, 0, 20, 0, 0, 30, 10, 0], false);
t('circle', () => `${circle.geomType()} L=${r3([circle.length()])} closed=${circle.closed()} ${r3(circle.circle())}`);
t('arc', () => `${arc.geomType()} L=${r3([arc.length()])} ${r3(arc.circle())}`);
t('spline', () => `${spline.geomType()} L=${r3([spline.length()])} mid=${r3(spline.pointAt(0.5))}`);
t('bezier', () => r3(k.makeBezier([0, 0, 0, 10, 10, 0, 20, 0, 0], []).pointAt(0.5)));
t('curveAt', () => r3(arc.curveAt(0.5)));
t('closestOnEdge', () => r3(arc.closestOnEdge([5, 10, 0])));
t('feet', () => r3(circle.perpendicularFeet([20, 0, 0])));
t('intersections line/circle', () => r3(k.makeLine([-20, 0, 0], [20, 0, 0]).edgeIntersections(circle, 1e-6)));
t('intersections line/line', () => r3(k.makeLine([0, 0, 0], [10, 10, 0]).edgeIntersections(k.makeLine([0, 10, 0], [10, 0, 0]), 1e-6)));
t('trim extend', () => r3(k.makeLine([0, 0, 0], [10, 0, 0]).trimmed(-0.5, 1.5).polyline(0.1)));
t('wire', () => info(k.makeWire([k.makeLine([0, 0, 0], [10, 0, 0]), k.makeLine([10, 0, 0], [10, 10, 0])])));
t('offset wire', () => rect(0, 0, 10, 10).offsetWire(2, true).map((w) => `${r3([w.length()])}`));
t('offset wire round', () => rect(0, 0, 10, 10).offsetWire(2, false).map((w) => `${r3([w.length()])}`));
t('helix', () => r3([k.makeHelix(5, 20, 10, [0, 0, 0], [0, 0, 1], 360, false).length()]));
t('sweep', () => info(k.makeWire([k.makeCircle(2, [0, 0, 0], [1, 0, 0], 0, 360)]).swept(k.makeWire([spline]), true, 'corrected', [], false)));
t('loft', () => info(k.loft([rect(0, 0, 10, 10), rect(2, 2, 8, 8, 10)], true)));
t('loft smooth', () => info(k.loft([rect(0, 0, 10, 10), k.makeWire([k.makeCircle(4, [5, 5, 10], [0, 0, 1], 0, 360)])], false)));

// analysis
t('distance', () => r3(k.distance(box, box.transformed(M(300, 0, 0)))));
t('distance vertex', () => r3(k.distance(k.makeVertex(0, 0, 100), box)));
t('classify', () => [box.classify([50, 25, 15], 1e-6), box.classify([0, 0, 0], 1e-6), box.classify([-1, 0, 0], 1e-6)]);
t('plane section', () => r3(drilled.planeSection([0, 0, 15], [0, 0, 1], 0.1)).length);
t('split', () => info(box.splitByPlane([50, 0, 0], [1, 0, 0])));
t('tessellate', () => { const m = drilled.tessellate(0.1, 0.3); return `${m.positions().length / 3} verts ${m.indices().length / 3} tris ${m.edgeIds().length} edges`; });
t('project iso', () => { const p = k.project([drilled], [-1, -1, -1], [1, -1, 0], true, 0.01); return `${p.length} numbers`; });
t('step', () => { const b = k.exportStep([drilled]); return `${b.length} bytes -> ${info(k.importStep(b))}`; });
t('stl', () => `${k.exportStl([drilled]).length} bytes`);
t('compound', () => info(k.makeCompound([box, cyl])));
t('subshape identity', () => [box.subShapes('Face')[0].key(), box.subShapes('Face')[0].isSame(box.subShapes('Face')[0])]);
t('shell from faces', () => info(k.makeShell(box.subShapes('Face'))));
t('solid from shell', () => info(k.makeSolid(k.makeShell(box.subShapes('Face')))));
t('filled face', () => info(k.makeFilledFace(k.makeWire([k.makeLine([0, 0, 0], [10, 0, 0]), k.makeLine([10, 0, 0], [10, 10, 5]), k.makeLine([10, 10, 5], [0, 10, 0]), k.makeLine([0, 10, 0], [0, 0, 0])]))));

let failed = 0;
results.forEach(([name, state, r, ms]) =>
{
    if (state !== 'ok') failed++;
    console.log(`${state === 'ok' ? '  ' : '!!'} ${name.padEnd(28)} ${String(ms).padStart(5)}ms  ${Array.isArray(r) ? JSON.stringify(r) : r}`);
});
console.log(`${results.length - failed}/${results.length} ok`);

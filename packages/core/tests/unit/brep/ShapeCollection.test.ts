import * as brep from '../../../src/modeler/brep/index'

import { test, beforeAll, expect } from 'vitest'

console.geom = console.log;

beforeAll(async () => { await brep.init() });

test("Bbox", () =>
{
    let b1 = new brep.Face().makePlane(100,100);
    let b2 = new brep.Face().makePlane(100,100).move(50,50);
    let c = new brep.ShapeCollection(b1,b2);
    expect(c.bbox().toData()).toEqual([-50,100,-50,100,0,0]);
});

test("copy", () =>
{
    const g1 = new brep.ShapeCollection(new brep.Solid().makeBox(10), new brep.Solid().makeBox(20));
    const g2 = g1.copy();
    expect(g2[0].bbox().width() === g1[0].bbox().width()).toEqual(true);
});

test("fakeKeyIndices", () =>
{
    const g1 = new brep.ShapeCollection(new brep.Solid().makeBox(10), new brep.Solid().makeBox(20));
    const g2 = g1.shallowCopy();
    console.log(g1[0]);
    console.log(g2[0]);
    expect(g2[0].equals(g1[0])).toEqual(true);
});

test("exclude", () =>
{
    const a = new brep.Solid().makeBox(10), b = new brep.Solid().makeBox(20), c = new brep.Solid().makeBox(30);
    const col = new brep.ShapeCollection(a, b, c);
    const rest = col.exclude(b);
    expect(rest.toArray().map(s => s.bbox().width())).toEqual([10, 30]);
    expect(col.count()).toEqual(3);
    expect(col.exclude(new brep.ShapeCollection(a, c)).toArray().map(s => s.bbox().width())).toEqual([20]);
    expect(col.exclude([a], c).toArray().map(s => s.bbox().width())).toEqual([20]);
    expect(col.exclude().count()).toEqual(3);
});

test("indices follow every change of the list", () =>
{
    const boxes = [10, 20, 30, 40].map(size => new brep.Solid().makeBox(size));
    const [a, b, c, d] = boxes;
    const same = (col: any, shapes: any[]) =>
    {
        expect(col.toArray()).toHaveLength(shapes.length);
        shapes.forEach((shape, i) => { expect(col.shapes[i]).toBe(shape); expect(col[i]).toBe(shape); });
        expect(col[shapes.length]).toBeUndefined();
    };
    const col: any = new brep.ShapeCollection(a);
    same(col.add(b), [a, b]);
    same(col.add([c, d]), [a, b, c, d]);
    same(col.reverse(), [d, c, b, a]);
    same(col.pop(), [d, c, b]);
    same(col.add(a), [d, c, b, a]);
    same(col.remove(c), [d, b, a]);
    same(col.prepend(c), [c, d, b, a]);
    same(col.sort((p: any, q: any) => boxes.indexOf(p) - boxes.indexOf(q)), [a, b, c, d]);
});

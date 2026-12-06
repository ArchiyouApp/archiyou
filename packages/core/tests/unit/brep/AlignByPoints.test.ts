import * as brep from '../../../src/modeler/brep/index'

import { test, beforeAll, expect } from 'vitest'

console.geom = console.log;

beforeAll(async () => 
{
    const oc = await brep.init(); // saved globally for reuse
});

test("AlignByPoint2", () => 
{
    const b1 = new brep.Solid().makeBox(100,50,10).alignByPoints(
        ['leftfrontbottom','rightfrontbottom'], 
        [[0,0,0],[1,1,0]]); 
    // the box has Edges along the diagonal it was aligned to, and square to it (whatever their order and sense)
    const directions = b1.edges().toArray().map(e => e.direction().normalized().round().toArray().map(c => Math.abs(c)));
    expect(directions).toContainEqual([0.707, 0.707, 0]);
    expect(b1.edges().toArray().some(e => Math.abs(e.direction().normalized().dot(new brep.Vector(-1,1,0).normalized())) > 0.999)).toBe(true);
    expect(b1.edges().toArray().some(e => Math.abs(e.direction().normalized().dot(new brep.Vector(1,1,0).normalized())) > 0.999)).toBe(true);
});


test("AlignByPoint3", () => 
{
    const b2 = new brep.Solid().makeBox(100,50,10).alignByPoints(
        ['leftfrontbottom','rightfrontbottom','rightbackbottom'], 
        [[0,0,0],[1,0,0],[0,1,1]]);
    // a side Face of the box now faces along [0,1,1] (whatever its place among the Faces)
    expect(b2.faces().toArray().some(face => Math.abs(face.normal().dot(new brep.Vector(0,1,1).normalized())) > 0.999)).toBe(true);
});
/** Drawings of brep Shapes: what the kernel projects, as Edges */
import * as brep from '../../../src/modeler/brep/index'

import { test, beforeAll, afterEach, expect, vi } from 'vitest'

beforeAll(async () =>
{
    await brep.init();
});

afterEach(() =>
{
    vi.restoreAllMocks();
});

/** A line of the kernel's drawing: visible, sharp, on the contour, of the first shape */
const record = (kind:number, values:Array<number>) => [1, 0, 1, 0, kind, values.length, ...values];
const LINE = 0, ARC = 1, CURVE = 2;

test('a drawing leaves out lines, arcs and curves shorter than the tolerance', () =>
{
    // as the kernel gives them where two faces nearly meet: an intersection of turned beams
    const box = new brep.Solid().makeBox(100, 50, 20) as any;
    vi.spyOn(box._k, 'project').mockReturnValue(new Float64Array([
        ...record(LINE, [0, 0, 100, 0]),
        ...record(LINE, [200, 0, 200, 1e-5]),
        ...record(ARC, [300, 0, 1e-5, 300, 0, 300 + 1e-5, 1e-5, 300 + 2e-5, 0, 0]),
        ...record(CURVE, [400, 0, 400 + 1e-5, 0, 400 + 2e-5, 1e-5]),
    ]));

    const drawing = box.elevation('front');
    expect(drawing.toArray().map((line:any) => Math.round(line.length()))).toEqual([100]);

    // a line without length has no bbox: turning the drawing takes its center, and threw
    expect(() => drawing.rotateZ(90)).not.toThrow();
});

test('a drawing keeps short curves above the tolerance', () =>
{
    const box = new brep.Solid().makeBox(100, 50, 20) as any;
    vi.spyOn(box._k, 'project').mockReturnValue(new Float64Array([
        ...record(ARC, [0, 0, 5, -5, 0, 0, 5, 5, 0, 0]),
        ...record(CURVE, [50, 0, 51, 1, 52, 0]),
    ]));
    expect(box.elevation('front').length).toEqual(2);
});

test('an isometry has up in the model up on the sheet, from every direction', () =>
{
    // 100 wide, 10 deep, 40 high: on the sheet it is wider than a wall standing on its end
    const wall = new brep.Solid().makeBox(100, 10, 40) as any;
    const sizeFrom = (from:any) =>
    {
        const box = wall._isometry(from).bbox();
        return [box.width(), box.depth()].map(v => Math.round(v * 10) / 10);
    };
    // width (100 + 10) cos 30, height (100 + 10) sin 30 + 40, both on the isometric scale
    const size = [77.8, 77.6];
    [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].forEach(from => expect(sizeFrom(from)).toEqual(size));
    ['frontlefttop', 'frontrighttop', 'backlefttop', 'backrighttop', 'frontleftbottom', 'backrightbottom']
        .forEach(from => expect(sizeFrom(from)).toEqual(size));
    // as the mesh kernel draws them
    expect(sizeFrom([1, -2, 1])).toEqual([93.9, 58.4]);
    expect(sizeFrom([2, -1, 1])).toEqual([53.7, 74.9]);
});

/** The lines of a drawing itself, as the layout weighs them.
 *
 *  A drawing's line-work reaches the annotations as SVG elements (an SVGLayer), already in the
 *  space the annotations are placed in: SVG's, y down. The layout reads the straight pieces
 *  back from those elements, whatever kernel drew them: a path's lines (a curve as the line
 *  between its ends, near enough to weigh where a text may go), a line, a polyline, a polygon
 *  and a rect. Annotations drawn with it (class "annotation") are not the drawing's.
 */
import type { XY } from './geometry'

type Segment = [XY, XY]

const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

const numbersIn = (s:string):Array<number> => (s.match(NUMBER) ?? []).map(Number);

const attribute = (element:string, name:string):string|null =>
    element.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? null;

/** The straight pieces of the drawing's elements */
export function segmentsOfSVG(elements:Array<string>):Array<Segment>
{
    return elements
        .flatMap(e => e.match(/<(path|line|polyline|polygon|rect)\b[^>]*>/g) ?? [])
        .filter(e => !/class="[^"]*\bannotation\b/.test(e))
        .flatMap(segmentsOfElement);
}

function segmentsOfElement(element:string):Array<Segment>
{
    const kind = element.match(/^<(\w+)/)![1];
    if(kind === 'path'){ return segmentsOfPath(attribute(element, 'd') ?? '') }
    if(kind === 'line')
    {
        const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map(a => Number(attribute(element, a) ?? 0));
        return [[{ x: x1!, y: y1! }, { x: x2!, y: y2! }]];
    }
    if(kind === 'rect')
    {
        const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(a => Number(attribute(element, a) ?? 0));
        return polyline([{ x: x!, y: y! }, { x: x! + w!, y: y! }, { x: x! + w!, y: y! + h! }, { x: x!, y: y! + h! }], true);
    }
    const n = numbersIn(attribute(element, 'points') ?? '');
    const points = Array.from({ length: Math.floor(n.length / 2) }, (_, i) => ({ x: n[2 * i]!, y: n[2 * i + 1]! }));
    return polyline(points, kind === 'polygon');
}

const polyline = (points:Array<XY>, closed:boolean):Array<Segment> =>
    [...points.slice(1).map((p, i):Segment => [points[i]!, p]),
     ...((closed && points.length > 2) ? [[points[points.length - 1]!, points[0]!] as Segment] : [])];

/** How many numbers each command of a path takes, and which of them are where it ends */
const PATH_ARGS:Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** A path's pieces: its lines, and each curve as the line between its ends */
function segmentsOfPath(d:string):Array<Segment>
{
    const commands = [...d.matchAll(/([MLHVCSQTAZ])([^MLHVCSQTAZ]*)/gi)];
    const state = { at: { x: 0, y: 0 } as XY, start: { x: 0, y: 0 } as XY, segments: [] as Array<Segment> };
    return commands.reduce((s, [, letter, rest]) =>
    {
        const upper = letter!.toUpperCase();
        const relative = letter !== upper;
        const args = numbersIn(rest ?? '');
        const size = PATH_ARGS[upper]!;
        if(upper === 'Z')
        {
            s.segments.push([s.at, s.start]);
            return { ...s, at: s.start };
        }
        // a command with more numbers than it takes repeats; after a move, as lines
        const groups = Array.from({ length: Math.floor(args.length / size) }, (_, i) => args.slice(i * size, (i + 1) * size));
        return groups.reduce((t, g, i) =>
        {
            const to:XY = (upper === 'H') ? { x: (relative ? t.at.x : 0) + g[0]!, y: t.at.y }
                        : (upper === 'V') ? { x: t.at.x, y: (relative ? t.at.y : 0) + g[0]! }
                        : { x: (relative ? t.at.x : 0) + g[size - 2]!, y: (relative ? t.at.y : 0) + g[size - 1]! };
            if(upper === 'M' && i === 0){ return { ...t, at: to, start: to } }
            t.segments.push([t.at, to]);
            return { ...t, at: to };
        }, s);
    }, state).segments;
}

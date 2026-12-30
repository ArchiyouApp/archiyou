/** Style sheets in a drawing, written on its elements before it goes to svg2pdf. */
import { describe, expect, it } from 'vitest'
import { JSDOM } from 'jsdom'

import { inlineStyles } from '../../../src/docs/inlineStyles'

/** A drawing in a page, as PDFExporter sets it up in Node: jsdom reads style sheets only in a document with a window */
const svg = (css:string, body:string, readable:boolean = true) =>
{
    const { window } = new JSDOM('')
    const parsed = new window.DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg"><style>${css}</style>${body}</svg>`, 'image/svg+xml').documentElement
    if(readable){ window.document.implementation.createHTMLDocument = () => window.document }
    return window.document.body.appendChild(window.document.importNode(parsed, true)) as unknown as Element
}
/** What an attribute of the element with this id is after it */
const after = (css:string, body:string, attribute:string, id:string = 'a') =>
{
    const root = svg(css, body)
    inlineStyles(root)
    expect(root.querySelector('style')).toBeNull()
    return root.querySelector(`[id="${id}"]`)!.getAttribute(attribute)
}

describe('inlineStyles()', () =>
{
    it('gives every element what the rules for its tag and classes say', () =>
    {
        const css = 'line { stroke: red; stroke-width: 2 } .thin { stroke-width: 0.5 }', body = '<line id="a" class="thin"/><line id="b"/><path id="c" class="thin"/>'
        expect(['a', 'b', 'c'].map(id => [after(css, body, 'stroke', id), after(css, body, 'stroke-width', id)]))
            .toEqual([['red', '0.5'], ['red', '2'], [null, '0.5']])
    })
    it('the more specific rule wins, then the last, and an important one from both', () =>
    {
        expect(after('.x { fill: red } path { fill: blue }', '<path id="a" class="x"/>', 'fill')).toBe('red')
        expect(after('.x { fill: red } .y { fill: blue }', '<path id="a" class="y x"/>', 'fill')).toBe('blue')
        expect(after('path { fill: green !important } #a.x { fill: red } .x { fill: blue }', '<path id="a" class="x"/>', 'fill')).toBe('green')
        expect(after('.x.y { fill: red } .y { fill: blue }', '<path id="a" class="x y"/>', 'fill')).toBe('red')
        expect(after('#a { fill: red } .x.y { fill: blue }', '<path id="a" class="x y"/><path id="b" class="x y"/>', 'fill', 'b')).toBe('blue')
    })
    it('comes before an attribute and after an inline style', () =>
    {
        expect(after('.x { fill: red }', '<path id="a" class="x" fill="blue"/>', 'fill')).toBe('red')
        expect(after('.x { fill: red }', '<path id="a" class="x" style="fill: blue"/>', 'style')).toBe('fill: blue')
    })
    it('looks at what an element is in, with the same classes itself', () =>
    {
        const css = '.wall line { stroke: red } .roof > line { stroke: blue }'
        const body = '<g class="wall"><g><line id="a"/></g></g><g class="roof"><line id="b"/><g><line id="c"/></g></g><line id="d"/>'
        expect(['a', 'b', 'c', 'd'].map(id => after(css, body, 'stroke', id))).toEqual(['red', 'blue', null, null])
    })
    it('takes several sheets and lists of selectors together', () =>
    {
        const body = '<style>.x, .y { fill: blue }</style><path id="a" class="x"/><path id="b" class="y"/>'
        expect(['a', 'b'].map(id => after('.x { fill: red; stroke: red }', body, 'fill', id))).toEqual(['blue', 'blue'])
        expect(after('.x { fill: red; stroke: red }', body, 'stroke')).toBe('red')
    })
    it('leaves a drawing as it is when a selector asks for more than names, or there is nothing to do', () =>
    {
        const same = (root:Element) => { const before = root.outerHTML; inlineStyles(root); expect(root.outerHTML).toBe(before) }
        same(svg('.x { fill: red } path:first-child { fill: blue }', '<path class="x"/>'))
        same(svg('path[id=a] { fill: blue }', '<path id="a"/>'))
        same(svg('.x { fill: red }', '<path class="x"/>', false))
        same(svg('.x { fill: red }', '<link href="sheet.css"/><path class="x"/>'))
        const bare = svg('', '<path/>')
        bare.querySelector('style')!.remove()
        same(bare)
    })
})

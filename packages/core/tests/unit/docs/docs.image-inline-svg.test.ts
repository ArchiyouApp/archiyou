/**
 * A document image can be SVG markup itself, so a script (or a module) that draws a map or
 * a diagram places it without building a data: uri by hand, and it stays vector.
 */

import { describe, it, expect, afterEach } from 'vitest'

import { Runner } from '../../../src/runner/Runner'
import { prefixSVGIds } from '../../../src/docs/utils'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20" font-family="Outfit"><rect width="40" height="20" fill="#2a788e"/><text x="2" y="12">zon</text></svg>`

describe('Doc images as inline SVG', () =>
{
    it('places SVG markup as a vector image, without fetching, keeping inherited attributes', async () =>
    {
        const calls: string[] = []
        globalThis.fetch = (async (input: any) => { calls.push(String(input)); throw new Error('no fetch expected') }) as any

        const script = `
box(100);
doc.create('inlineDoc')
   .page('p')
   .image(\`${SVG}\`)
   .width('40mm');
`
        const runner = await new Runner().load()
        const result = await runner.execute({ script: { code: script }, outputs: ['default/docs/*/svg'] } as any)

        expect(result.status).toBe('success')
        expect(calls).toEqual([])
        const svg = String(result.outputs[0].output)
        expect(svg).toContain('fill="#2a788e"')
        expect(svg).toContain('<g font-family="Outfit">')          // the outer tag's font survives
        const [, w, h] = svg.match(/<svg x="0" y="0" width="([\d.]+)" height="([\d.]+)" viewBox="0 0 40 20"/) ?? []
        expect(Number(w) / Number(h)).toBeCloseTo(2, 3)                // height follows from the aspect
    }, 120000)

    it('keeps the namespaces of the SVG (xlink:href), so the page is XML and its PDF has the picture', async () =>
    {
        // a 1x1 PNG, as PDF tools, Inkscape and Illustrator embed pictures: with xlink:href
        const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 40 20"><image width="40" height="20" xlink:href="data:image/png;base64,${png}"/></svg>`
        const script = `
box(100);
doc.create('pictureDoc')
   .page('p')
   .image(\`${svg}\`)
   .width('40mm');
`
        const runner = await new Runner().load()
        const result: any = await runner.execute({ script: { code: script }, outputs: ['default/docs/pictureDoc/svg', 'default/docs/pictureDoc/pdf'] } as any)
        expect(result.status).toBe('success')

        const page = String(result.outputs.find((o: any) => o.path?.format === 'svg').output)
        expect(page).toMatch(/<svg x="0" y="0"[^>]* xmlns:xlink="http:\/\/www\.w3\.org\/1999\/xlink">/)

        const pdf = result.outputs.find((o: any) => o.path?.format === 'pdf').output
        const bytes = pdf instanceof Blob ? Buffer.from(await pdf.arrayBuffer()) : Buffer.from(pdf)
        expect(bytes.toString('latin1')).toContain('/Subtype /Image')
    }, 120000)

    it('gives every SVG image its own ids, so drawings with the same ids do not clip each other', async () =>
    {
        const drawing = (x: number) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 40 20"><defs><clipPath id="clip_1"><path d="M${x} 0h9v9h-9z"/></clipPath><path id="glyph" d="M0 0h1"/></defs><g clip-path="url(#clip_1)"><rect width="40" height="20"/></g><use xlink:href="#glyph"/></svg>`
        const script = `
box(100);
doc.create('twoDrawings')
   .page('one').image(\`${drawing(0)}\`).width('40mm')
   .page('two').image(\`${drawing(20)}\`).width('40mm');
`
        const runner = await new Runner().load()
        const result: any = await runner.execute({ script: { code: script }, outputs: ['default/docs/*/svg'] } as any)
        expect(result.status).toBe('success')

        const svg = String(result.outputs[0].output)
        const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map(m => m[1])
        expect(new Set(ids).size).toBe(ids.length)

        // each drawing is clipped by its own clip path, and every reference has its target
        const clips = [...svg.matchAll(/<clipPath id="([^"]*clip_1)"><path d="M(\d+) /g)].map(m => m[1])
        const uses = [...svg.matchAll(/clip-path="url\(#([^)]*clip_1)\)"/g)].map(m => m[1])
        expect(clips).toHaveLength(2)
        expect(uses).toEqual(clips)
        const refs = [...svg.matchAll(/xlink:href="#([^"]+)"/g)].map(m => m[1])
        expect(refs).toHaveLength(2)
        refs.forEach(ref => expect(ids).toContain(ref))
    }, 120000)

    it('prefixes the ids of an SVG in its references and selectors, not in colors or foreign ids', () =>
    {
        const svg = `<style>#abc, #b-1 > path { fill: #abc } .x{clip-path:url('#b-1')}</style><g id='abc' fill="#abc"/><g id="b-1" style="mask:url(#abc)"/><use href="#b-1"/><use href="#other"/>`
        expect(prefixSVGIds(svg, 'p-')).toBe(`<style>#p-abc, #p-b-1 > path { fill: #abc } .x{clip-path:url('#p-b-1')}</style><g id='p-abc' fill="#abc"/><g id="p-b-1" style="mask:url(#p-abc)"/><use href="#p-b-1"/><use href="#other"/>`)
        expect(prefixSVGIds('<path d="M0 0"/>', 'p-')).toBe('<path d="M0 0"/>')
    })

    it('reads the format of a data: uri from its media type', async () =>
    {
        const { Image } = await import('../../../src/docs/Image')
        expect(new Image('data:image/svg+xml;charset=utf-8,<svg/>', {}).getImageFormat()).toBe('svg')
        expect(new Image('data:image/jpeg;base64,AAAA', {}).getImageFormat()).toBe('jpg')
        expect(new Image('https://example.test/a/logo.png', {}).getImageFormat()).toBe('png')
    })
})

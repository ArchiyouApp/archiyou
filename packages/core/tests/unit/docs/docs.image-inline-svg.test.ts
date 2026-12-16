/**
 * A document image can be SVG markup itself, so a script (or a module) that draws a map or
 * a diagram places it without building a data: uri by hand, and it stays vector.
 */

import { describe, it, expect, afterEach } from 'vitest'

import { Runner } from '../../../src/runner/Runner'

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

    it('reads the format of a data: uri from its media type', async () =>
    {
        const { Image } = await import('../../../src/docs/Image')
        expect(new Image('data:image/svg+xml;charset=utf-8,<svg/>', {}).getImageFormat()).toBe('svg')
        expect(new Image('data:image/jpeg;base64,AAAA', {}).getImageFormat()).toBe('jpg')
        expect(new Image('https://example.test/a/logo.png', {}).getImageFormat()).toBe('png')
    })
})

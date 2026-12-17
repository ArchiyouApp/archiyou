import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, describe, expect, it } from 'vitest'


import { save } from '@archiyou/meshup/src/utils'
import { DOC_DEFAULT_SVG_FONT_FAMILY, DOC_TEXT_HEIGHT_TO_FONT_SIZE_FACTOR } from '../../../src/constants'

import { Modeler } from '../../../src/modeler/Modeler'
import { Docs } from '../../../src/docs/Docs'
import { Pipeline } from '../../../src/execution/Pipeline'
import { pointsToMm, mmToPoints, imageAspectRatio } from '../../../src/docs/utils'
import { isPageSize } from '../../../src/docs/typeguards'
import { ShapeCollection as SmartShapeCollection } from '@archiyou/meshup'

const TEST_OUTPUTS_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '../../outputs/docs')

function createDoc(customArchiyou: Record<string, any> = {})
{
	const scope: Record<string, any> = { existing: 'keep' }
	const archiyou = {
		runner: {
			getActiveScope()
			{
				return scope
			},
		},
		calc: {
			metrics()
			{
				return {}
			},
		},
		...customArchiyou,
	} as any

	return {
		doc: new Docs(null, archiyou), // no settings like proxy (not needed in node)
		scope,
	}
}

describe('Doc', () =>
{
	it('creates a default document when doc settings are used before create()', () =>
	{
		const { doc } = createDoc()

		doc.name('sheet-set')
			.units('cm')
			.pageSize('A3')
			.pageOrientation('portrait')

		const activeDoc = doc.getDoc('sheet-set')

		expect(doc.hasDocs()).toBe(true)
		expect(doc.docs()).toEqual(['sheet-set'])
		expect(activeDoc?._units).toBe('cm')
		expect(activeDoc?._pageSize).toBe('A3')
		expect(activeDoc?._pageOrientation).toBe('portrait')
	})

	it('sizes a page in inches when the document is in inches', () =>
	{
		const { doc } = createDoc()

		doc.create('inches')
			.units('inch')
			.page('sheet')

		const page = doc.getDoc('inches')?._pages[0]

		// A4 landscape is 297 x 210 mm
		expect(page?._width).toBeCloseTo(11.69, 2)
		expect(page?._height).toBeCloseTo(8.27, 2)
	})

	it('knows the US page sizes: Letter, ANSI and ARCH', async () =>
	{
		const { doc } = createDoc()

		doc.create('letter').pageSize('Letter').page('sheet').text('Letter')
		const letter = (await doc.getDoc('letter')!.toSVGPages())[0]
		expect(letter.widthMm).toBeCloseTo(279.4, 6)
		expect(letter.heightMm).toBeCloseTo(215.9, 6)

		doc.create('arch').units('inch').pageSize('ARCH_D').page('sheet')
		const arch = doc.getDoc('arch')!._pages[0]
		expect(arch._width).toBeCloseTo(36, 9)
		expect(arch._height).toBeCloseTo(24, 9)

		expect(isPageSize('ANSI_A')).toBe(true)
		expect(isPageSize('ANSI_A0')).toBe(false) // the old /A[0-7]$/ let this through
		expect(isPageSize('toString')).toBe(false)
		expect(() => doc.create('bad').pageSize('B5' as any)).toThrow(/Letter.*ARCH_A/)
	})

	it('creates pages and applies page-level settings on the active page', () =>
	{
		const { doc } = createDoc()

		doc.create('manual')
			.page('cover')
			.size('A5')
			.padding('10%')
			.orientation('portrait')

		const page = doc.getDoc('manual')?._pages[0]

		expect(page?.name).toBe('cover')
		expect(page?._size).toBe('A5')
		expect(page?._orientation).toBe('portrait')
		expect(page?._padding).toEqual([0.1, 0.1])
	})

	it('executes included pipelines and keeps returned values with the pipeline, not on the scope', () =>
	{
		const { doc, scope } = createDoc()

		doc.create('primary').pipeline(function()
		{
			return {
				result: 42,
				copied: this.existing,
			}
		})

		doc.create('secondary').pipeline(function()
		{
			return { skipped: true }
		})

		doc.executePipelines(['primary'])

		const primary = doc.getDoc('primary')!
		expect(primary._pipelineVar('result')).toEqual({ found: true, value: 42 })
		expect(primary._pipelineVar('copied')).toEqual({ found: true, value: 'keep' })
		expect(scope.result).toBeUndefined()
		expect(primary._pipelineVar('skipped').found).toBe(false)
		expect((primary._pipelines[0] as Pipeline).done).toBe(true)
		expect((doc.getDoc('secondary')?._pipelines[0] as Pipeline).done).toBe(false)
	})

	it('runs only the pipelines of the documents asked for', () =>
	{
		const { doc } = createDoc()
		const ran: Array<string> = []

		doc.create('a').pipeline(function(){ ran.push('a'); return {} })
		doc.create('b').pipeline(function(){ ran.push('b'); return {} })

		doc.getDocs(['a'])

		expect(ran).toEqual(['a'])
	})

	it('filters getDocs() output and does not rerun completed pipelines', () =>
	{
		const { doc, scope } = createDoc()
		let executions = 0

		doc.create('first').pipeline(function()
		{
			executions += 1
			return { runCount: executions }
		})

		doc.create('second')

		const filteredDocs = doc.getDocs(['first'])
		const filteredDocsAgain = doc.getDocs(['first'])

		expect(filteredDocs.map(curDoc => curDoc._name)).toEqual(['first'])
		expect(filteredDocsAgain.map(curDoc => curDoc._name)).toEqual(['first'])
		expect(executions).toBe(1)
		expect(doc.getDoc('first')!._pipelineVar('runCount').value).toBe(1)
		expect(scope.runCount).toBeUndefined()
	})

	it('builds metric, param and version summaries from Archiyou state', () =>
	{
		const { doc } = createDoc({
			calc: {
				metrics()
				{
					return {
						BEAM_LENGTH: {
							name: 'BEAM_LENGTH',
							label: 'Beam Length',
							data: '123.456mm',
							options: { unit: 'mm' },
						},
					}
				},
			},
			// The live params of the running script come from the ParamManager in the
			// active scope, and the version from the request the Runner is executing.
			// (This used to stub an `_archiyou.worker` module — which nothing ever sets,
			// so these summaries were dead in every real run: always "no parameters"/v0.)
			runner: {
				getActiveScope()
				{
					return {
						_paramManager: {
							getParams()
							{
								return [{ name: 'BEAM_WIDTH', label: 'Beam Width', _value: '1200mm' }]
							},
						},
					}
				},
				getActiveExecRequest()
				{
					return { script: { version: '2.3.4' } }
				},
			},
		})

		// summary helpers now live on the Document instance
		const summaryDoc = doc.create('summaries')

		expect(summaryDoc._splitStringRecurse(['beam-width value'], ['-', ' '])).toEqual(['beam', 'width', 'value'])
		expect(summaryDoc._formatTitleBlockValue('123.456mm')).toBe('123.46')
		expect(summaryDoc._getMetricSummary()).toBe('BL:123.46 mm')
		expect(summaryDoc._getParamSummary()).toBe('BW:1200')
		expect(summaryDoc._getVersion()).toBe('v2.3.4')
		// Stamped at render time — the request carries no creation timestamp.
		expect(summaryDoc._getVersionSummary()).toMatch(/^v2\.3\.4 at .+/)
	})

	it('writes lengths in the titleblock in the unit system of the document', () =>
	{
		const { doc } = createDoc({
			calc: {
				metrics()
				{
					return {
						SIZE: { name: 'SIZE', data: 3000, options: { unit: 'mm' } },
						COST: { name: 'COST', data: 45, options: { unit: '€' } },
					}
				},
			},
			runner: {
				getActiveScope()
				{
					return {
						_paramManager: {
							getParams()
							{
								return [
									{ name: 'WIDTH', _value: 1200, units: 'mm' },
									{ name: 'LEGS', _value: 4 },
									{ name: 'hammer', _value: 'hammer' },
									{ name: 'OPEN', _value: true },
								]
							},
						},
					}
				},
			},
		})

		const metric = doc.create('metric')
		expect(metric._getParamSummary()).toBe('W:1200 LEGS:4 H:hammer OPEN:yes')
		expect(metric._getMetricSummary()).toBe('SIZE:3000 mm COST:45 €')
		expect(metric._dimensionUnitNote()).toBe('All dimensions in mm')

		doc._runUnitSystem = 'imperial' // as request.docUnitSystem sets it
		const imperial = doc.create('imperial')
		expect(imperial._getParamSummary()).toBe(`W:47 1/4" LEGS:4 H:hammer OPEN:yes`)
		expect(imperial._getMetricSummary()).toBe(`SIZE:9'-10 1/8" COST:45 €`)
		expect(imperial._dimensionUnitNote()).toBe('')

		// long strings are cut, formatted lengths never are
		expect(imperial._formatTitleBlockValue('a very long value')).toBe('a very long val…')
		expect(imperial._formatTitleBlockValue('Light (Rc 3)')).toBe('Light (Rc 3)')
		expect(imperial._formatTitleBlockValue(3000, 'mm')).toBe(`9'-10 1/8"`)
		expect(imperial._formatTitleBlockValue(null)).toBe('none')
	})

	it('shortens the names of params and metrics in the titleblock by their words, each its own', () =>
	{
		const { doc } = createDoc({
			calc: {
				metrics()
				{
					return {
						volume: { name: 'volume (net)', data: 44, options: { unit: 'm3' } },
						price: { name: 'price', label: 'price per m2 (incl. VAT)', data: 2055, options: { unit: 'EUR/m2' } },
						// the same but for what is between brackets
						gross: { name: 'floor area gross', label: 'Floor area (gross)', data: 16, options: { unit: 'm2' } },
						net: { name: 'floor area net', label: 'Floor area (net)', data: 13, options: { unit: 'm2' } },
					}
				},
			},
			runner: {
				getActiveScope()
				{
					return {
						_paramManager: {
							getParams()
							{
								return [
									{ name: 'INSULATION', label: 'Insulation', _value: 'Light (Rc 3)' },
									{ name: 'OVERHANGS_SAME', label: 'Overhangs same', _value: true },
									{ name: 'OVERHANG_SIZE', label: 'Overhangs Size', _value: 500, units: 'mm' },
									// hidden by visibleIf(false): not what this run is
									{ name: 'OVERHANG_FRONT', label: 'Overhang Front', _value: 300, units: 'mm', visible: false },
									// a list: how many
									{ name: 'OPENINGS', label: 'Openings', _value: [{ width: 900 }, { width: 1200 }] },
								]
							},
						},
					}
				},
			},
		})

		const summaryDoc = doc.create('short-names')
		expect(summaryDoc._getParamSummary()).toBe('I:Light (Rc 3) OSA:yes OSI:500 O:2')
		expect(summaryDoc._getMetricSummary()).toBe('V:44 m3 PPM:2055 EUR/m2 FAG:16 m2 FAN:13 m2')
	})

	it('summarises "no metrics"/"no parameters" instead of throwing when there are none', () =>
	{
		// Regression: _getMetricSummary() ran Object.values() on a possibly-undefined
		// calc.metrics(), which THREW instead of returning 'no metrics' — and since
		// titleblock() calls it, that took the whole document down with it.
		const { doc } = createDoc({ calc: undefined, runner: { getActiveScope: () => ({}) } })
		const summaryDoc = doc.create('empty-summaries')

		expect(summaryDoc._getMetricSummary()).toBe('no metrics')
		expect(summaryDoc._getParamSummary()).toBe('no parameters')
		expect(summaryDoc._getVersion()).toBe('v0')
	})

	it('exports two simple documents to SVG and saves them to disk', async () =>
	{
		const { doc } = createDoc()

		doc.create('doc-alpha')
			.page('alpha-page')
			.text('Alpha document')

		doc.create('doc-beta')
			.page('beta-page')
			.text('Beta document')

		const svgByDoc = await doc.toSVG() as Record<string, string>

		expect(Object.keys(svgByDoc)).toEqual(['doc-alpha', 'doc-beta'])

		for (const [docName, svg] of Object.entries(svgByDoc))
		{
			await save(resolve(TEST_OUTPUTS_PATH, `${docName}.svg`), svg)
		}

		const alphaSvgPath = resolve(TEST_OUTPUTS_PATH, 'doc-alpha.svg')
		const betaSvgPath = resolve(TEST_OUTPUTS_PATH, 'doc-beta.svg')

		const alphaSvg = await readFile(alphaSvgPath, 'utf8')
		const betaSvg = await readFile(betaSvgPath, 'utf8')

		expect(alphaSvg).toContain('<svg')
		expect(alphaSvg).toContain('inkscape:label="alpha-page"')
		expect(alphaSvg).toContain('Alpha document')
		expect(alphaSvg).not.toContain('width="0"')

		expect(betaSvg).toContain('<svg')
		expect(betaSvg).toContain('inkscape:label="beta-page"')
		expect(betaSvg).toContain('Beta document')
		expect(betaSvg).not.toContain('width="0"')
	})

	it('exports per-page standalone SVGs via toSVGPages()', async () =>
	{
		const { doc } = createDoc()

		doc.create('paged')
			.page('page-one')
			.text('Page one content')
			.page('page-two')
			.text('Page two content')

		// Single doc -> returns an Array<DocSVGPage>
		const pages = await doc.toSVGPages() as Array<any>

		expect(Array.isArray(pages)).toBe(true)
		expect(pages.length).toBe(2)

		expect(pages[0].name).toBe('page-one')
		expect(pages[1].name).toBe('page-two')

		// A4 landscape default -> 297 x 210 mm
		expect(Math.round(pages[0].widthMm)).toBe(297)
		expect(Math.round(pages[0].heightMm)).toBe(210)
		expect(pages[0].orientation).toBe('landscape')

		// Each entry is a self-contained, single-page <svg> sized to that page
		expect(pages[0].svg).toContain('<svg')
		expect(pages[0].svg).toContain('width="297mm"')
		expect(pages[0].svg).toContain('viewBox="0 0 297 210"')
		expect(pages[0].svg).toContain('inkscape:label="page-one"')
		expect(pages[0].svg).toContain('Page one content')
		// No multi-page combined-document artifacts in a single page export
		expect(pages[0].svg).not.toContain('data-multipage')
		expect(pages[0].svg).not.toContain('inkscape:label="page-two"')

		expect(pages[1].svg).toContain('inkscape:label="page-two"')
		expect(pages[1].svg).toContain('Page two content')
	})

	it('should output the right text size', async () =>
	{
		const { doc } = createDoc()

		doc.create('text-size-check')
			.page('text-size-check')
			.text('Ten millimeter text', { size: '10mm' })
			.text('Five millimeter text', { size: '5mm' })

		const svg = await doc.toSVG() as string

		const expectedTen = pointsToMm(mmToPoints(10) * DOC_TEXT_HEIGHT_TO_FONT_SIZE_FACTOR)
		const expectedFive = pointsToMm(mmToPoints(5) * DOC_TEXT_HEIGHT_TO_FONT_SIZE_FACTOR)
		const fontSizes = Array.from(svg.matchAll(/font-size="([\d.]+)"/g)).map(match => Number(match[1]))

		expect(svg).toContain('height="210mm"')
		expect(svg).not.toContain('font-size="10mm"')
		expect(svg).not.toContain('font-size="5mm"')
		expect(fontSizes.some(size => Math.abs(size - expectedTen) < 0.0001)).toBe(true)
		expect(fontSizes.some(size => Math.abs(size - expectedFive) < 0.0001)).toBe(true)
	})

	it('exports a richer document to SVG and saves it to disk', async () =>
	{
		// Stub the network: this document (and the titleblock it places) loads images by
		// URL, and a live fetch made the test depend on a CMS being up — it fails at the
		// 5s timeout whenever that host is slow or down. The bytes are irrelevant here;
		// what is asserted below is the SVG the document builds around them.
		const realFetch = globalThis.fetch
		globalThis.fetch = (async () => ({
			status: 200,
			arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
			text: async () => '<svg></svg>',
		})) as any

		try {

		const { doc } = createDoc()

        // make a isometric drawing too
        const modeler = new Modeler();
        await modeler.load();

        const iso = (modeler.box(10,20,30) as any).iso();

		doc.create('test')
			.page('test')
			.text('Hello from archiyou!', { size: '10mm' })
			.pivot(0.5, 0)
			.position(0.5, 0.5)
			.text('Small text', { size: '5mm' })
			.position(1, 0)
			.titleblock({ title: 'Test Document', designer: 'Archiyou' })
			.image('https://cms.shopxyz.nl/uploads/archiyou_about_8d54d26442.jpg')
			.width(0.5)
			.height(0.5)
			.position(0.5, 0.0)
            // iso view
            .view('iso')
            .shapes(iso as SmartShapeCollection)
            .width(0.5)
            .height(0.5);

		const svg = await doc.toSVG() as string
		const svgPath = resolve(TEST_OUTPUTS_PATH, 'test.rich.svg')

		await save(svgPath, svg)

		const savedSvg = await readFile(svgPath, 'utf8')

		expect(savedSvg).toContain('<svg')
		expect(savedSvg).toContain('width="297mm"')
		expect(savedSvg).toContain('height="210mm"')
		expect(savedSvg).toContain(`font-family="${DOC_DEFAULT_SVG_FONT_FAMILY}"`)
		expect(savedSvg).toContain('font-size="9"')
		expect(savedSvg).toContain('font-size="4.5"')
		expect(savedSvg).toContain('Hello from archiyou!')
		expect(savedSvg).toContain('Test Document')

		} finally { globalThis.fetch = realFetch }
	})

	it('exports a mesh-mode document pipeline view built from collection iso()', async () =>
	{
		const { doc } = createDoc()

		const modeler = new Modeler()
		await modeler.load()
		modeler.box(10, 20, 30)
		const sceneShapes = modeler.all()

		doc.create('mesh-pipeline')
			.pipeline(function()
			{
				return {
					iso: sceneShapes.iso([1, -1, 1]),
				}
			})
			.page('main')
			.view('iso')
			.shapes('iso')
			.width(0.5)
			.height(0.5)

		const svg = await doc.toSVG() as string

		expect(svg).toContain('<svg')
		expect(svg).not.toContain('ShapeCollection::toSVG() — nothing 2D to draw')
	})

	it('exports a mesh-mode pipeline view built from a collection of copied subcollections', async () =>
	{
		const { doc } = createDoc()

		const modeler = new Modeler()
		await modeler.load()

		const left = modeler.collection(
			modeler.box(10, 20, 30),
			modeler.box(5, 10, 15).move(20, 0, 0),
		)
		const right = left.copy().move(40, 0, 0)

		doc.create('mesh-subcollections')
			.pipeline(function()
			{
				const combined = modeler.collection(left.copy(), right.copy())
				return {
					iso: combined.iso([1, -1, 1]),
				}
			})
			.page('main')
			.view('iso')
			.shapes('iso')
			.width(0.5)
			.height(0.5)

		const svg = await doc.toSVG() as string

		expect(svg).toContain('<svg')
		expect(svg).not.toContain('ShapeCollection::toSVG() — nothing 2D to draw')
	})
	it('names the titleblock texts as variables, set on every page at once', async () =>
	{
		const { doc } = createDoc()

		doc.create('titled')
			.page('one')
			.titleblock({ title: 'Old title', designer: 'Someone' })
			.page('two')
			.titleblock({ title: 'Old title', designer: 'Someone' })
			.set('titleblock:title', 'New title')
			.set('titleblock:designer', 'Someone else')
			.set('titleblock:designLicense', 'CC0')

		const pages = await doc.toSVGPages() as Array<any>
		pages.forEach(page =>
		{
			expect(page.svg).toContain('New title')
			expect(page.svg).not.toContain('Old title')
			expect(page.svg).toContain('Someone else')
			expect(page.svg).toContain('CC0')
		})

		const vars = Object.keys(doc.getDoc('titled')._variables)
		expect(vars).toEqual(expect.arrayContaining([
			'titleblock:title', 'titleblock:designer', 'titleblock:designLicense', 'titleblock:manualLicense',
			'titleblock:logoUrl', 'titleblock:version', 'titleblock:metrics', 'titleblock:params',
		]))
	})

	it('positions by alignment words, as pivot() reads them', () =>
	{
		const { doc } = createDoc()
		const d = doc.create('aligned').page('sheet').text('A')
		const container = () => doc.getDoc('aligned')!._activeContainer as any

		d.position('topright').pivot('topright')
		expect(container()._position).toEqual([1, 1])
		expect(container()._pivot).toEqual([1, 1])

		// what is not said is centered, in any order and case
		d.position('bottom').pivot('centerLeft')
		expect(container()._position).toEqual([0.5, 0])
		expect(container()._pivot).toEqual([0, 0.5])

		// the two-argument form is unchanged
		d.position('right', 'top')
		expect(container()._position).toEqual([1, 1])
	})

	describe('image sizing', () =>
	{
		const realFetch = globalThis.fetch
		afterEach(() => { globalThis.fetch = realFetch })

		// 300x100 PNG header (signature + IHDR), enough to read the size from
		const PNG_300x100 = new Uint8Array([137,80,78,71,13,10,26,10, 0,0,0,13, 73,72,68,82, 0,0,1,44, 0,0,0,100, 8,6,0,0,0])
		const SVG_200x100 = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100"/></svg>'

		function stubImages()
		{
			globalThis.fetch = (async () => ({
				status: 200,
				arrayBuffer: async () => PNG_300x100.buffer,
				text: async () => SVG_200x100,
			})) as any
		}

		/** width/height of the image content in the page svg */
		function imageSize(svg:string):[number, number]
		{
			const m = svg.match(/<(?:svg|image) x="0" y="0" width="([\d.]+)" height="([\d.]+)"/)
			return [Number(m[1]), Number(m[2])]
		}

		it('reads the aspect ratio from svg, png and jpg data', () =>
		{
			expect(imageAspectRatio(SVG_200x100, 'svg')).toBe(2)
			expect(imageAspectRatio('<svg width="30mm" height="10mm"></svg>', 'svg')).toBe(3)
			expect(imageAspectRatio(`data:image/png;base64,${Buffer.from(PNG_300x100).toString('base64')}`, 'png')).toBe(3)
			// SOI, APP0 (len 4), SOF0 with height 50, width 100
			const jpg = new Uint8Array([0xFF,0xD8, 0xFF,0xE0,0,4,0,0, 0xFF,0xC0,0,17,8, 0,50, 0,100, 3])
			expect(imageAspectRatio(Buffer.from(jpg).toString('base64'), 'jpg')).toBe(2)
			expect(imageAspectRatio('<svg></svg>', 'svg')).toBeUndefined()
		})

		it('derives the height of an image from its width, so pivot places the image itself', async () =>
		{
			stubImages()
			const { doc } = createDoc()
			doc.create('img-auto-height')
				.page('cover')
				.image('https://example.test/auto-height-logo.svg')
				.width(0.5)
				.pivot(0.5, 0)
				.position(0.5, 0.5)

			const svg = await doc.toSVG() as string
			const [w, h] = imageSize(svg)
			expect(h).toBeCloseTo(w / 2, 3)

			// bottom center on the page center: the image is on the page
			const [tx, ty] = svg.match(/translate\(([\d.-]+),([\d.-]+)\)/).slice(1).map(Number)
			expect(ty).toBeGreaterThan(0)
			expect(ty + h).toBeCloseTo(105, 3) // A4 landscape: page center at 105mm
			expect(tx + w/2).toBeCloseTo(148.5, 3)
		})

		it('derives the width from the height, and keeps both when both are set', async () =>
		{
			stubImages()
			const { doc } = createDoc()
			doc.create('img-auto-width')
				.page('p1')
				.image('https://example.test/auto-width-photo.png')
				.height('20mm')
				.page('p2')
				.image('https://example.test/auto-width-photo.png')
				.width('30mm')
				.height('8mm')

			// NOTE: ratios only - '20mm' does not come out as exactly 20mm (units resolve against page, apply to content area)
			const pages = await doc.toSVGPages() as Array<any>
			const [w1, h1] = imageSize(pages[0].svg)
			const [w2, h2] = imageSize(pages[1].svg)
			expect(w1 / h1).toBeCloseTo(3, 3)
			expect(w2 / h2).not.toBeCloseTo(3, 1) // box kept: the image is fitted into it
		})
	})
})

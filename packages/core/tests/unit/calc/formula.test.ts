/** Formulas in table cells: '=area * pricem2' works out in the run, stays a formula in the
 *  workbook, and keeps working out on the HTML page when a value is changed there. */
import { describe, it, expect } from 'vitest'
import { inflateRawSync } from 'node:zlib'
import { JSDOM } from 'jsdom'
import { Table } from '../../../src/calc/Table'
import { Calc } from '../../../src/calc/Calc'
import { parseFormula, evaluateFormula, formulaToExcel } from '../../../src/calc/formula'

/** Read the files of a zip (an .xlsx) as text, from its central directory */
function unzipText(buffer:ArrayBuffer):Record<string, string>
{
    const b = Buffer.from(buffer)
    const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    const count = b.readUInt16LE(eocd + 10)
    const files:Record<string, string> = {}
    let p = b.readUInt32LE(eocd + 16)
    Array.from({ length: count }).forEach(() =>
    {
        const method = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20)
        const nameLen = b.readUInt16LE(p + 28), extraLen = b.readUInt16LE(p + 30), commentLen = b.readUInt16LE(p + 32)
        const local = b.readUInt32LE(p + 42)
        const name = b.toString('utf8', p + 46, p + 46 + nameLen)
        const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28)
        const data = b.subarray(start, start + size)
        files[name] = (method === 8 ? inflateRawSync(data) : data).toString('utf8')
        p += 46 + nameLen + extraLen + commentLen
    })
    return files
}

const value = (text:string, row:Record<string, any> = {}, vars:Record<string, any> = {}) =>
    evaluateFormula(parseFormula(text), { get: p => p.length === 1 && p[0]! in row ? row[p[0]!] : p.reduce((v:any, k) => v?.[k], vars), column: () => [] })

const offer = () => new Table([
    { item: 'walls', area: 100, pricem2: 50, price: '=area * pricem2' },
    { item: 'roof', area: 80, pricem2: 65, price: '=area * pricem2' },
])

describe('a formula', () =>
{
    it('works out sums, comparisons and choices, as a spreadsheet does', () =>
    {
        const row = { area: 100, pricem2: 50 }
        expect(value('=area * pricem2', row)).toBe(5000)
        expect(value('=area < 100 ? 50 : 60', row)).toBe(60)
        expect(value('=if(area >= 100, "large", "small")', row)).toBe('large')
        expect(value('=(area + 20) * 2 - 10 / 4', row)).toBe(237.5)
        expect(value('=round(area / 3, 2) + min(1, 2) + max(3, 4) + abs(-1)', row)).toBe(39.33)
        expect(value('=area > 50 && pricem2 != 40 || !true', row)).toBe(true)
        expect(value('=0.1 + 0.2')).toBe(0.3)
        expect(value('=price * (1 + margins.labor / 100)', { price: 100 }, { margins: { labor: 10 } })).toBe(110)
    })

    it('knows nothing else: no calls, no properties, no assignments, nothing after it', () =>
    {
        expect(() => parseFormula('=alert(1)')).toThrow(/a formula knows if\(\), round\(\)/)
        expect(() => parseFormula('=area["constructor"]')).toThrow(/by name only/)
        expect(() => parseFormula('=area = 5')).toThrow(/is not something a formula knows/)
        expect(() => parseFormula('=area * 2; fetch(x)')).toThrow(/after the formula/)
        expect(() => parseFormula('=(() => 1)()')).toThrow(/a formula knows/)
        expect(() => parseFormula('=`x`')).toThrow(/is not something a formula knows/)
        expect(() => parseFormula('=area **')).toThrow(/is not a formula/)
        expect(() => parseFormula('=')).toThrow(/empty/)
    })

    it('is written as an Excel formula, brackets only where they are needed', () =>
    {
        const refs = { ref: (p:string[]) => ({ area: 'B2', pricem2: 'C2', price: 'D2' } as any)[p[0]!] ?? `values!$B$${p.length + 1}`, range: (c:string) => `D$2:D$9` }
        const xl = (t:string) => formulaToExcel(parseFormula(t), refs)
        expect(xl('=area * pricem2')).toBe('B2*C2')
        expect(xl('=area < 100 ? 50 : 60')).toBe('IF(B2<100,50,60)')
        expect(xl('=(area + pricem2) * price')).toBe('(B2+C2)*D2')
        expect(xl('=area - (pricem2 - price)')).toBe('B2-(C2-D2)')
        expect(xl('=area / (pricem2 * price)')).toBe('B2/(C2*D2)')
        expect(xl('=area == 1 && price != 2 || !true')).toBe('OR(AND(B2=1,D2<>2),NOT(TRUE))')
        expect(xl('=round(sum(price) * margins.labor / 100, 2)')).toBe('ROUND(SUM(D$2:D$9)*values!$B$3/100,2)')
        expect(xl(`='a "b"'`)).toBe('"a ""b"""')
        expect(xl(`=if(area > 1, 'if(', "x")`)).toBe('IF(B2>1,"if(","x")')
    })
})

describe('a table with formulas', () =>
{
    it('works out the cells that hold a formula, and the columns that have one', () =>
    {
        const t = offer()
        expect(t.toDataColumn('price')).toEqual([5000, 5200])
        expect(t.cellFormula(0, 'price')).toBe('=area * pricem2')
        t.vars({ vat: 21 }).formula('total', '=price * (1 + vat / 100)')
        expect(t.toDataColumn('total')).toEqual([6050, 6292])
        expect(t.formulas()).toEqual({ total: '=price * (1 + vat / 100)' })
        t.vars({ vat: 9 })
        expect(t.toDataColumn('total')).toEqual([5450, 5668])
        // a row added later is worked out too, with its own formula or its column's
        t.addRow({ item: 'floor', area: 10, pricem2: 10, price: 7 })
        expect(t.toDataColumn('total')).toEqual([5450, 5668, 7.63])
        // '\=' is text
        expect(new Table([{ a: '\\=b' }]).toDataColumn('a')).toEqual(['=b'])
    })

    it('takes rows of values, with the columns named after', () =>
    {
        const calc = new Calc()
        calc.setArchiyou({} as any)
        const t = calc.table('lines', [[100, 50, '=area * pricem2'], [80, 65, '=area * pricem2 * 2']], ['area', 'pricem2', 'price']) as Table
        expect(t.toDataColumn('price')).toEqual([5000, 10400])
        expect(() => calc.table('wrong', [[1, '=aera * 2']], ['area', 'double'])).toThrow(/Table 'wrong', row 1, column 'double': formula '=aera \* 2': no column or value named 'aera'/)
    })

    it('says so when a formula needs its own value', () =>
    {
        const t = new Table([{ a: 1, b: 2, c: 3 }])
        expect(() => t.formula('b', '=a + c').formula('c', '=b * 2')).toThrow(/needs its own value, through b → c/)
    })

    it('reads the make settings when nothing else has the name', () =>
    {
        const t = new Table([{ price: 100 }])
        ;(t as any)._db = { _archiyou: { modeler: { make: { settings: () => ({ vat: 21, margins: { labor: 10 } }) } } } }
        t.formula('incl', '=price * (1 + vat / 100) * (1 + margins.labor / 100)')
        expect(t.toDataColumn('incl')).toEqual([133.1])
        // its own values come first
        t.vars({ vat: 0 })
        expect(t.toDataColumn('incl')).toEqual([110])
    })

    it('works out its footers: a column stands for its total there', () =>
    {
        const t = offer().vars({ vat: 21 })
        t.footer({ item: 'Total', price: 'sum' }).footer({ item: 'VAT', price: '=price * vat / 100' })
        expect(t.computeFooterRows().map(f => f.values.price)).toEqual([10200, 2142])
    })

    it('keeps its formulas in the workbook, the values they read on a sheet of their own', async () =>
    {
        const t = offer().vars({ vat: 21 })
        t.footer({ item: 'Total', price: 'sum' }).footer({ item: 'VAT', price: '=price * vat / 100' })
        const files = unzipText(await t.toExcel())
        const sheet = files['xl/worksheets/sheet1.xml']!
        expect(sheet).toContain('<f>B2*C2</f>')
        expect(sheet).toContain('<f>B3*C3</f>')
        expect(sheet).toContain('<f>SUM(D$2:D$3)</f>')
        expect(sheet).toContain('<f>SUM(D$2:D$3)*values!$B$2/100</f>')
        expect(files['xl/workbook.xml']).toMatch(/<sheet name="values"/)
        expect(files['xl/sharedStrings.xml']).toContain('vat')
        // a number format on a column whose footer leaves a cell empty
        const formatted = offer().style({ columns: { area: { format: '#,##0.00' } } }).footer({ item: 'Total', price: 'sum' })
        expect(unzipText(await formatted.toExcel())['xl/worksheets/sheet1.xml']).toContain('<f>SUM(D$2:D$3)</f>')
        // a table without formulas is written as it was: one sheet
        expect(unzipText(await new Table([{ a: 1 }]).toExcel())['xl/workbook.xml']).not.toContain('values')
    })

    it('keeps working out on its page: change a number and what depends on it follows', () =>
    {
        const t = offer().vars({ vat: 21 })
        t.footer({ item: 'Total', price: 'sum' }).footer({ item: 'VAT', price: '=price * vat / 100' })
        const dom = new JSDOM(t.toHtml('Offer'), { runScripts: 'dangerously' })
        const doc = dom.window.document
        const text = (sel:string) => doc.querySelector(sel)!.textContent
        expect(text('td[data-r="0"][data-c="price"]')).toBe('5000')
        expect(text('td[data-fr="1"][data-c="price"]')).toBe('2142')
        const set = (sel:string, v:string) =>
        {
            const input = doc.querySelector(sel) as HTMLInputElement
            input.value = v
            input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        }
        set('input[data-r="0"][data-c="area"]', '120')
        expect(text('td[data-r="0"][data-c="price"]')).toBe('6000')
        expect(text('td[data-fr="0"][data-c="price"]')).toBe('11200')
        set('input[data-v="vat"]', '9')
        expect(text('td[data-fr="1"][data-c="price"]')).toBe('1008')
        // text a formula gives is not run: it only goes in as text
        const odd = new Table([{ a: 1, b: '="</script><script>alert(1)</script>"' }])
        expect(odd.toHtml()).not.toContain('</script><script>alert')
        // without formulas the page is as it was: no fields, no script
        expect(new Table([{ a: 1 }]).toHtml()).not.toContain('<script')
    })

    it('shows its page with the look of its style: number formats in its locale, title, caption, columns', () =>
    {
        const t = new Table([{ part: 'A', product: 'Stud', size: '38 x 140, 38 x 235', area: 12.3456, price: 1234.5 }, { part: 'B', product: 'Board', size: '12 x 1200', area: 8, price: 99999.123 }])
            .style({ locale: 'nl-NL', title: 'Walls', caption: '2 parts',
                columns: { part: { badge: true, under: 'product' }, size: { wrap: true }, area: { format: '#,##0.00', label: 'Oppervlak' }, price: { format: '"€ "#,##0.00', fill: '#0e4e8a' } } })
            .footer({ part: 'Total', area: 'sum', price: 'sum' })
        const page = t.toHtml('ignored')
        const doc = new JSDOM(page).window.document
        expect(doc.documentElement.lang).toBe('nl-NL')
        expect(doc.title).toBe('Walls')
        expect(doc.querySelector('.caption')!.textContent).toBe('2 parts')
        // numbers in the column's format and the locale, also the totals; no stray floats
        expect(page).toContain('12,35')
        expect(page).toContain('€ 99.999,12')
        expect(page).toContain('20,35')
        expect(page).not.toContain('20.3455')
        // the product is written under the part (no column of its own), the part a badge
        expect([...doc.querySelectorAll('th')].map(th => th.textContent)).toEqual(['part', 'size', 'Oppervlak', 'price'])
        expect(doc.querySelector('td .badge')!.textContent).toBe('A')
        expect(doc.querySelector('td .under')!.textContent).toBe('Stud')
        expect(doc.querySelectorAll('td .piece').length).toBe(3) // after its comma: 2 in the first row, 1 in the second
        // a style is a class with its rule in the page's style sheet, never inline
        expect(page).not.toMatch(/style="/)
        expect(page).toMatch(/background: #0e4e8a/)
        // number headers stand over their numbers
        expect(page).toMatch(/text-align: right/)
        // a page without a locale is English
        expect(new JSDOM(new Table([{ a: 1 }]).toHtml()).window.document.documentElement.lang).toBe('en')
    })

    it('takes numbers typed as the user writes them on its page, and shows them in the format', () =>
    {
        const t = offer().vars({ vat: 21 }).style({ locale: 'nl-NL', columns: { price: { format: '#,##0.00' }, area: { format: '#,##0.0' } },
            vars: { vat: { label: 'Btw (%)' } }, texts: { values: 'Waarden' } })
        t.footer({ item: 'Total', price: 'sum' }).footer({ item: 'VAT', price: '=price * vat / 100' })
        const dom = new JSDOM(t.toHtml('Offer'), { runScripts: 'dangerously' })
        const doc = dom.window.document
        const text = (sel:string) => doc.querySelector(sel)!.textContent
        const area = doc.querySelector('input[data-r="0"][data-c="area"]') as HTMLInputElement
        expect(area.value).toBe('100,0')
        expect(text('td[data-r="0"][data-c="price"]')).toBe('5000,00'.replace('5000', '5.000'))
        expect(doc.querySelector('h2')!.textContent).toBe('Waarden')
        expect(doc.querySelector('table.values td')!.textContent).toBe('Btw (%)')
        area.value = '120,5'
        area.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        expect(text('td[data-r="0"][data-c="price"]')).toBe('6.025,00')
        expect(text('td[data-fr="0"][data-c="price"]')).toBe('11.225,00')
        area.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
        expect(area.value).toBe('120,5')
        // a dot is a decimal point too
        area.value = '99.5'
        area.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        expect(text('td[data-r="0"][data-c="price"]')).toBe('4.975,00')
    })

    it('keeps alternatives of a row: the chosen one is the row, the others can be picked', async () =>
    {
        const t = offer()
        t.addAlternatives([
            { item: 'facade', area: 40, pricem2: 100, price: '=area * pricem2' },
            { item: 'facade', area: 40, pricem2: 70, price: '=area * pricem2' },
        ], { labels: ['Larch', 'Thermowood'], column: 'item', compare: 'price' })
        t.footer({ item: 'Total', price: 'sum' })
        // the chosen alternative is the row: worked out and in the totals
        expect(t.toData().map((r: any) => r.price)).toEqual([5000, 5200, 4000])
        expect(t.computeFooterRows()[0]!.values.price).toBe(14200)
        const alts = t.alternatives()
        expect(alts).toHaveLength(1)
        expect(alts[0]).toMatchObject({ row: 2, labels: ['Larch', 'Thermowood'], chosen: 0, column: 'item', compare: 'price' })
        // the others are worked out too
        expect(alts[0]!.rows.map((r: any) => r.price)).toEqual([4000, 2800])
        t.choose('facade', 'Thermowood')
        expect(t.computeFooterRows()[0]!.values.price).toBe(13000)
        expect(t.alternatives()[0]!.chosen).toBe(1)
        expect(() => t.choose('facade', 'Brick')).toThrow(/There are: Larch, Thermowood/)
        expect(() => t.choose('roof', 0)).toThrow(/no row with alternatives/)
        // a row already in the table can get them: it is the first alternative
        const w = offer().addAlternatives([{ item: 'walls', area: 100, pricem2: 30, price: '=area * pricem2' }],
            { row: 'walls', column: 'item', labels: ['Timber frame', 'Straw'], compare: 'price' })
        expect(w.toData().map((r: any) => r.item)).toEqual(['walls', 'roof'])
        expect(w.alternatives()[0]).toMatchObject({ row: 0, labels: ['Timber frame', 'Straw'], chosen: 0 })
        expect((w.alternatives()[0]!.rows[1] as any).price).toBe(3000)
        expect(() => w.addAlternatives([{ item: 'x' }], { row: 'walls', column: 'item' })).toThrow(/has alternatives already/)
        expect(() => w.addAlternatives([{ item: 'x' }], { row: 'floor', column: 'item' })).toThrow(/no row "floor"/)
        // sorting takes them along
        t.sort('item')
        expect(t.alternatives()[0]!.row).toBe(0)

        // on its page: a select, what each costs more or less, and the totals follow the choice
        const u = offer().addAlternatives([{ item: 'facade', area: 40, pricem2: 100, price: '=area * pricem2' }, { item: 'facade', area: 40, pricem2: 70, price: '=area * pricem2' }],
            { labels: ['Larch', 'Thermowood'], column: 'item', compare: 'price' }).footer({ item: 'Total', price: 'sum' })
        const dom = new JSDOM(u.toHtml('Offer'), { runScripts: 'dangerously' })
        const doc = dom.window.document
        const total = () => doc.querySelector('td[data-fr="0"][data-c="price"]')!.textContent
        const select = () => doc.querySelector('tr:not([hidden]) select') as HTMLSelectElement
        expect(doc.querySelectorAll('tr[hidden]').length).toBe(1)
        expect([...select().options].map(o => o.textContent)).toEqual(['Larch', 'Thermowood (− 1200)'])
        expect(total()).toBe('14200')
        select().value = '1'
        select().dispatchEvent(new dom.window.Event('change', { bubbles: true }))
        expect(total()).toBe('13000')
        expect([...select().options].map(o => o.textContent)).toEqual(['Larch (+ 1200)', 'Thermowood'])
        expect(doc.querySelectorAll('tr[hidden]').length).toBe(1)
        // the hidden alternative keeps working: change its row and pick it back
        select().value = '0'
        select().dispatchEvent(new dom.window.Event('change', { bubbles: true }))
        expect(total()).toBe('14200')

        // in the workbook: a sheet with every alternative, its price a formula of its own row
        const files = unzipText(await u.toExcel())
        expect(files['xl/workbook.xml']).toMatch(/<sheet name="alternatives"/)
        expect(files['xl/worksheets/sheet2.xml']).toContain('<f>E2*F2</f>')
        expect(files['xl/worksheets/sheet2.xml']).toContain('<f>E3*F3</f>')
        expect(files['xl/sharedStrings.xml']).toContain('Thermowood')
    })

    it('shows a value the formulas read in a footer row, where it is changed', async () =>
    {
        const t = offer().vars({ vat: 21, margin: 10 }).style({ vars: { margin: { hidden: true } } })
            .formula('price', '=area * pricem2 * (1 + margin / 100)')
        t.footer({ item: 'Total', price: 'sum' }).footer({ item: 'VAT', area: { var: 'vat', format: '0' }, pricem2: '%', price: '=price * vat / 100' })
        expect(t.computeFooterRows()[1]!.values).toMatchObject({ item: 'VAT', area: 21, pricem2: '%' })
        const dom = new JSDOM(t.toHtml('Offer'), { runScripts: 'dangerously' })
        const doc = dom.window.document
        const field = doc.querySelector('tfoot input[data-v="vat"]') as HTMLInputElement
        expect(field.value).toBe('21')
        // under the table only what is not in it and not hidden: nothing here
        expect(doc.querySelector('h2')).toBeNull()
        field.value = '9'
        field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        // the rows' own formulas: 10200 at 9 %
        expect(doc.querySelector('td[data-fr="1"][data-c="price"]')!.textContent).toBe('918')
        // the workbook's formulas refer to that cell, not to the values sheet
        const files = unzipText(await t.toExcel())
        expect(files['xl/worksheets/sheet1.xml']).toContain('<f>SUM(D$2:D$3)*$B$5/100</f>')
    })

    it('has options: named choices that set the values its formulas read', async () =>
    {
        const t = new Table([{ item: 'walls', work: 100, own: 30, price: '=own + if(scenario.work, work, 0)' }])
        t.option('scenario', { label: 'Scenario', choices: { 'Full service': { work: 1 }, 'DIY': { work: 0 } } })
        expect(t.option('scenario')).toBe('Full service')
        expect((t.toData()[0] as any).price).toBe(130)
        t.option('scenario', 'DIY')
        expect((t.toData()[0] as any).price).toBe(30)
        expect(() => t.option('scenario', 'Half')).toThrow(/There are: Full service, DIY/)
        t.option('scenario', 'Full service')
        const dom = new JSDOM(t.toHtml('Offer'), { runScripts: 'dangerously' })
        const doc = dom.window.document
        const select = doc.querySelector('select[data-o="0"]') as HTMLSelectElement
        expect(select.closest('label')!.textContent).toContain('Scenario')
        select.value = 'DIY'
        select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
        expect(doc.querySelector('td[data-r="0"][data-c="price"]')!.textContent).toBe('30')
        // the workbook names the chosen one and the others
        expect(unzipText(await t.toExcel())['xl/sharedStrings.xml']).toContain('Full service / DIY')
    })

    it('keeps a hidden column for its formulas, off its page and last in the workbook', async () =>
    {
        const t = new Table([{ item: 'wall', 'price per m2': 50, area: 10, price: '=area * col("price per m2")' }])
            .style({ columns: { 'price per m2': { hidden: true } } })
        const doc = new JSDOM(t.toHtml('x')).window.document
        expect([...doc.querySelectorAll('th')].map(th => th.textContent)).toEqual(['item', 'area', 'price'])
        expect(doc.querySelector('td[data-c="price"]')!.textContent).toBe('500')
        const sheet = unzipText(await t.toExcel())['xl/worksheets/sheet1.xml']
        // item, area, price, then the hidden one: the formula refers to it there
        expect(sheet).toContain('<f>B2*D2</f>')
    })
})

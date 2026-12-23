/**
 *  A small make database for the scripts these tests run, so a part list (make.parts().list(),
 *  in the 'spec' document of every design) works here. The real one is a snapshot of a Google
 *  Sheet and is not in the repo; a script that asks for its products needs that one.
 */
import { snapshotFromTables } from '../../src/make/db'

export function makeDbContent()
{
    const snapshot = snapshotFromTables({
        version: '2026-12-23.1',
        date: new Date('2026-12-23T10:00:00Z'),
        source: { sheet: 'test', title: 'TEST' },
        tables: {
            materials: [
                ['material_id', 'name', 'application', 'density (kg/m3)', 'thermal conductivity λ (W/(m·K))'],
                ['softwood_structural', 'Spruce C24', 'structural_timber', 450, 0.13],
            ],
            products: [
                ['product_group', 'product_id', 'term', 'type', 'short', 'form', 'material', 'thickness', 'width', 'height', 'length', 'price', 'price unit', 'price per base unit', 'price per m2'],
                ['SLS', 'sls-38x140', 'Structural stud C24 38x140', 'Structural stud', 'SLS', 'beam', 'softwood_structural', '', 38, 140, 5400, 2, 'm', 10.8, ''],
            ],
            operations: [
                ['name', 'phase', 'work unit', 'time (seconds)', 'cost (EUR per work unit)'],
                ['crosscut', 'preparation', 'pcs', 90, 1.5],
            ],
            recipes: [
                ['form', 'product_group', 'operation', 'phase', 'per', 'factor'],
                ['', 'SLS', 'crosscut', '', 'pcs', 2],
            ],
        },
        settings: {
            'settings.rate_labor': 40, 'settings.labor_factor': 1, 'outputs.waste': [['beam', 0.1]],
            'outputs.margins.material': 10, 'outputs.margins.labor': 10, 'outputs.margins.general': 0,
        },
    })
    const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).buffer
    return { 'make-db:latest': { kind: 'make-db', id: 'latest', bytes, version: snapshot.version, via: 'public' } }
}

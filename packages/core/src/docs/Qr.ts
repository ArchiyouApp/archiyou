import type { ContainerData, ContainerContent, PageSVGContext } from './types'
import { Container } from './Container'

import { encode } from 'uqr'

/** Error correction: 'M' takes some ink and dirt on a printed plan (15% of the code) and
 *  keeps the code small enough for a corner of a title block. */
const QR_ECC = 'M';
/** White modules around the code: scanners need a quiet zone. Two is enough on white paper. */
const QR_QUIET_MODULES = 2;

//// MAIN CLASS ////

/**
 * A QR code on a page: a link a phone opens from the printed plans (the title block's share
 * link, plans/COMMUNITY.md). Drawn as one SVG path of its dark modules on a white square, so
 * the PDF gets vectors that stay sharp at any print size. Square: the smaller of its width
 * and height is the code's size, centered in the container.
 */
export class Qr extends Container
{
    _data:string;

    constructor(data:string)
    {
        super();
        this._type = 'qr';
        this._data = data;
    }

    /** The modules of the code (true is dark), without the quiet zone. */
    modules():Array<Array<boolean>>
    {
        return encode(this._data, { ecc: QR_ECC, border: 0 }).data;
    }

    //// OUTPUT: SVG ////

    async _toSVGContent(_ctx: PageSVGContext, wMm: number, hMm: number): Promise<string>
    {
        if (!this._data) return '';
        const fmt = (n: number) => +n.toFixed(4);
        const modules = this.modules();
        const count = modules.length + 2 * QR_QUIET_MODULES;
        const side = Math.min(wMm, hMm);
        const unit = side / count;
        const x0 = (wMm - side) / 2;
        const y0 = (hMm - side) / 2;

        // Runs of dark modules per row: one rectangle each, all in one path
        const path = modules.map((row, y) =>
            row.reduce((acc, dark, x) =>
            {
                if (dark && (x === 0 || !row[x - 1])) acc.start = x;
                if (dark && (x === row.length - 1 || !row[x + 1]))
                {
                    const left = x0 + (acc.start + QR_QUIET_MODULES) * unit;
                    const top = y0 + (y + QR_QUIET_MODULES) * unit;
                    acc.d.push(`M${fmt(left)} ${fmt(top)}h${fmt((x - acc.start + 1) * unit)}v${fmt(unit)}h${fmt(-(x - acc.start + 1) * unit)}z`);
                }
                return acc;
            }, { start: 0, d: [] as string[] }).d.join(''),
        ).join('');

        return `<rect x="${fmt(x0)}" y="${fmt(y0)}" width="${fmt(side)}" height="${fmt(side)}" fill="white"/>`
            + `<path d="${path}" fill="black" shape-rendering="crispEdges"/>`;
    }

    //// OUTPUT: DATA ////

    async toData():Promise<ContainerData>
    {
        return {
            ...this._toContainerData(),
            content: {
                data: this._data,
                settings: { ecc: QR_ECC, quietModules: QR_QUIET_MODULES },
            } as ContainerContent,
        }
    }
}

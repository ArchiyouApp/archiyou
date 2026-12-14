import { Docs } from './Docs'
import { Document } from './Document'
import { View } from './View'
import type { PageSide, WidthHeightInput, PageData, DocUnits, PageSize, PageOrientation, AnyPageContainer, ValueWithUnitsString, PageSVGContext } from './types'
import { isPageSize, isAnyPageContainer, isContainerPositionCoordRel } from './typeguards'
import { convertValueFromToUnit, escapeXml } from './utils'
import { PAGE_SIZE_TO_WIDTH_HEIGHT_MM } from '../constants'

/** The page sizes, for error messages */
export const PAGE_SIZES_TEXT = 'A0-A7, Letter, Legal, Tabloid, ANSI_A-ANSI_E, ARCH_A-ARCH_E, ARCH_E1';
 

//// PAGE CLASS ////

export class Page 
{
    //// SETTINGS ////
    DEFAULT_PADDING:WidthHeightInput = '1cm';
    DEFAULT_SIZE:PageSize = 'A4';
    //// END SETTINGS ////

    name:string;
    _docs:Docs; // main Docs module
    _doc:Document; // doc instance to which this page belongs
    _units:DocUnits; // taken from _docs module and _doc
    _size:PageSize; // page size (A0-A7, Letter, ANSI_A-E, ARCH_A-E1 ...)
    _width:number; // in doc units (mm,cm,inch)
    _height:number;
    _orientation:PageOrientation = 'landscape';
    _padding:Array<number>; // relative to [width,height]
    _containers:Array<AnyPageContainer> = [];
    /** The layout warnings given already (see _warnOverlaps) */
    _warned:Set<string> = new Set();
    _variables: {[key:string]:any} = {}; // template variables

    constructor(doc:Docs, DocDocumentName:Document, name:string)
    {
        this.name = name;
        this._docs = doc;
        this._doc = DocDocumentName;
        this.setDefaultsFromDoc();
        this.setDefaults();
    }

    /** Inherit settings from Document and Doc parents */
    setDefaultsFromDoc()
    {
        /** Set defaults from Document */
        this._units = this._doc._units || this._docs.DOC_UNITS_DEFAULT;
        this._orientation = this._doc._pageOrientation || this._docs.PAGE_ORIENTATION_DEFAULT;
        this.size(this._doc._pageSize || this._docs.PAGE_SIZE_DEFAULT);
    }

    setDefaults()
    {
        this.padding(this.DEFAULT_PADDING);
    }

    size(size:PageSize)
    {
        if(!isPageSize(size)){ throw new Error(`Doc::pageSize: Invalid page size "${size}". Use: ${PAGE_SIZES_TEXT}`);}
        this._size = size;
        this._sizeToWidthHeight(this._size); // set width and height in Document units
    }

    /** Set width of Page in Document units */
    width(n:WidthHeightInput):Page
    {
        if (typeof n === 'number')
        {
            this._width = n;
            return this;
        }
        else if(typeof n === 'string')
        {
            const m = n.match(/[\d\.]+/); // strip all units etc.
            if (m && m[0])
            {
                this._width = parseFloat(m[0]);
                return this;
            }
        }
        throw new Error(`Page::width(): Invalid value for width: "${n}". Supply a number (in Document units)`)
    }

    /** Set height of Page in Document units */
    height(n:WidthHeightInput):Page
    {
        if (typeof n === 'number')
        {
             this._height = n;
             return this;
        }
        else if(typeof n === 'string')
        {
            const m = n.match(/[\d\.]+/); // strip all units etc. We don't care for now. TODO: make more robust
            if (m && m[0])
            {
                this._width = parseFloat(m[0]);
                return this;
            }
        }
        throw new Error(`Page::width(): Invalid value for width: "${n}". Supply a number (in Document units)`)
    }

    orientation():Page
    {
        // TODO
        return this;
    }

    /** Set padding width (left and right) and height (top and bottom) 
     *  Use relative width/height ([0-1]), number with percentage (5%) or number with real units ('1cm','0.5"')
    */
    padding(w:WidthHeightInput, h?:WidthHeightInput):Page
    {
        // only resolved size needed, padding is always relative to page
        const paddingX = this._doc._resolveWidthHeightInput(w, this, 'width')[0];
        const paddingY = this._doc._resolveWidthHeightInput((h || w), this, 'height')[0];

        if( (paddingX > 0.5 || paddingX < 0) || (paddingY > 0.5 || paddingY < 0))
        {
            throw new Error(`Page::padding(): Cannot make padding bigger than 0.5 or less then zero!. Check values!`);
        }

        // NOTE: padding percentage is relative to WIDTH
        this._padding = [paddingX, paddingY];
        return this;
    }

    /** Add AnyPageContainer to page */
    add(container:AnyPageContainer)
    {
        if(!isAnyPageContainer){  throw new Error(`Page::add: Invalid container!`);}
        if(this._containerExists(container.name)){  throw new Error(`Page::add: Container with name "${container.name}" already exists!`);}
        
        if(!this._containers.includes(container))
        { 
            this._containers.push(container) 
        };
    }

    //// UTILS ////

    // Alias forwarding to Document._resolveValueWithUnitsStringToRel
    /** Transform numeric value with units to relative position to page width or height */
    _resolveValueWithUnitsStringToRel(s:ValueWithUnitsString, side:PageSide):number
    {
        return this?._doc._resolveValueWithUnitsStringToRel(s,this,side);
    }


    /** A length as a fraction of the content area's width or height (the page less its margins),
     *  where positions and plain-number sizes are measured: '30mm' (any unit, or a number in
     *  document units) is that length on the page; a fraction [0-1] or '40%' stays as it is. */
    _contentRel(v:string|number, side:PageSide):number
    {
        if(typeof v === 'number' && isContainerPositionCoordRel(v)){ return v; }
        if(typeof v === 'string' && /%$/.test(v.trim())){ return parseFloat(v) / 100; }
        const ofPage = this._resolveValueWithUnitsStringToRel(v as ValueWithUnitsString, side);
        const padding = this._padding?.[(side === 'width') ? 0 : 1] ?? 0;
        return ofPage / (1 - 2 * padding);
    }

    //// LAYOUT ////

    /** The page in mm: its size and margins */
    _mmContext(cache?:Record<string,any>):{ pageWidthMm:number, pageHeightMm:number, hPaddingMm:number, vPaddingMm:number, cache?:Record<string,any> }
    {
        const pageWidthMm  = convertValueFromToUnit(this._width,  this._units, 'mm');
        const pageHeightMm = convertValueFromToUnit(this._height, this._units, 'mm');
        return { pageWidthMm, pageHeightMm, hPaddingMm: (this._padding[0] ?? 0) * pageWidthMm, vPaddingMm: (this._padding[1] ?? 0) * pageHeightMm, cache };
    }

    /** Place the containers told to go below() or beside() another, in order: each after the
     *  ones before it are placed and measured (a table with its rows, an image with its shape). */
    async _layout(ctx:{ pageWidthMm:number, pageHeightMm:number, hPaddingMm:number, vPaddingMm:number, cache?:Record<string,any> }):Promise<void>
    {
        const all = this._containers as Array<any>;
        if(!all.some(c => c._flow)){ return; }
        all.forEach(c => { c._flowPending = !!c._flow; });
        const contentW = ctx.pageWidthMm - 2 * ctx.hPaddingMm;
        const contentH = ctx.pageHeightMm - 2 * ctx.vPaddingMm;
        for(let i = 0; i < all.length; i++)
        {
            const c = all[i];
            if(!c._flow){ continue; }
            const before = all.slice(0, i);
            for(const b of [...before, c]){ await b._prepare(ctx.cache); }
            const own = c._placeMm(ctx);
            const gap = ('mm' in c._flow.gap) ? c._flow.gap.mm : c._flow.gap.fraction * (c._flow.kind === 'beside' ? contentW : contentH);
            let tlX = own.tlX, tlY:number;
            if(c._flow.kind === 'below')
            {
                // under the lowest container before it that it would overlap, its title included
                // (a text sized to itself has no width: it counts where it starts)
                const overlaps = (b:any) => (b.wMm <= 1e-6)
                    ? b.tlX >= own.tlX - 1e-6 && b.tlX < own.tlX + own.wMm - 1e-6
                    : b.tlX + b.wMm > own.tlX + 1e-6 && b.tlX < own.tlX + own.wMm - 1e-6;
                const over = before.map(b => b._placeMm(ctx)).filter(overlaps);
                const bottom = over.length ? Math.max(...over.map(b => b.bottom)) : ctx.vPaddingMm - gap;
                tlY = bottom + gap + (own.tlY - own.top);
            }
            else
            {
                const prev = before[before.length - 1];
                if(!prev){ throw new Error(`Page "${this.name}": beside() needs a container before it on the page`); }
                const p = prev._placeMm(ctx);
                tlX = p.tlX + p.wMm + gap;
                tlY = p.tlY;
            }
            c._pivot = [0, 1];
            c._position = [(tlX - ctx.hPaddingMm) / contentW, 1 - (tlY - ctx.vPaddingMm) / contentH];
            c._flowPending = false;
        }
    }

    //// OUTPUTS ////

    /** Containers that lie over each other, or past the page's content area, as they were just drawn:
     *  a warning each, once (a page is drawn for every output). allowOverlap() on a container keeps it out. */
    _warnOverlaps(pageWidthMm:number, pageHeightMm:number, hPaddingMm:number, vPaddingMm:number):void
    {
        const MIN_MM = 1; // less than this is touching, not lying over
        type Placed = { label:string, box:{ x0:number, y0:number, x1:number, y1:number }, inContent:boolean };
        const drawn = this._containers.filter(c => c._placedBox && !c._allowOverlap);
        // a block (the title block) as one box: its own containers lie as they were made to
        const groups = [...new Set(drawn.map(c => c._layoutGroup).filter(Boolean))] as Array<string>;
        const placed:Array<Placed> = [
            ...drawn.filter(c => !c._layoutGroup).map(c => ({ label: `${c._type} "${c.name}"`, box: c._placedBox!, inContent: true })),
            ...groups.map(g =>
            {
                const boxes = drawn.filter(c => c._layoutGroup === g).map(c => c._placedBox!);
                return { label: `the ${g}`, inContent: false, box: {
                    x0: Math.min(...boxes.map(b => b.x0)), y0: Math.min(...boxes.map(b => b.y0)),
                    x1: Math.max(...boxes.map(b => b.x1)), y1: Math.max(...boxes.map(b => b.y1)) } };
            }),
        ];
        const overlaps = placed.flatMap((a, i) => placed.slice(i + 1).map(b =>
        {
            const w = Math.min(a.box.x1, b.box.x1) - Math.max(a.box.x0, b.box.x0);
            const h = Math.min(a.box.y1, b.box.y1) - Math.max(a.box.y0, b.box.y0);
            return (w > MIN_MM && h > MIN_MM) ? `${a.label} and ${b.label} overlap by ${Math.round(w)} x ${Math.round(h)} mm` : null;
        })).filter(Boolean) as Array<string>;
        const outside = placed.filter(p => p.inContent && (p.box.x0 < hPaddingMm - MIN_MM || p.box.y0 < vPaddingMm - MIN_MM
                || p.box.x1 > pageWidthMm - hPaddingMm + MIN_MM || p.box.y1 > pageHeightMm - vPaddingMm + MIN_MM))
            .map(p => `${p.label} runs past the page's content area`);

        [...overlaps, ...outside].filter(msg => !this._warned.has(msg)).forEach(msg =>
        {
            this._warned.add(msg);
            console.warn(`Page "${this.name}": ${msg}. Move or size them, or call allowOverlap() on one that is meant to`);
        });
    }

    async toSVG(yOffset: number, nextClipId: () => string, cache?: Record<string, any>, shadow?: boolean): Promise<{layer: string, defs: string}>
    {
        const fmt        = (n: number) => +n.toFixed(4);
        const pageWidthMm  = convertValueFromToUnit(this._width,  this._units, 'mm');
        const pageHeightMm = convertValueFromToUnit(this._height, this._units, 'mm');
        const hPaddingMm   = (this._padding[0] ?? 0) * pageWidthMm;
        const vPaddingMm   = (this._padding[1] ?? 0) * pageHeightMm;

        const ctx: PageSVGContext = { pageWidthMm, pageHeightMm, hPaddingMm, vPaddingMm, nextClipId, cache };
        await this._layout(ctx);

        const defs:     string[] = [];
        const contents: string[] = [];

        for (const container of this._containers)
        {
            const { def, html } = await container.toSVG(ctx);
            if (def)  { defs.push(def); }
            if (html) { contents.push(html); }
        }

        this._warnOverlaps(pageWidthMm, pageHeightMm, hPaddingMm, vPaddingMm);

        const defsBlock = defs.length
            ? `  <defs>\n${defs.map(d => '    ' + d).join('\n')}\n  </defs>`
            : '';

        const wMm       = fmt(pageWidthMm);
        const hMm       = fmt(pageHeightMm);
        const transform = yOffset > 0 ? ` transform="translate(0,${fmt(yOffset)})"` : '';
        const pageIndex = this._doc._pages.indexOf(this);

        const layer = [
            `  <g id="layer${pageIndex + 1}"`,
            `     inkscape:label="${escapeXml(this.name)}"`,
            `     inkscape:groupmode="layer"${transform}>`,
            `    <rect x="0" y="0" width="${wMm}" height="${hMm}" fill="white" stroke="none"${shadow ? ' filter="url(#page-shadow)"' : ''}/>`,
            defsBlock,
            ...contents,
            `  </g>`,
        ].filter(l => l !== '').join('\n');

        return { layer, defs: defs.join('\n') };
    }

    async toData(cache?:Record<string,any>|undefined):Promise<PageData>
    {
        await this._layout(this._mmContext(cache));
        // async load (some) containers
        const containersData = [];
        for(let i = 0; i < this._containers.length; i++)
        {
            const containerData = await (this._containers[i].toData(cache));
            if(containerData)
            { 
                containersData.push(containerData);
            }
            else 
            { 
                console.warn(`Page::toData(): Container "${this._containers[i].name}" has no data!`);
            }
        }

        return {
            _entity: 'page',
            name: this.name,
            size: this._size,
            width: this._width,
            height: this._height,
            orientation: this._orientation,
            padding: this._padding,
            containers: containersData,
            docUnits: this._units // taken from doc, used in rendering
        } as PageData;
    }

    /** A copy of this page under another name in another Document, for Document.merge().
     *  The original is left alone: the Document it belongs to can be the memoised result of a
     *  component, that is merged again on the next run. The containers are shared, and keep
     *  resolving their views against the Document they were made in */
    _copyTo(doc:Document, name:string):Page
    {
        const copy = Object.assign(Object.create(Page.prototype), this) as Page;
        copy.name = name;
        copy._doc = doc;
        copy._containers = [...this._containers];
        copy._variables = { ...this._variables };
        return copy;
    }

    //// COMPONENTS ////

    resolveScopeReferences():this
    {
        this._containers.forEach( c => 
        {
            if((c as any)?.resolveScopeReferences) // check if method exists
            {
                (c as View).resolveScopeReferences(); // make sure all shapes are resolved to SVG
            }
        });
        return this;
    }

    //// UTILS

    _containerExists(name:string):boolean
    {
        return this._containers.some( c => c.name === name);
    }

    /** Transform given page size (A4, Letter, ARCH_D ...) to units in Document units */
    _sizeToWidthHeight(size:PageSize)
    {
        const pageMm = PAGE_SIZE_TO_WIDTH_HEIGHT_MM[size];
        // the sizes are listed landscape: portrait turns them
        const [long, short] = [Math.max(pageMm.w, pageMm.h), Math.min(pageMm.w, pageMm.h)];
        const [w, h] = this._orientation === 'portrait' ? [short, long] : [long, short];

        // Convert to units in Document
        this.width(convertValueFromToUnit(w, 'mm', this._units));
        this.height(convertValueFromToUnit(h, 'mm', this._units));
    }

    /** Turn the page: 'portrait' or 'landscape', keeping its size */
    setOrientation(o:PageOrientation):this
    {
        this._orientation = o;
        if(this._size){ this._sizeToWidthHeight(this._size); }
        return this;
    }   
}

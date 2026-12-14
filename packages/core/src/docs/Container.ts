import { Page } from './Page'

import type {
    WidthHeightInput,
    DocPathStyle, ContainerPositionRel,
    ContainerType, ContainerHAlignment, ContainerVAlignment, ContainerAlignment, ScaleInput,
    ContainerSizeRelativeTo, ContainerPositionLike, ContainerData, Frame,
    ContainerContent,  ContainerPositionCoordAbs, ContainerPositionCoordRel, PageSide, ValueWithUnitsString,
    PageSVGContext } from './types'

import { isContainerHAlignment, isContainerVAlignment, isContainerAlignment,
            isContainerPositionLike, isContainerPositionCoordAbs, isScaleInput,
            isContainerPositionCoordRel, isWidthHeightInput, isContainerPositionRel, isContainerPositionAbs
 } from './typeguards'

import { convertTextHeightUnitsToFontPoints, pointsToMm, escapeXml, pathStyleToSVGAttrs, SVG_TEXT_FONT_FAMILY, convertValueFromToUnit } from './utils'
import { DOC_CONTAINER_TITLE_TEXT_HEIGHT, DOC_CONTAINER_CAPTION_TEXT_HEIGHT,
    DOC_CONTAINER_CAPTION_TEXT_PADDING_FACTOR } from '../constants'

export class Container
{
    //// SETTINGS ////
    WIDTH_DEFAULT = 1.0; // in perc of content areaContainerPositionLike
    HEIGHT_DEFAULT = 1.0;
    PIVOT_DEFAULT:ContainerAlignment = ['left', 'top'];
    POSITION_DEFAULT:ContainerAlignment = ['left', 'top'];
    CONTENT_ALIGN_DEFAULT:ContainerAlignment = ['left','top'];

    //// END SETTINGS ////

    name:string;
    _page:Page; // through page also root doc
    _parent:Container; // if nested on other container
    _type:ContainerType;
    _width:number; // in relative coordinates [0-1] of page content area width or page width (when _widthRelativeTo = 'page')
    _height:number; // in relative coordinates [0-1] of page content area height or page height (when _heightRelativeTo = 'page')
    _widthRelativeTo:ContainerSizeRelativeTo = 'page-content-area'; // NOTE: 'page-content-area is the area that remains after page padding [DEFAULT]
    _heightRelativeTo:ContainerSizeRelativeTo = 'page-content-area';
    _position:Array<number|number>; // x,y in relative coords [0-1] of page-content-area
    _pivot:Array<number|number>; // x,y in percentage [0-1] of [containerWidth,containerHeight] - leftbottom = [0,0]
    _border:boolean = false;
    _borderStyle:DocPathStyle;
    _frame:Frame;
    _index:number; // ordering z-index
    _contentAlign:ContainerAlignment;
    _content:any; // TODO: raw content (like Svg for View, source for Image etc)
    /** Drawing scale — see scale(). 'fit' (fill the container) unless a script says otherwise. */
    _scale:ScaleInput = 'fit';
    /** Zoom on top of that scale — see zoom(). */
    _zoom:number = 1;
    /** width('auto') / height('auto'): size this container to its content — see _autoSizeMm(). */
    _widthAuto:boolean = false;
    _heightAuto:boolean = false;
    /** below() / beside(): placed when the page is laid out, after the containers before it (Page._layout) */
    _flow:{ kind:'below'|'beside', gap:{ mm:number }|{ fraction:number } }|undefined;
    /** set while the page lays out: not placed yet, so not in the way of what comes before it */
    _flowPending:boolean = false;
    /** allowOverlap(): it lies over (or under) other containers on purpose, so the page does not warn */
    _allowOverlap:boolean = false;
    /** The block it is part of ('titleblock'): its containers lie as they are made to, and the page
     *  checks the block as a whole against the others */
    _layoutGroup:string|null = null;
    /** Where it was last drawn on its page, in mm from the page's top left (y down); null: it drew nothing */
    _placedBox:{ x0:number, y0:number, x1:number, y1:number } | null = null;

    _title:string; // title of container placed above container (for example: "Front elevation") 
    _caption:string; // caption of container placed below container (for example: "View from the front")
    _untranslated = false; // a value, not words: never in the user's language (see Document._localize)
    _word = false; // one of the documents' own words: in the user's language from the make database (see Document._localize)

    constructor() 
    {
        // Name is generated when added to page/doc
    }

    _setDefaults()
    {
        // NOTE: this is set up when in constructor, don't apply options here because they will overwrite options in constructor
        if(!this._width) this.width(this.WIDTH_DEFAULT);
        if(!this._height) this.height(this.HEIGHT_DEFAULT);
        if(!this._pivot) this.pivot(this.PIVOT_DEFAULT);
        if(!this._position) this.position(this.POSITION_DEFAULT);
    }

    /** Options set after container is placed on page */
    _onPlaced(i?:any):any
    {
        // Overriden by child class
    }

    on(page:Page):this
    {
        this._page = page;
        this._setDefaults(); 

        this.name = this._page._doc._generateContainerName(this._type); // For now, just use type to name the container
        this._onPlaced(); // specific methods on child 

        page.add(this); // Add to Page

        return this;
    }

    checkOnPage()
    {
        if(!this._page)
        { 
            throw new Error(`DocPageContainer::checkOnPage(): Cannot set certain attributes if the Container is not on a page yet!`)
        }
    }

    setName(n:string):this
    {
        if(n){ this.name = n;}
        return this;
    }

    /** Set content of this Container
     *  Subclasses can override this to set specific content types
     */
    setContent(v:any):this
    {
        this._content = v;
        return this;
    }

    /** Set width of this Container. A number is a fraction of the page area ([0-1]), or use
     *  units ("30mm", "40%"), or 'auto' to size it to what the container holds. */
    width(n:WidthHeightInput)
    {
        this.checkOnPage();
        if(!isWidthHeightInput(n)){ throw new Error(`Container::width: Invalid input "${n}": Use a number, number with units ("30mm"), a string like "40%", or 'auto'!`)};

        this._widthAuto = (n === 'auto');
        if(this._widthAuto){ return }  // the value stands in until the content is measured

        [this._width, this._widthRelativeTo] = this._page._doc._resolveWidthHeightInput(n, this._page, 'width');
    }

    /** Set height of this Container. See width(). */
    height(n:WidthHeightInput)
    {
        this.checkOnPage();
        if(!isWidthHeightInput(n)){ throw new Error(`Container::height: Invalid input "${n}": Use a number, number with units ("30mm"), a string like "40%", or 'auto'!`)};

        this._heightAuto = (n === 'auto');
        if(this._heightAuto){ return }

        [this._height, this._heightRelativeTo] = this._page._doc._resolveWidthHeightInput(n, this._page, 'height');
    }

    /** The size this container actually takes, given the size the page allotted it.
     *
     *  Where width()/height() were told 'auto', a subclass answers with what its content
     *  needs. Only a view can: it knows its drawing and the scale it draws at, so the
     *  millimeters follow. Everything else keeps the size it was given. */
    _autoSizeMm(wMm:number, hMm:number):[number, number]
    {
        if(this._widthAuto || this._heightAuto)
        {
            console.warn(`Container::width|height('auto'): a ${this._type} cannot size itself to its `
                + `content — only a view can (it knows its drawing and its scale). Kept ${+wMm.toFixed(1)}x${+hMm.toFixed(1)}mm.`);
        }
        return [wMm, hMm];
    }

    /** Set position with a ContainerAlignment or percentage of width and height [x,y] or absolute position with units */
    position(p:ContainerPositionLike):Container
    {
        this.checkOnPage();
        if(!isContainerPositionLike(p)){ throw new Error(`Container::position: Invalid input "${p}": Use [widthPerc,heightPerc] or ContainerAlignment ('center','topleft'etc)`)};
        
        this._setPositionCoord(p[0], 'width');
        this._setPositionCoord(p[1], 'height');
        
        return this;
    }

    _setPositionCoord(c:ContainerPositionCoordAbs|ContainerPositionCoordRel, side:PageSide):number
    {
        const p = (isContainerPositionCoordRel(c)) ? 
                    c
                    : isContainerHAlignment(c) ? this._containerHAlignmentToPositionRel(c) 
                        : isContainerVAlignment(c) ? this._containerVAlignmentToPositionRel(c)
                            : isContainerPositionCoordAbs(c) ? this._contentFraction(c, side) // page can not be there yet!
                                : null

        if(p === null){  throw new Error(`Doc::Container::position(): Invalid position coord: "${c}" (translated to ${p} relative). Try a page alignment like top,left or coords relative ([0-1]) relative to page left bottom or absolute coordinates with units like 10mm`);}

        if(!this._position){ this._position = [.5,.5]; }

        this._position[(side === 'width') ? 0 : 1] = p;
        return p;
    }

    /** Set pivot with a ContainerAlignment ('top', 'topright') or percentage of width and height [x,y]  */
    pivot(p:ContainerPositionLike):Container
    {   
        if(!isContainerPositionLike(p))
        { 
            throw new Error(`Container::pivot(): Invalid input "${p}": Use [widthPerc,heightPerc] or ContainerAlignment ('center','topleft'etc)`)
        };

        if(isContainerPositionRel(p))
        {
            this._pivot = p as Array<number|number>;
        }
        else if(isContainerAlignment(p))
        {
            this._pivot = this._containerAlignmentToPosition(p);
        }
        else if(isContainerPositionAbs(p))
        {
            throw new Error(`Doc::Container::pivot(${p}): Setting the pivot as absolute coords ['10mm','20mm] is not (yet) supported!`);
        } 
        else {
            throw new Error(`Doc::Container::pivot(${p}): Invalid pivot. Try a page alignment like 'topleft' or coords relative ([0-1]) relative to page left bottom or absolute coordinates with units like 10mm`);
        }

        return this;
    }

    //// LAYOUT FROM THE TOP ////

    /** The gap below() and beside() leave when they are not given one, mm */
    GAP_DEFAULT_MM = 5;

    /** Put the top of this container `y` below the top of the page's content area (inside its
     *  margins): '11mm', or a fraction of the content area's height. Default 0: at the top. */
    top(y:number|string = 0):this
    {
        this.checkOnPage();
        this._flow = undefined;
        this._pivot = [this._pivot?.[0] ?? 0, 1];
        this._position = [this._position?.[0] ?? 0, 1 - this._fraction(y, 'height', 'top')];
        return this;
    }

    /** Put the left side of this container `x` from the left of the content area. Default 0. */
    left(x:number|string = 0):this
    {
        this.checkOnPage();
        this._pivot = [0, this._pivot?.[1] ?? 1];
        this._position = [this._fraction(x, 'width', 'left'), this._position?.[1] ?? 1];
        return this;
    }

    /** Put the right side of this container `x` from the right of the content area. Default 0. */
    right(x:number|string = 0):this
    {
        this.checkOnPage();
        this._pivot = [1, this._pivot?.[1] ?? 1];
        this._position = [1 - this._fraction(x, 'width', 'right'), this._position?.[1] ?? 1];
        return this;
    }

    /** Put this container below what is above it on the page: under the lowest container before
     *  it that it would overlap, `gap` lower ('8mm', or '2%' of the content area's height; default 5 mm). Its left side goes to the left
     *  of the content area, unless left() or right() say otherwise. Placed when the page is made,
     *  so a table is measured with its rows. */
    below(gap?:number|string):this
    {
        this.checkOnPage();
        this._flow = { kind: 'below', gap: this._gap(gap, 'below') };
        this._pivot = [0, 1];
        this._position = [0, this._position?.[1] ?? 1];
        return this;
    }

    /** Put this container to the right of the one before it, at the same height, `gap` apart
     *  ('5mm', or '4%' of the content area's width; default 5 mm). */
    beside(gap?:number|string):this
    {
        this.checkOnPage();
        this._flow = { kind: 'beside', gap: this._gap(gap, 'beside') };
        this._pivot = [0, 1];
        return this;
    }

    /** A length along a side of the content area as a fraction of it: a fraction stays, '40%' is
     *  0.4, '11mm' (any unit) is measured in the content area */
    _fraction(v:number|string, side:PageSide, method:string):number
    {
        const f = (typeof v === 'number') ? v
            : (typeof v === 'string' && /%$/.test(v.trim())) ? parseFloat(v) / 100
                : (typeof v === 'string') ? this._contentFraction(v as ValueWithUnitsString, side)
                    : null;
        if(f === null || f === undefined || !isFinite(f))
        {
            throw new Error(`Container::${method}(): Invalid input "${v}": use a length like '11mm', a percentage like '10%' or a fraction of the page's content area like 0.1`);
        }
        return f;
    }

    /** A length with units ('11mm') as a fraction of the content area's width or height (the
     *  page less its margins), where positions are measured */
    _contentFraction(v:ValueWithUnitsString, side:PageSide):number|null
    {
        const page:any = this._page;
        const ofPage = page?._resolveValueWithUnitsStringToRel(v, side);
        if(ofPage === null || ofPage === undefined){ return null; }
        const padding = page._padding?.[(side === 'width') ? 0 : 1] ?? 0;
        return ofPage / (1 - 2 * padding);
    }

    /** A gap: a number is mm, a length with units, or a percentage of the content area along the
     *  way it goes (its width for beside(), its height for below()) */
    _gap(gap:number|string|undefined, method:string):{ mm:number }|{ fraction:number }
    {
        if(gap === undefined || gap === null){ return { mm: this.GAP_DEFAULT_MM }; }
        if(typeof gap === 'number' && isFinite(gap)){ return { mm: gap }; }
        const pct = (typeof gap === 'string') ? gap.trim().match(/^(-?[\d.]+)\s*%$/) : null;
        if(pct){ return { fraction: parseFloat(pct[1]) / 100 }; }
        const m = (typeof gap === 'string') ? gap.trim().match(/^(-?[\d.]+)\s*(mm|cm|inch|pnt)$/) : null;
        if(!m){ throw new Error(`Container::${method}(): Invalid gap "${gap}": use a length like '5mm', a percentage like '4%' or a number of mm`); }
        return { mm: convertValueFromToUnit(parseFloat(m[1]), m[2] as any, 'mm') };
    }

    /** Ready to be measured: what the size needs (an image's aspect ratio). Images override this. */
    async _prepare(_cache?:Record<string,any>):Promise<void> {}

    /** Where this container goes on the page, in mm from the page's top left (y down): its box,
     *  and the extent with its title above and caption below */
    _placeMm(ctx:{ pageWidthMm:number, pageHeightMm:number, hPaddingMm:number, vPaddingMm:number }):{ wMm:number, hMm:number, tlX:number, tlY:number, top:number, bottom:number }
    {
        const contentW = ctx.pageWidthMm - 2 * ctx.hPaddingMm;
        const contentH = ctx.pageHeightMm - 2 * ctx.vPaddingMm;
        const wBase = this._widthRelativeTo === 'page' ? ctx.pageWidthMm : contentW;
        const hBase = this._heightRelativeTo === 'page' ? ctx.pageHeightMm : contentH;
        // 'auto' asks the container what its content needs; the rest keep what they were given
        const [wMm, hMm] = this._autoSizeMm((this._width ?? 0) * wBase, (this._height ?? 0) * hBase);
        // Doc model: position[0,1] is anchor in content-area relative [0-1], y-up.
        // Pivot[0,1] is where the anchor sits within the container, relative [0-1], y-up.
        const pivotAbsX = (this._position?.[0] ?? 0) * contentW + ctx.hPaddingMm;
        const pivotAbsY = (1 - (this._position?.[1] ?? 1)) * contentH + ctx.vPaddingMm; // y-flip
        const tlX = pivotAbsX - (this._pivot?.[0] ?? 0) * wMm;
        const tlY = pivotAbsY - (1 - (this._pivot?.[1] ?? 1)) * hMm;
        const titleMm = this._title ? pointsToMm(convertTextHeightUnitsToFontPoints(`${DOC_CONTAINER_TITLE_TEXT_HEIGHT}mm`)) * (1 + DOC_CONTAINER_CAPTION_TEXT_PADDING_FACTOR) : 0;
        const captionMm = this._caption ? pointsToMm(convertTextHeightUnitsToFontPoints(`${DOC_CONTAINER_CAPTION_TEXT_HEIGHT}mm`)) * (1 + DOC_CONTAINER_CAPTION_TEXT_PADDING_FACTOR) : 0;
        return { wMm, hMm, tlX, tlY, top: tlY - titleMm, bottom: tlY + hMm + captionMm };
    }

    /** Zoom in or out of whatever this container would otherwise show: 2 fills it with half
     *  the drawing, 1/2 with twice as much. Relative to the container, so it composes with
     *  scale() rather than replacing it. */
    zoom(factor:number):this
    {
        if(typeof factor !== 'number' || !isFinite(factor) || factor <= 0){ throw new Error(`Container::zoom(): Invalid input "${factor}" for zoom relative to container: Use a number like 2 (zoom in 2x) or 1/2 (zoom out 2x)`)};
        this._zoom = factor;
        return this;
    }

    /** The drawing scale of this container: 'fit' (default), 'auto', a ratio like 1/100, a
     *  list to choose from, or a written scale like '1:100'.
     *
     *  NOTE: scale and zoom used to share one field (`_zoomLevel`) and be told apart by a
     *  second one, so `.scale(1/100).zoom(2)` quietly threw the scale away. They are separate
     *  now: the effective scale is the resolved scale times the zoom. */
    scale(factor:ScaleInput):this
    {
        if(!isScaleInput(factor)){ throw new Error(`Container::scale(): Invalid input "${JSON.stringify(factor)}" to set the drawing scale: Use 'fit', 'auto' (largest standard scale that fits), a number like 2 (2:1) or 1/10 (1:10), a list of them, or a written scale like '1:100'`)};
        this._scale = factor;
        return this;
    }

    /** Turn on border on this container. Use without param to use default style */
    border(style?:string|DocPathStyle)
    {
        this._border = true;
        this._borderStyle = (typeof style === 'object') ? style : (typeof style === 'string') ? { strokeColor: style } as DocPathStyle : null; 
    }

    //// ADDED CONTEXTUAL CONTENT ////
    
    /** Caption this container: a line of text under its frame.
     *
     *  A VIEW overrides this — see View.caption(). There the caption belongs to the drawing:
     *  it goes inside the frame, it can name the scale, and it needs no text at all, since a
     *  view knows what it is. Every other container is a box on a page with nothing to say
     *  about itself, so it needs to be told. */
    caption(s?:string|boolean|Record<string,any>):this
    {
        if(typeof s !== 'string' || !s.trim())
        {
            console.warn(`Container::caption(): a ${this._type} caption needs a string — `
                + `caption("Parts list"). Only a view can caption itself (it uses its name and scale).`);
            return this;
        }
        this._caption = s;
        return this
    }

    title(s:string):this
    {
        if(!s || typeof s !== 'string'){ throw new Error(`DocPageContainer::title(): Please supply a title string!`)}
        this._title = s;
        return this
    }

    //// OUTPUT ////

    /** Transform from relative width (to page or page-content-area) to absolute (in DocUnits) */
    _calculateAbsWidth():number
    {
        const relToSize =  (this._widthRelativeTo === 'page-content-area') ?
            this._page._width - 2*this._page._width*this._page._padding[0] : this._page._width
        return this._width * relToSize;
    }

    /** Transform from relative height (to page or page-content-area) to absolute (in DocUnits) */
    _calculateAbsHeight():number
    {
        const relToSize = (this._heightRelativeTo === 'page-content-area') ?
            this._page._height - 2*this._page._height*this._page._padding[1] : this._page._height
        return this._height * relToSize;
    }

    /** Alias for page._resolveValueWithUnitsStringToRel with active page (if any) */
    _resolveValueWithUnitsStringToRel(s:ValueWithUnitsString, side:PageSide):number|null
    {
        if(!this._page)
        { 
            console.warn(`DocPageContainer::_resolveValueWithUnitsStringToRel(): Container is not yet on page. Cannot make "${s}" relative`);
            return null;
        };

        return this._page._resolveValueWithUnitsStringToRel(s, side)
    }


    /** Export Data of Container */
    async toData(cache?:Record<string,any>|undefined):Promise<ContainerData>
    {
        // will be overriden by subclasses (DocPageContainerImage, DocPageContainerText etc)
        return null;
    }

    /** It may lie over (or under) other containers, and past the page's content area: on purpose,
     *  like a logo on a drawing. Without it, the page warns when containers overlap. */
    allowOverlap(allow:boolean = true):this
    {
        this._allowOverlap = allow;
        return this;
    }

    /**
     * Render this container to SVG, returning the clip-path def and the container <g> element separately.
     * Called by Page.toSVG() for each container.
     */
    async toSVG(ctx: PageSVGContext): Promise<{def: string, html: string}>
    {
        const fmt = (n: number) => +n.toFixed(4);

        // its size and top-left in page-local SVG coords (mm, y-down)
        const { wMm, hMm, tlX, tlY } = this._placeMm(ctx);

        const innerSVG = await this._toSVGContent(ctx, wMm, hMm);

        if (!innerSVG && !this._border && !this._title && !this._caption)
        {
            this._placedBox = null;
            return { def: '', html: '' };
        }
        this._placedBox = { x0: tlX, y0: tlY, x1: tlX + wMm, y1: tlY + hMm };

        const hasClipBounds = wMm > 0 && hMm > 0;
        const clipId = hasClipBounds ? ctx.nextClipId() : '';
        const clipDef = hasClipBounds
            ? `<clipPath id="${clipId}"><rect x="0" y="0" width="${fmt(wMm)}" height="${fmt(hMm)}"/></clipPath>`
            : '';

        const DEFAULT_BORDER_STYLE: DocPathStyle = { strokeColor: '#999999', lineWidth: 0.5 };

        const borderSVG = this._border
            ? `<rect x="0" y="0" width="${fmt(wMm)}" height="${fmt(hMm)}" fill="none" ${pathStyleToSVGAttrs({ ...DEFAULT_BORDER_STYLE, ...(this._borderStyle ?? {}) })}/>`
            : '';

        const titleHeightMm  = pointsToMm(convertTextHeightUnitsToFontPoints(`${DOC_CONTAINER_TITLE_TEXT_HEIGHT}mm`));
        const titleYMm       = -(titleHeightMm * DOC_CONTAINER_CAPTION_TEXT_PADDING_FACTOR);
        const titleSVG = this._title
            ? `<text x="0" y="${fmt(titleYMm)}" font-family="${SVG_TEXT_FONT_FAMILY}" font-size="${fmt(titleHeightMm)}" fill="black" dominant-baseline="auto">${escapeXml(this._title)}</text>`
            : '';

        const captionHeightMm = pointsToMm(convertTextHeightUnitsToFontPoints(`${DOC_CONTAINER_CAPTION_TEXT_HEIGHT}mm`));
        const captionYMm      = hMm + captionHeightMm * DOC_CONTAINER_CAPTION_TEXT_PADDING_FACTOR;
        const captionSVG = this._caption
            ? `<text x="${fmt(wMm / 2)}" y="${fmt(captionYMm)}" font-family="${SVG_TEXT_FONT_FAMILY}" font-size="${fmt(captionHeightMm)}" fill="black" text-anchor="middle" dominant-baseline="text-before-edge" alignment-baseline="text-top">${escapeXml(this._caption)}</text>`
            : '';

        const html = [
            `    <g transform="translate(${fmt(tlX)},${fmt(tlY)})">`,
            titleSVG ? `      ${titleSVG}` : '',
            hasClipBounds
                ? `      <g clip-path="url(#${clipId})">`
                : '',
            innerSVG
                ? hasClipBounds
                    ? `        ${innerSVG}`
                    : `      ${innerSVG}`
                : '',
            hasClipBounds ? `      </g>` : '',
            borderSVG ? `      ${borderSVG}` : '',
            captionSVG ? `      ${captionSVG}` : '',
            `    </g>`,
        ].filter(l => l !== '').join('\n');

        return { def: clipDef, html };
    }

    /** Override in subclasses to render the container's own content as an SVG string. */
    async _toSVGContent(_ctx: PageSVGContext, _wMm: number, _hMm: number): Promise<string>
    {
        return '';
    }

    /** Output raw Container data */
    // NOTE: We use toData from the subclasses of Container (they use this function)
    _toContainerData():ContainerData
    {

        const c = {
            _entity: 'container',
            name: this.name,
            parent: this._parent?.name,
            type: this._type,
            width: this._width, // relative to page-content-area or page
            widthRelativeTo: this._widthRelativeTo,
            widthAbs: this._calculateAbsWidth(),
            height: this._height, // relative to page-content-area or page
            heightRelativeTo: this._heightRelativeTo,
            heightAbs: this._calculateAbsHeight(), // in doc units
            position: this._position,
            pivot: this._pivot,
            border: this._border,
            borderStyle: this._borderStyle,
            frame: this._frame,
            index: this._index,
            contentAlign: this._contentAlign || this.CONTENT_ALIGN_DEFAULT,
            content: null,
            scale: this._scale ?? 'fit',
            zoom: this._zoom ?? 1,
            docUnits: this._page._units, // needed to scale the content
            modelUnits: this._page?._docs?._archiyou?.modeler?.units(), // needed to scale the content
            caption: this._caption,
            title: this._title,
            ...(this._untranslated ? { untranslated: true } : {}),
            ...(this._word ? { word: true } : {}),
        }

        return c;
    }

  

    //// UTILS ////

    _containerHAlignmentToPositionRel(ax:ContainerHAlignment):number
    {
        if(!isContainerHAlignment(ax)){ throw new Error(`DocPageContainer::_containerHAlignmentToPositionRel: Please supply a valid ContainerHAlignment ['left','right','center']`) }
        const ALIGNMENT_TO_WPERC = { 'center' : 0.5, 'left' : 0.0, 'right' : 1.0 }
        return ALIGNMENT_TO_WPERC[ax] ?? 0.5;
    }

    _containerVAlignmentToPositionRel(ay:ContainerVAlignment):number
    {
        if(!isContainerVAlignment(ay)){ throw new Error(`DocPageContainer::_containerHAlignmentToPositionRel: Please supply a valid ContainerHAlignment ['left','right','center']`) }
        const ALIGNMENT_TO_VPERC = { 'top' : 1.0, 'center' : 0.5, 'bottom' : 0.0 }
        return ALIGNMENT_TO_VPERC[ay] ?? 0.5;
    }

    _containerAlignmentToPosition(a:ContainerAlignment):ContainerPositionRel
    {
        if(!isContainerAlignment(a)){ throw new Error(`DocPageContainer::_containerAlignmentToPosition: Please supply a valid ContainerAlignment like ['left','center']`) }

        return [
                    this._containerHAlignmentToPositionRel(a[0]), 
                    this._containerVAlignmentToPositionRel(a[1])
                ] 
    }

}

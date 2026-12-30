/**
 *
 *  Document.ts
 *
 *      A single Document that is part of a Docs module instance.
 *      It owns its pages, its active page/container state and the entire
 *      fluent document-building API.
 *
 *      Example:
 *          docs
 *          .create('myDoc')   // returns a Document
 *          .units('mm')
 *          .page('isometry')
 *          .size('A4')
 *          .padding('10mm')
 *          .orientation('landscape')
 *          .view('isometric view')
 *          .shapes(leftfrontback)
 *          .scale('auto')
 *          .width('100%')
 *          .height('100%')
 *          .position('topleft')
 *          .text('My design')
 *          .var('title');
 */

import type { StylerRule } from './styler/Styler'
import { Docs } from './Docs'
import { Page, PAGE_SIZES_TEXT } from './Page'
import { Container } from './Container'
import { View } from './View'
import { Text } from './Text'
import { TextArea } from './TextArea'
import { Table } from './Table'
import { Image } from './Image'
import { Graphic } from './Graphic'
import { Chart } from './Chart'
import { Qr } from './Qr'
import { isChartSpec } from './chart/spec'

import { ShapeCollection } from '@archiyou/meshup'
import { isKernelShapeOrCollection } from '../modeler/typeguards'

import { ScriptParam, encodeParamChanges } from '../execution/ScriptParam'
import type { ScriptParamData } from '../execution/types'
import { Pipeline } from '../execution/Pipeline'

import type { DataRows } from '../calc/types'

import type { DocUnits, PageSize, PageOrientation, DocData,
    PageSide, ContainerSide, ContainerSizeRelativeTo, ScaleInput, ImageOptions, TextOptions, LocaleTexts,
    AnyPageContainer, TableContainerOptions as TableOptions, DocPathStyle,
    ContainerAlignment, ContainerHAlignment, ContainerVAlignment,
    ContainerPositionLike, ContainerPositionAbs, DocUnitsWithPerc, PercentageString,
    ValueWithUnitsString, WidthHeightInput, ContainerTableInput, ContainerChartInput, ChartOptions,
    DocGraphicInputRect, DocGraphicInputCircle, DocGraphicInputOrthoLine,
    ContainerBlock, TitleBlockInput, LabelBlockOptions, InstructableOptions, DocSVGPage, ViewOptions } from './types'

import { isDocUnits, isPercentageString, isValueWithUnitsString, isAnyPageContainer,
    isContainerPositionCoordRel, isWidthHeightInput, isContainerTableInput, isPageOrientation,
    isContainerPositionLike, isContainerHAlignment, isContainerVAlignment, isContainerAlignment,
    isContainerPositionCoordAbs, isPageSize } from './typeguards'

import { convertValueFromToUnit, escapeXml } from './utils'
import { isNumeric, roundTo } from '../utils'
import { DOC_DEFAULT_LOGO_URL } from '../constants'
import type { OutputTranslator } from '../i18n/output'
import { docTextKey, type DocTextField } from '../i18n/keys'
import { isLengthUnit, formatFromUnit, systemOfUnit } from '../units/UnitConverter'
import type { UnitSystem } from '../units/UnitConverter'



/** The title block's containers that hold values (the run's parameters and metrics, the version,
 *  who designed it, the licences), not words: they are never translated (see Document._localize) */
const TITLEBLOCK_VALUES = ['titleblock:version', 'titleblock:metrics', 'titleblock:params', 'titleblock:designer',
    'titleblock:designLicense', 'titleblock:manualLicense'];

/** A document that is part of a Docs module instance.
 *  It owns its pages, its working state and the document-building API. */
export class Document
{
    //// SETTINGS ////
    DOC_DEFAULT_NAME = 'Document'; // default name for document
    DOC_UNITS_DEFAULT:DocUnits = 'mm'; // default document units
    DOC_UNITS_IMPERIAL_DEFAULT:DocUnits = 'inch'; // default document units for a model in inches or feet
    DOC_PAGE_SIZE_DEFAULT:PageSize = 'A4'; // default page size
    DOC_PAGE_SIZE_IMPERIAL_DEFAULT:PageSize = 'Letter'; // default page size for a model in inches or feet
    DOC_PAGE_ORIENTATION_DEFAULT:PageOrientation = 'landscape'; // default page orientation
    CONTENT_ALIGN_DEFAULT:ContainerAlignment = ['left', 'top'];
    TEXT_SIZE_DEFAULT = '10mm';
    TYPES_WITHOUT_CAPTION = ['text', 'textarea'];
    //// END SETTINGS

    _name:string; // name of document
    _pageSize:PageSize; // page size (A0-A7, Letter, ANSI_A-E, ARCH_A-E1 ...)
    _pageOrientation:PageOrientation;
    _units:DocUnits;

    _docs:Docs; // reference to Docs module
    _pages:Array<Page> = []; // pages in this document
    _localized = false; // its texts are in the user's language (see _localize)
    /** The pipelines this document uses: a Pipeline (doc.pipeline(fn)) or the name of one ($pipeline) */
    _pipelines:Array<Pipeline|string> = [];
    _activePage?:Page; // active page in this document
    _activeContainer:AnyPageContainer; // active container in this document
    _lastBlock:ContainerBlock; // keep track of latest created block
    _variables:Record<string, any> = {}; // references to containers (or a list of them), to set content later
    _component?:string; // component name if this document is part of a component - used for naming on merge

    constructor(doc:Docs, name:string)
    {
        this._docs = doc; // reference to Docs module
        this._name = name;

        // the paper is in the model's system: Letter in inches for a model in inches or feet
        const imperial = this._modelUnitSystem() === 'imperial';
        this._pageSize = imperial ? this.DOC_PAGE_SIZE_IMPERIAL_DEFAULT : this.DOC_PAGE_SIZE_DEFAULT;
        this._pageOrientation = this.DOC_PAGE_ORIENTATION_DEFAULT; // default page orientation
        this._units = imperial ? this.DOC_UNITS_IMPERIAL_DEFAULT : this.DOC_UNITS_DEFAULT;
    }

    /** Add page to this document */
    createPage(name:string):Page
    {
        if(this.pageExists(name)){ throw new Error(`Document::page: Page name "${name}" is already taken. Please use unique names!`)}
        const newPage = new Page(this._docs, this, name);
        this._pages.push(newPage);
        this._activePage = newPage; // set active page if not set
        return newPage;
    }

    pageExists(name:string):boolean
    {
        return !!(this._pages.find(p => p.name === name));
    }

    /** The error the last run of one of this document's pipelines threw, if it did */
    get _pipelineError():Error|null
    {
        return this._docs._pipelinesOf(this).map(p => p.error()).find(Boolean) ?? null;
    }

    /** A variable made by a pipeline, for a view that names it (`.shapes('iso')`): this
     *  document's pipelines first, then those of the other documents that ran
     *  @internal */
    _pipelineVar(name:string):{ found:boolean, value?:any }
    {
        const own = this._docs._pipelinesOf(this);
        const others = this._docs._docs
                        .filter(doc => doc !== this)
                        .flatMap(doc => this._docs._pipelinesOf(doc, false))
                        .filter(p => p.done);
        const pipeline = [...own, ...others].find(p => name in p.vars());
        return pipeline ? { found: true, value: pipeline.vars()[name] } : { found: false };
    }

    //// DOCUMENT SETTINGS API ////

    /** Rename this document: the name it is listed and saved under (plan.pdf).
     *  @param name  The new name.
     */
    name(name:string):this
    {
        this._name = name;
        return this;
    }

    /** The unit of the document's own sizes given as bare numbers: padding, widths,
     *  positions, text sizes. Default 'mm', or 'inch' for a model in inches or feet.
     *  Values with a unit ('10mm', '0.5"') are read as they are.
     *  @param units  'mm', 'cm' or 'inch'
     */
    units(units:DocUnits):this
    {
        if(!isDocUnits(units)){ throw new Error(`Document::units: Invalid units. Use 'mm', 'cm' or 'inch'`);}
        this._units = units;
        return this;
    }

    /** The unit system this document writes model values in (dimensions, scale bar, titleblock,
     *  table columns with units): the run's for documents if it has one (request.docUnitSystem,
     *  the editor's document tool), else the system of the model's units(). Metric writes mm,
     *  imperial inches and feet. */
    resolveUnitSystem():UnitSystem
    {
        return this._docs?._runUnitSystem ?? this._modelUnitSystem();
    }

    /** The system of the units the model is built in: inch or feet make it imperial */
    _modelUnitSystem():UnitSystem
    {
        return systemOfUnit(this._docs?._archiyou?.modeler?.units?.() ?? 'mm');
    }

    /** The size of the pages made after it: ISO (A0-A7), US (Letter, Legal, Tabloid),
     *  ANSI (ANSI_A-ANSI_E) or architectural (ARCH_A-ARCH_E1). Default A4, or Letter for a
     *  model in inches or feet. size() changes a page already made.
     *  @param size  Like 'A3' or 'Letter'.
     *
     *  @example
     *  box(100)
     *  docs.create('drawings')
     *      .pageSize('A3')
     *      .pageOrientation('portrait')
     *      .page('front')
     *      .text('Front view')
     */
    pageSize(size:PageSize):this
    {
        if(!isPageSize(size)){ throw new Error(`Document::pageSize: Invalid page size "${size}". Use: ${PAGE_SIZES_TEXT}`);}
        this._pageSize = size;
        return this;
    }

    /** The orientation of the pages made after it. Default 'landscape'.
     *  @param o  'landscape' or 'portrait'
     */
    pageOrientation(o:PageOrientation):this
    {
        if(!isPageOrientation(o)){ throw new Error(`Document::pageOrientation: Invalid page orientation. Use 'landscape' or 'portrait'`);}
        this._pageOrientation = o;
        return this;
    }

    /** Check if there is an active Page, otherwise create a default one
     *  This avoids errors when user forgets to create a page
    */
    _getOrMakeActivePage()
    {
        if(!this._activePage)
        {
            console.info(`Document "${this._name}": no page made yet, so things go on a page 'default'. Use .page('name') to name it`);
            this.page('default');
        }
        return this._activePage;
    }

    /** Start a new page: what follows goes on it. It gets the document's pageSize() and
     *  pageOrientation(). Without one, the first thing put on a page (a view, a title block,
     *  text, a table) starts a page 'default'.
     *  @param name  A name for the page, unique in this document.
     *
     *  @example
     *  box(100)
     *  docs.create('plan')
     *      .page('cover').text('My design')
     *      .page('parts').text('Parts')
     */
    page(name:string):this
    {
        if(!name){ throw new Error(`Document::page: Please supply a name to a page!`)}

        this._activePage = this.createPage(name);

        return this;
    }

    /** Move a page: before another page, or to the end. Pages come in the order they are
     *  made, and merge() adds the pages of other documents at the end: in a pipeline, after
     *  merging, a closing page goes back to the end with movePage('closing').
     *  @param name    The page to move.
     *  @param before  The page it goes before. Leave out to move it to the end.
     *
     *  @example
     *  box(100)
     *  docs.create('plan')
     *      .page('cover').text('My design')
     *      .page('notes').text('Notes')
     *      .page('parts').text('Parts')
     *      .movePage('notes')
     */
    movePage(name:string, before?:string):this
    {
        const page = this._pages.find(p => p.name === name);
        if(!page){ throw new Error(`Document::movePage(): No page "${name}". Pages: ${this._pages.map(p => p.name).join(', ')}`); }
        if(before !== undefined && !this.pageExists(before)){ throw new Error(`Document::movePage(): No page "${before}" to move "${name}" before. Pages: ${this._pages.map(p => p.name).join(', ')}`); }
        if(before === name){ return this; }
        const rest = this._pages.filter(p => p !== page);
        const at = (before === undefined) ? rest.length : rest.findIndex(p => p.name === before);
        this._pages = [...rest.slice(0, at), page, ...rest.slice(at)];
        return this;
    }

    /** The pipeline that makes what this document shows: the name of a `$pipeline`, or a
     *  function, which becomes a pipeline named after the document. Its views name what it
     *  returns: `.pipeline(fn)` with `return { iso }` and `.view('iso').shapes('iso')`.
     *  Like any pipeline it can be picked in the editor and exported, like 'spec/model/dxf'.
     *  @param pipeline  Name of a `$pipeline`, or a function that returns `{ name: shapes, … }`.
     *
     *  @example
     *  $pipeline('drawings', function(){ return { iso: all().iso() } })
     *  docs.create('spec').pipeline('drawings').page('main').view('iso').shapes('iso')
     *
     *  @example
     *  docs.create('spec')
     *      .pipeline(function(){ return { iso: all().iso() } })
     *      .page('main').view('iso').shapes('iso')
     */
    pipeline(pipeline:string|Pipeline|((mainScope?:any) => any)):this
    {
        if(typeof pipeline === 'function')
        {
            this._pipelines.push(this._docs._registerPipeline(this._name, pipeline));
        }
        else if(typeof pipeline === 'string' || pipeline instanceof Pipeline)
        {
            this._pipelines.push(pipeline); // a name is looked up when the document is made, so $pipeline() can come later
        }
        else
        {
            throw new Error(`Document::pipeline(): Please give the name of a pipeline, or a function that returns what the document shows: .pipeline(function(){ return { iso: all().iso() } })`);
        }
        return this;
    }

    //// PAGE API ////

    /** The size of the active page only. See pageSize() for the pages to come.
     *  @param size  Like 'A3' or 'Letter'.
     */
    size(size:PageSize):this
    {
        this._checkPageIsActive();
        this._activePage.size(size);

        return this;
    }

    /** The margin of the active page: what containers' positions and sizes are measured in.
     *  @param w  Left and right: a fraction of the page [0-1], a percentage '5%', or a size
     *            with units like '1cm' or '0.5"'.
     *  @param h  Top and bottom, the same way (default: as w).
    */
    padding(w:WidthHeightInput, h?:WidthHeightInput):this // in doc units
    {
        if(!isWidthHeightInput(w)){ throw new Error(`Document::padding: Please supply padding (width,height) as relative width/height ([0-1]), percentage string (10%) or a number with units ('1cm','0.5"')`);}
        this._checkPageIsActive();
        this._activePage.padding(w,h);

        return this;
    }

    /** The orientation of the active page only. See pageOrientation() for the pages to come.
     *  @param o  'landscape' or 'portrait'
     */
    orientation(o:PageOrientation):this
    {
        if(!isPageOrientation(o)){ throw new Error(`Document::orientation: Invalid page orientation. Use 'landscape' or 'portrait'`);}
        this._checkPageIsActive();
        this._activePage.setOrientation(o);

        return this;
    }

    //// BASIC CONTAINERS ////

    /** Add a view to the active page: a box that draws shapes, usually a projection like an
     *  iso() or elevation(). It fills the page until width(), height() and position() say
     *  otherwise. Needs a page: start one with page().
     *
     *  `view('elevation', { scale: 1/100, caption: true, bar: true })` — options may take the
     *  place of the shapes, or follow them.
     *
     *  @param name             A name for the view; a caption can show it.
     *  @param shapesOrOptions  The shapes to draw (or set them with shapes()), or the options.
     *  @param options  How to draw:
     *   - scale: 'fit' (default), 'auto' (largest standard scale that fits), 1/100, '1:100',
     *     or a list to choose from
     *   - zoom: on top of the scale (2 is twice as big)
     *   - caption: true for the view's name and scale, or a text
     *   - bar: a graduated scale bar
     *   - lineWeight: line width on the page, in mm (default 0.25)
     *   - overflow: 'clip' (default) or 'fit', when a scale does not fit the view
     *
     *  @example
     *  box(1000, 500, 700)
     *  front = all().elevation('front').tmp()
     *  docs.create('plan')
     *      .page('front')
     *      .view('front', front, { scale: 1/20, caption: true, bar: true })
     *      .width(0.5)
     */
    view(name?:string, shapesOrOptions?:ShapeCollection|string|ViewOptions, options?:ViewOptions):this
    {
        if(typeof name !== 'string'){ throw new Error(`Document::view: Please supply a name to the view!`);}
        this._checkPageIsActive();

        const newViewContainer = new View().on(this._getOrMakeActivePage()).setName(name);
        this._activeContainer = newViewContainer;

        // Shapes and options are told apart structurally (a Shape and a ShapeCollection both
        // answer isShapeClass()/isShapeCollection()), so an options object can never be mistaken
        // for geometry. Passing options where shapes were expected used to drop them silently.
        const givenShapes = (isKernelShapeOrCollection(shapesOrOptions) || typeof shapesOrOptions === 'string')
                                ? shapesOrOptions
                                : null;
        const givenOptions = (givenShapes === null) ? shapesOrOptions as ViewOptions : options;

        newViewContainer.setOptions(givenOptions);

        if(givenShapes !== null)
        {
            this.shapes(givenShapes as ShapeCollection|string);
        }
        return this;
    }

    /** Add an image to the active page: an http(s) url, a data: uri, a path like
     *  '/img/logo.png', or SVG markup itself ('<svg viewBox="0 0 80 40">…</svg>'), which stays
     *  vector in the PDF. It fills the page until width(), height() and position() say otherwise.
     *  @param url      Where the image is, or the SVG itself.
     *  @param options  How to show it:
     *   - fit: 'contain' (default, all of it), 'cover' (fill the box, cropped) or 'fill' (stretched)
     *   - align: where it sits in its box, like ['left', 'top'] (default)
     *   - opacity, brightness, contrast, grayscale: [0-100]
     */
    image(url:string, options?:ImageOptions):this
    {
        if(typeof url !== 'string' || url.trim() === ''){ throw new Error(`Document::image: Please supply a string with the image url`);}
        // http(s), a data: uri, or a path on the app's own origin ('/img/logo.png' — which
        // is what the default titleblock logo is). Any OTHER scheme is refused: 'file:' and
        // friends are not something a document should be able to reach.
        const scheme = url.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
        if(scheme && !['http','https','data'].includes(scheme))
        {
            throw new Error(`Document::image: Cannot load an image from '${scheme}:'. Use an http(s) url, a data: uri, or a path like '/img/logo.png'.`);
        }

        const newImageContainer = new Image(url, options).on(this._getOrMakeActivePage());
        this._activeContainer = newImageContainer;

        return this;
    }

    /** Add a QR code to the active page: a link (or any text) a phone opens from the printed
     *  document. Drawn as vectors, so it stays sharp at any print size.
     *  @param data     What the code holds, like 'https://archiyou.com/designs/me/shelf'.
     *  @param options  { size }: its width and height, default '20mm'. Keep it at 15mm or more
     *                  for a link with parameters: a phone has to tell its squares apart.
     *
     *  titleblock({ qr: true }) places one when the script is published as an open design: the
     *  link to share a build of it.
     *
     *  @example
     *  box(100)
     *  docs.create('plan')
     *      .page('front')
     *      .qr('https://archiyou.com', { size: '25mm' })
     *      .position(0, 0)
     *      .pivot(0, 0)
     */
    qr(data:string, options?:{ size?:WidthHeightInput }):this
    {
        const QR_MAX_CHARS = 1000; // a code for more is too fine to scan from paper
        if(typeof data !== 'string' || data.trim() === ''){ throw new Error(`Document::qr: Please supply the text or link for the code`); }
        if(data.length > QR_MAX_CHARS){ throw new Error(`Document::qr: ${data.length} characters is too much for a code on paper: keep it under ${QR_MAX_CHARS}`); }

        const size = options?.size ?? '20mm';
        this._activeContainer = new Qr(data).on(this._getOrMakeActivePage());
        return this.width(size).height(size);
    }

    /** Add a line of text to the active page, at its top left until position() says
     *  otherwise. See textarea() for text that wraps.
     *  @param text     The text, or a number. Or the text in your own words per language, like
     *                  { en: 'Foundations', nl: 'Funderingen' }: a reader sees theirs, and the
     *                  first is translated on publish into the languages it does not have.
     *  @param options  How it looks:
     *   - size: in points, or with units like '5mm' (default '7mm')
     *   - color: like 'red' or '#336699' (default black)
     *   - bold: true for bold
     *   - angle: rotation in degrees
     *
     *  @example
     *  box(100)
     *  docs.create('plan')
     *      .page('cover')
     *      .text('Workbench', { size: '12mm', bold: true })
     *      .position('center').pivot('center')
     */
    text(text:string|number|LocaleTexts, options?:TextOptions):this
    {
        const [source, byLocale] = this._textAndLocales(text, 'text');
        const newTextContainer = new Text(source, options).on(this._getOrMakeActivePage());
        (newTextContainer as any)._textByLocale = byLocale;
        this._activeContainer = newTextContainer;
        return this;
    }

    /** Add text that wraps within its box: 100mm wide and 60% of the page high, until
     *  width() and height() say otherwise. A new line ('\n') starts a new line.
     *  @param text     The text, or a number, or the text per language as in text().
     *  @param options  As text(): size (default '7mm'), color, bold; and lineHeight, the
     *                  distance between lines times the size (default 1.4).
     *
     *  @example
     *  box(100)
     *  docs.create('manual')
     *      .page('foundations')
     *      .textarea({ en: 'Two basic options.', nl: 'Twee basisopties.' }, { size: '3mm' })
     *      .width(0.4).height('20mm')
     */
    textarea(text:string|number|LocaleTexts, options?:TextOptions):this
    {
        const [source, byLocale] = this._textAndLocales(text, 'textarea');
        const newTextAreaContainer = new TextArea(source, options).on(this._getOrMakeActivePage());
        (newTextAreaContainer as any)._textByLocale = byLocale;
        this._activeContainer = newTextAreaContainer;
        return this;
    }

    /** The text a container shows without a locale (the source, which is published and
     *  translated), and the author's own words per language when given as { en: …, nl: … } */
    _textAndLocales(text:string|number|LocaleTexts, method:string):[string, LocaleTexts|undefined]
    {
        if(typeof text === 'number'){ return [text.toString(), undefined]; }
        if(typeof text === 'string'){ return [text, undefined]; }
        const entries = (text && typeof text === 'object' && !Array.isArray(text)) ? Object.entries(text) : [];
        if(entries.length === 0 || entries.some(([lang, t]) => typeof t !== 'string' || !/^[a-z]{2,3}$/i.test(lang)))
        {
            throw new Error(`Document::${method}(): Please supply a string, a number, or the text per language like { en: 'Foundations', nl: 'Funderingen' }`);
        }
        const byLocale = Object.fromEntries(entries.map(([lang, t]) => [lang.toLowerCase(), t])) as LocaleTexts;
        return [entries[0][1] as string, byLocale];
    }

    /** Add a table to the active page: a Calc table by name (like the list of make.parts(...).list()),
     *  or rows of your own.
     *  @param nameOrData  The name of a Calc table, or rows like [{ part: 'leg', qty: 4 }].
     *  @param options  How it looks (TableContainerOptions):
     *   - style: 'clean' (default: lines between the rows, a quiet header in capitals, numbers to
     *     the right), 'grid' (every cell boxed, a grey header) or 'plain' (no lines)
     *   - title (above) and caption (below): text, or { text, size, color, bold, align }
     *   - columns: which and in what order (['part', 'qty']), or per column { label, width
     *     ('20mm' or 0.2 of the table), align, color, bold, unit, badge, under }
     *   - header: false, or { fill, color, uppercase, size, bold }; footer: false hides the totals
     *   - font: { size (pt), color }; rowHeight (x the text); padding (mm); zebra ('#f5f5f7')
     *   - borders: true, false, 'horizontal', 'vertical', or { horizontal, vertical, outer, color,
     *     horizontalColor, verticalColor, width, outerWidth } (mm)
     *
     *  A Calc table's own style (Table.style(): its columns, title and caption) is read first,
     *  the options go over it. A table the document's pipeline makes is found when the document
     *  is made: by what the pipeline returns (`return { order: products.orderTable() }`), else by
     *  its name in Calc.
     *
     *  A part list: `stool = make.parts(); stool.list()` makes the table 'stool list', with its
     *  letters as badges and what each part is under its name: `.table('stool list')`.
     *
     *  @example
     *  rows = [{ part: 'seat', qty: 1, length: 400 }, { part: 'leg', qty: 4, length: 700 }]
     *  docs.create('parts').page('list')
     *      .table(rows, { title: 'Parts', caption: '5 pieces', columns: { length: { unit: 'mm' } } })
     *      .table(rows, { style: 'grid', borders: { verticalColor: '#999999' }, zebra: '#f5f5f7' })
     *      .position(0, 0.5)
    */
    table(nameOrData:ContainerTableInput, options?:TableOptions):this
    {
        if(!isContainerTableInput){ throw new Error(`Document::table: Please enter a name of existing Calc Table or data rows in format [{ rows: [[x1,y1,z1],[x2,y2,z2]] columns: ['field1', 'field2', 'field3']}`); }
        if(typeof nameOrData === 'string' && !this._docs._archiyou.calc){ throw new Error(`Document::table: Cannot get table data from Calc module. Calc is not initialized. Use calc.init()`); }

        // not made yet, by the document's pipeline: found when the document is made
        if(typeof nameOrData === 'string' && !this._docs._archiyou.calc.tables().includes(nameOrData) && this._pipelines.length > 0)
        {
            const later = new Table(null, { ...options }).on(this._getOrMakeActivePage());
            later._ref = nameOrData;
            this._activeContainer = later;
            return this;
        }
        if(typeof nameOrData === 'string' && !this._docs._archiyou.calc.tables().includes(nameOrData as string)){ { throw new Error(`Document::table: Cannot get table data from Calc module. No such table: '${nameOrData}'. Available tables: ${this._docs._archiyou.calc.tables().join(',')}`); } }

        // either a Calc table (its rows, totals and own style) or rows of your own: [{ col1: v1, col2: v2 }, ...]
        const newTable = (typeof nameOrData === 'string')
            ? new Table(null, { ...options }).fromCalcTable(this._docs._archiyou.calc.db.table(nameOrData as string)).on(this._getOrMakeActivePage())
            : new Table(nameOrData as DataRows, { ...options }).on(this._getOrMakeActivePage());

        this._activeContainer = newTable;

        return this;
    }

    /** Add a chart to the active page: a line, bar, scatter or pie chart, from a spec, a Calc table
     *  by name, or rows of your own. As wide as the page's content area, as high as its width
     *  asks (change with .width() and .height(), or the options width and height).
     *  @param input  A spec: { type: 'line'|'bar'|'scatter'|'pie', ... } (see the examples), the
     *     name of a Calc table, or rows like [{ month: 'Jan', heating: 120 }].
     *  @param options  Which columns of a table it shows, and how it looks (ChartOptions):
     *   - type: 'line', 'bar' (default), 'scatter' or 'pie'
     *   - x: the column along x, with the categories, or with the names of the slices (default the
     *     first column with text); y: the columns with values, each a series (default every column
     *     with numbers); label: a scatter's column with the names of its points
     *   - unit, xUnit, yUnit; stacked and horizontal (bars); threshold: { y, name } (scatter)
     *   - title (above), caption (below); colors: the palette, in order; decimals (of values)
     *   - width, height: like .width() and .height()
     *
     *  Series take the colours in order, a legend comes by itself from two series on, and numbers
     *  are written in the user's language. A pie shows at most 5 slices (max), the smallest are
     *  joined as 'other'. A table the document's pipeline makes is found when the document is made.
     *
     *  @example
     *  calc.table('energy', [{ month: 'Jan', heating: 120, cooling: 0 }, { month: 'Jul', heating: 0, cooling: 45 }])
     *  docs.create('energy').page('year')
     *      .chart({ type: 'line', x: [1, 2, 3, 4], unit: '°C', series: [
     *          { name: 'indoor', values: [20, 21, 23, 22] },
     *          { name: 'outdoor', values: [12, 15, 19, 16], dashed: true }] }, { title: 'Temperature' })
     *      .chart({ type: 'bar', categories: ['as drawn', 'insulated'], unit: 'kWh',
     *          series: [{ name: 'heating', values: [604, 130] }] })
     *      .chart({ type: 'scatter', xUnit: 'kWh', yUnit: 'h', threshold: { y: 50, name: 'limit' },
     *          points: [{ x: 604, y: 80, label: 'as drawn' }, { x: 130, y: 20, label: 'insulated' }] })
     *      .chart({ type: 'pie', unit: 'W/K', slices: [{ name: 'walls', value: 80 }, { name: 'roof', value: 36 }] })
     *      .chart('energy', { type: 'line', x: 'month', y: ['heating', 'cooling'], unit: 'kWh' })
    */
    chart(input:ContainerChartInput, options?:ChartOptions):this
    {
        const calc = this._docs._archiyou?.calc;
        if(typeof input === 'string' && !calc){ throw new Error(`Document::chart: Cannot get table data from Calc module. Calc is not initialized. Use calc.init()`); }
        if(!(typeof input === 'string' || Array.isArray(input) || isChartSpec(input)))
        {
            throw new Error(`Document::chart: Please give a spec like { type: 'bar', categories: ['A', 'B'], series: [{ name: 'heating', values: [604, 130] }] }, the name of a Calc table, or rows like [{ month: 'Jan', heating: 120 }]`);
        }
        const known = typeof input === 'string' && calc.tables().includes(input);
        if(typeof input === 'string' && !known && this._pipelines.length === 0)
        {
            throw new Error(`Document::chart: Cannot get table data from Calc module. No such table: '${input}'. Available tables: ${calc.tables().join(',')}`);
        }

        // a table: its rows now, or (the document's pipeline makes it) when the document is made
        const chart = (typeof input === 'string')
            ? (known ? new Chart(null, options).fromCalcTable(calc.db.table(input)) : new Chart(null, options))
            : new Chart(input as any, options);
        if(typeof input === 'string' && !known){ chart._ref = input; }
        chart.on(this._getOrMakeActivePage());
        if(options?.width !== undefined){ chart.width(options.width); }
        if(options?.height !== undefined){ chart.height(options.height); }

        this._activeContainer = chart;
        return this;
    }


    //// GRAPHICAL ELEMENTS ////

    /** Draw a rectangle on the active page, centered on its position.
     *  @param input  A size for a square (a number in document units, or like '20mm'), or
     *                { width, height, round }.
     *  @param style  { lineWidth (default 3, in points), strokeColor (default black), fillColor }
     *
     *  @example
     *  box(100)
     *  docs.create('plan')
     *      .page('marks')
     *      .rect({ width: 40, height: 20 }, { strokeColor: 'blue', lineWidth: 1 })
     *      .position('center')
     */
    rect(input?:number|string|DocGraphicInputRect, style?:DocPathStyle):this
    {
        const RECT_DEFAULT_LINE_WIDTH = 3; // in pnt
        const RECT_DEFAULT_FILL_COLOR = null;
        const RECT_DEFAULT_STROKE_COLOR = 'black';

        if(typeof input === 'number' || typeof input === 'string'){ input = { width: input, height:input } as DocGraphicInputRect } // convert to DocGraphicInputRect
        else if(!(typeof input === 'object' && (input.width))){ throw new Error(`Document::rect: Please supply at least a number (width=height) or options object { width, height, ?round, ?units, ?data }}`); }

        input.height = input.height ?? input.width; // make sure we got height or make equal sides

        // styling
        if(!style)
        {
            console.warn(`Document::rect(input, style): You can use the argument style { lineWidth, strokeColor, fillColor } to style this rect!`)
            input.style = {};
        }
        else {
            // styling
            input.style = style;
            input.style.lineWidth = (input.style?.lineWidth)
                                        ? convertValueFromToUnit(this._splitInputNumberUnits(input.style.lineWidth)[0],
                                                                    this._splitInputNumberUnits(input.style.lineWidth)[1],
                        'pnt')  : RECT_DEFAULT_LINE_WIDTH; // always in pnts
            input.style.strokeColor = input.style?.strokeColor ?? RECT_DEFAULT_STROKE_COLOR;
            input.style.fillColor = input.style?.fillColor ?? RECT_DEFAULT_FILL_COLOR;
        }

        const newGraphicContainer = new Graphic('rect', input).on(this._getOrMakeActivePage());
        this._activeContainer = newGraphicContainer;

        // a size in units is that size on the page (see _resolveWidthHeightInput)
        this.width(this._splitInputNumberUnits(input.width).join('') as ValueWithUnitsString);
        this.height(this._splitInputNumberUnits(input.height).join('') as ValueWithUnitsString);

        return this;
    }

    /** Draw a circle on the active page, centered on its position.
     *  @param input  A radius (a number in document units, or like '10mm'), or { radius }.
     *  @param style  { lineWidth (default 3, in points), strokeColor (default black), fillColor }
     */
    circle(input?:number|string|DocGraphicInputCircle, style?:DocPathStyle):this
    {
        const CIRCLE_DEFAULT_LINE_WIDTH = 3; // in pnt
        const CIRCLE_DEFAULT_FILL_COLOR = null;
        const CIRCLE_DEFAULT_STROKE_COLOR = 'black'

        if(typeof input === 'number' || typeof input === 'string'){ input = { radius: input } as DocGraphicInputCircle }
        else if(!(typeof input === 'object' && (input.radius))){ throw new Error(`Document::circle: Please supply at least a number (for radius) or options object { radius, ?units, ?data }}`); }

        // radius is converted into container width and height that will be used for rendering, but for later reference we set units
        input.radius =  this._splitInputNumberUnits(input.radius)[0];
        input.units = this._splitInputNumberUnits(input.radius)[1]; // will be default doc units (mm) is not given

        // styling
        if(!style){ console.warn(`Document::circle(input, style): You can use the argument style { lineWidth, strokeColor, fillColor } to style this rect!`) }

        // styling
        input.style = style ?? {};
        input.style.lineWidth = (input.style?.lineWidth)
                                    ? convertValueFromToUnit(this._splitInputNumberUnits(input.style.lineWidth)[0], this._splitInputNumberUnits(input.style.lineWidth)[1],
                    'pnt')  : CIRCLE_DEFAULT_LINE_WIDTH; // always in pnts
        input.style.strokeColor = input.style?.strokeColor ?? CIRCLE_DEFAULT_STROKE_COLOR;
        input.style.fillColor = input.style?.fillColor ?? CIRCLE_DEFAULT_FILL_COLOR;


        const newGraphicContainer = new Graphic('circle', input).on(this._getOrMakeActivePage());
        this._activeContainer = newGraphicContainer;

        this.width(this._splitInputNumberUnits(input.radius*2).join('') as ValueWithUnitsString);
        this.height(this._splitInputNumberUnits(input.radius*2).join('') as ValueWithUnitsString);

        return this;
    }


    /** Draw ortho (horizontal|vertical) line graphic on current page
     *  @param input string (10mm), number (10, with default units, mm) or object with options
     *  @param thickness strokeWidth
     *  @param color
     */
    _oline(type:'h'|'v', input?:string|number|DocGraphicInputOrthoLine, thickness?:number|string, color?:string):this
    {
        const STROKE_DEFAULT_WIDTH = 3; // in pnt
        const STROKE_DEFAULT_COLOR = 'black'

        if(!input || (typeof input === 'object' && !input.length))
        {
            throw new Error(`Document::hline: Please supply at least a number (length) or options object { length, ?units, ?data }}`);
        }

        // verify input in object
        if (typeof input === 'object')
        {
            // NOTE: _splitInputNumberUnits always return number and units (default if none given)
            input = {
                        ...input, // take over attributes like thickness
                        length: this._splitInputNumberUnits(input.length)[0],
                        units: this._splitInputNumberUnits(input.length)[1],
                    } as DocGraphicInputOrthoLine;
        }
        else {
            // or a raw number or string
            input = { length: this._splitInputNumberUnits(input)[0], units: this._splitInputNumberUnits(input)[1] } as DocGraphicInputOrthoLine;
        }

        // styling
        if(!input.style){ input.style = {}}

        // Style attributes can be in DocGraphicInputOrthoLine
        thickness = thickness ?? input?.thickness;
        color = color ?? input?.color;


        input.style.lineWidth = (thickness)
            ? convertValueFromToUnit(
                    this._splitInputNumberUnits(thickness)[0],
                    this._splitInputNumberUnits(thickness)[1],
                    'pnt')  : STROKE_DEFAULT_WIDTH; // always in pnts
        input.style.strokeColor = color || STROKE_DEFAULT_COLOR;

        const newGraphicContainer = new Graphic((type === 'h') ? 'hline' : 'vline', input)
                                        .on(this._getOrMakeActivePage());

        this._activeContainer = newGraphicContainer;

        if(type === 'h')
        {
            // a length in units is that length on the page (see _resolveWidthHeightInput)
            this.width(`${input.length}${input.units}` as ValueWithUnitsString);
            this.height(`${input.style.lineWidth}pnt` as ValueWithUnitsString);
        }
        else {
            this.height(`${input.length}${input.units}` as ValueWithUnitsString);
            this.width(`${input.style.lineWidth}pnt` as ValueWithUnitsString);
        }

        this.pivot([0,1]); // default pivot left top instead of Graphic default center ([0.5,0.5])


        return this;
    }

    /** Draw a horizontal line on the active page, from its position to the right.
     *  @param input      Its length: a number in document units, a size like '50mm', or
     *                    { length, thickness, color }.
     *  @param thickness  Line width, in points or with units (default 3 points).
     *  @param color      (default black)
     *
     *  @example
     *  box(100)
     *  docs.create('plan')
     *      .page('sheet')
     *      .hline('100mm', 1).position(0, 0.5)
     */
    hline(input?:string|number|DocGraphicInputOrthoLine, thickness?:number|string, color?:string):this
    {
        return this._oline('h', input, thickness, color);
    }

    /** Draw a vertical line on the active page, from its position down. See hline().
     *  @param input      Its length: a number in document units, a size like '50mm', or
     *                    { length, thickness, color }.
     *  @param thickness  Line width, in points or with units (default 3 points).
     *  @param color      (default black)
     */
    vline(input?:string|number|DocGraphicInputOrthoLine, thickness?:number|string, color?:string):this
    {
        return this._oline('v', input, thickness, color);
    }

    //// VARIABLES ////

    /** Name the active container, to set its content later with set(name, value): text
     *  that is only known later in the script, or that a component's user fills in.
     *  @param name  The variable name.
     *
     *  @example
     *  box(100)
     *  docs.create('plan')
     *      .page('cover')
     *      .text('Untitled').var('title')
     *      .set('title', 'Workbench')
     */
    var(name:string):this
    {
        if(typeof name !== 'string' || name.length === 0){ throw new Error(`Document::var(name): Please supply a variable name as string!`); }
        if(!this._activeContainer){ throw new Error(`Document::var(name): No active container to set variable for!`); }

        if(name in this._variables)
        {
            const current = [this._variables[name]].flat().map(c => c.name).join(', ');
            console.user(`Document::var(name): Overwriting existing variable "${name}" that refers to container "${current}"!`);
        }
        this._variables[name] = this._activeContainer;

        return this;
    }

    /** Mark the active container's text as one of the documents' own words (a title block
     *  label): see Document._localize */
    _markWord(on:boolean = true):this
    {
        if(on && this._activeContainer){ this._activeContainer._word = true; }
        return this;
    }

    /** Add the active container to a variable that can refer to more than one, so set() fills
     *  all of them: a titleblock on every page is set in one go */
    _varAdd(name:string):this
    {
        this._variables[name] = [this._variables[name] ?? []].flat().concat(this._activeContainer);
        return this;
    }

    /** Alias of var(): name the active container to set its content later with set(name, value).
     *  @param name  The variable name.
     */
    tag(name:string):this
    {
        console.user(`Document::tag(name): tag() is an alias of var(). Please use var("${name}") instead.`);
        return this.var(name);
    }

    /** Set the content of the container(s) named with var(), like a title block's
     *  'titleblock:title'.
     *  @param name   The variable name.
     *  @param value  The new content.
     */
    set(name:string, value:string):this
    {
        if(typeof name !== 'string' || name.length === 0){ throw new Error(`Document::set(name, value): Please supply a variable name as string!`); }
        if(!value){ throw new Error(`Document::set(name, value): Please supply a variable value!`); }
        if(!(name in this._variables)){ 
            const available = Object.keys(this._variables);
            throw new Error(`Document::set(name, value): Variable "${name}" does not exist. ${(available.length > 0) ? `Available are: ${available.join(', ')}` : 'No vars available'}`); }

        [this._variables[name]].flat().forEach(c => c.setContent(value));

        return this;
    }


    //// BLOCKS OF CONTAINERS ////

    /** Place a title block in the bottom right of the active page: the title, an optional
     *  description, designer, licenses, logo, version, units, metrics and the parameters of the run.
     *  @param data  { title, description, designer, logoUrl, designLicense, manualLicense, qr }. Defaults:
     *               'Untitled', no description, 'Unknown', the Archiyou logo, 'CC BY-NC', 'CC BY-NC' and false.
     *               A description is a short text (two lines at most) under the title, with a
     *               thin line between it and the designer line. Without one that row is left out.
     *               With qr: true a published open design gets a QR code next to the block: the
     *               link to share a build of it.
     *
     *  Its texts are variables, to set later with set(): 'titleblock:title', 'titleblock:description'
     *  (only when a description was given), 'titleblock:designer', 'titleblock:designLicense',
     *  'titleblock:manualLicense', 'titleblock:logoUrl', 'titleblock:version', 'titleblock:units',
     *  'titleblock:metrics' and 'titleblock:params'.
     *  With a titleblock on more pages, set() changes all of them.
     *
     *  'titleblock:units' says what the drawing's bare numbers are in ('All dimensions in mm').
     *  It is empty when the document is imperial: imperial values carry their own marks.
     *
     *  @example
     *  box(100)
     *  docs.create('plan')
     *      .page('front')
     *      .titleblock({ title: 'Workbench', designer: 'Me' })
     */
    titleblock(data?:TitleBlockInput):this
    {
        const before = new Set(this._getOrMakeActivePage()._containers ?? []);
        const TITLE_BLOCK_NUM = 60;
        const TITLEBLOCK_WIDTH = `${TITLE_BLOCK_NUM}mm`;
        // in fractions of the content area, as positions and plain-number sizes are
        const BLOCK_MARGIN = this._activePage._contentRel('1mm', 'height');

        const DEFAULT_SETTINGS = {
            title : 'Untitled',
            designer : 'Unknown',
            logoUrl: DOC_DEFAULT_LOGO_URL,
            designLicense: 'CC BY-NC',
            manualLicense: 'CC BY-NC',
            qr: false,
        }

        if(!data){
            throw new Error('Document::titleblock: Please provide information { title, description, designer, logoUrl, designLicense, manualLicense, qr }');
        }

        const settings = { ...DEFAULT_SETTINGS, ...data } as TitleBlockInput;

        // logo
        this.image(settings.logoUrl)
            .pivot(1,0) // right bottom
            .position(1,0) // right bottom
            .width('30mm')
            .height('8mm')
            ._varAdd('titleblock:logoUrl')

        // Version info left of the logo, which is 30mm wide at the right of the content area
        this.text(this._getVersionSummary(), { size: '2mm'})
            .width(`${TITLE_BLOCK_NUM/2}mm`)
            .height('3mm')
            .pivot(1,0)
            .position(1 - this._activePage._contentRel('30mm', 'width'), this._activePage._contentRel('6mm', 'height'))
            ._varAdd('titleblock:version');

        // What the bare numbers on the drawing are in, right under the version
        this.text(this._dimensionUnitNote(), { size: '2mm'})
            .width(`${TITLE_BLOCK_NUM/2}mm`)
            .height('3mm')
            .pivot(1,0)
            .position(1 - this._activePage._contentRel('30mm', 'width'), this._activePage._contentRel('3mm', 'height'))
            ._varAdd('titleblock:units');

        // Metric labelblock
        this.labelblock('metrics', this._getMetricSummary(), { y: '11mm', width: TITLEBLOCK_WIDTH, numTextLines: 2, vars: ['titleblock:metrics'], wordLabels: true }); // TODO: dynamic param readout
        const metricsBlock = this.lastBlock();

        // Param labelblock
        this.labelblock('params', this._getParamSummary(), { y: metricsBlock.bbox[3] + BLOCK_MARGIN, width: TITLEBLOCK_WIDTH, numTextLines: 2, vars: ['titleblock:params'], wordLabels: true }); // TODO: dynamic param readout
        const paramsBlock = this.lastBlock();

        // Info labelblock
        this.labelblock(
                        ['designer', 'design license', 'manual license'],
                        [ settings.designer, settings.designLicense, settings.manualLicense],
                        { y: paramsBlock.bbox[3] + BLOCK_MARGIN, textSize : '3.5mm', width: TITLEBLOCK_WIDTH, numTextLines: 1,
                          vars: ['titleblock:designer', 'titleblock:designLicense', 'titleblock:manualLicense'], wordLabels: true });
        const designBlock =  this.lastBlock();

        // Where the title's rule goes: right above the designer block, or above the
        // description row when there is one
        let titleRuleY = designBlock.bbox[3] + BLOCK_MARGIN*2;

        // Description: an optional row under the title, a thin line between it and the designer block
        if(settings.description)
        {
            const DESCRIPTION_HEIGHT = this._activePage._contentRel('7mm', 'height'); // two lines of 3mm

            this.hline({ thickness: '0.5pnt', color: 'black', length: TITLEBLOCK_WIDTH })
                .position(1, titleRuleY)
                .pivot(1,0.5)

            this.textarea(settings.description, { size: '3mm' })
                .width(TITLEBLOCK_WIDTH)
                .height(DESCRIPTION_HEIGHT)
                .pivot(1,0)
                .position(1, titleRuleY + BLOCK_MARGIN)
                ._varAdd('titleblock:description');

            titleRuleY += BLOCK_MARGIN + DESCRIPTION_HEIGHT + BLOCK_MARGIN;
        }

        this.hline({ thickness: '2pnt', color: 'black', length: TITLEBLOCK_WIDTH})
            .position(1, titleRuleY)
            .pivot(1,0.5)
        // header
        this.text( data?.title || DEFAULT_SETTINGS.title, { size: '8mm', bold: true })
            .pivot(1,0)
            .width(TITLEBLOCK_WIDTH)
            .position(1, titleRuleY)
            ._varAdd('titleblock:title');

        // The share link of an open design, when asked for: left of the title block, bottom aligned, with a line
        // under it saying what it is for (plans/COMMUNITY.md)
        const shareUrl = settings.qr ? this._getShareUrl() : null;
        if(shareUrl)
        {
            const QR_SIZE_MM = 20;
            const qrRight = 1 - this._activePage._contentRel(`${TITLE_BLOCK_NUM + 3}mm`, 'width');
            this.qr(shareUrl, { size: `${QR_SIZE_MM}mm` })
                .pivot(1,0)
                .position(qrRight, this._activePage._contentRel('4mm', 'height'))
                ._varAdd('titleblock:qr');
            this.text('Scan to share your build', { size: '2mm' })
                ._markWord()
                .width(`${QR_SIZE_MM + 4}mm`)
                .height('3mm')
                .pivot(1,0)
                .position(qrRight + this._activePage._contentRel('2mm', 'width'), this._activePage._contentRel('0.5mm', 'height'));
        }

        // Values, not words: never translated (the run's own numbers and names, the licences)
        TITLEBLOCK_VALUES.forEach(name => [this._variables[name] ?? []].flat().forEach((c:any) => { c._untranslated = true; }));
        // its containers are one block to the page's layout check (see Page._warnOverlaps)
        (this._activePage?._containers ?? []).filter(c => !before.has(c)).forEach(c => { c._layoutGroup = 'titleblock'; });

        return this;
    }

    _getParamSummary():string
    {
        const PARAM_SPLIT_CHARS = ['_','-', ' ']; // at which chars to split the param name
        const PARAM_NAME_MAXCHAR = 4;
        const PARAM_IS_VALUE_CHAR = ':'
        const PARAM_SEPERATOR_CHAR = ' '

        // Params + values come from the ParamManager in the running scope: it holds the
        // live set — both the params that came in on the request AND any declared from
        // the script with $PARAMS.define() — each with its current value.
        //
        // NOTE: this used to read `_archiyou.worker._activeExecRequest`. There is no
        // `worker` module on ArchiyouModules (a leftover from the pre-monorepo app), so
        // the lookup was always undefined and every titleblock read "no parameters".
        // Only the fields the summary needs — ScriptParam instances and plain wire data
        // (ScriptParamData) both satisfy this, so either source can be read the same way.
        type ParamSummarySource = { name?:string, label?:string, default?:any, _value?:any, units?:string };

        const paramManager = (this._docs._archiyou?.runner?.getActiveScope?.() as any)?._paramManager;
        const managedParams = paramManager?.getParams?.() as Array<ParamSummarySource>|undefined;

        // Fall back to the request's own params when there is no manager (e.g. a doc
        // rendered outside a run).
        const requestParams = this._docs._archiyou?.runner?.getActiveExecRequest?.()?.script?.params as Record<string,ScriptParamData>;
        const params:Array<ParamSummarySource> = managedParams ?? (requestParams ? Object.values(requestParams) : []);

        if (params.length === 0){ return 'no parameters' }

        const paramsWithValues = params.map((p) => ({
                                    name: p?.name,
                                    label: p?.label,
                                    value: (p as any)?._value ?? p?.default,
                                    units: p?.units,
                                }))

        // what the user cannot set now (hidden by visibleIf(false)) is not what this run is
        const shown = paramsWithValues.filter((p, i) => (params[i] as any)?.visible !== false && (p.label || p.name));
        const names = this._summaryNames(shown.map(p => (p.label || p.name)!), PARAM_SPLIT_CHARS, PARAM_NAME_MAXCHAR);
        return shown.map((p, i) => `${names[i]}${PARAM_IS_VALUE_CHAR}${this._formatTitleBlockValue(p.value, p.units)}`)
            .join(PARAM_SEPERATOR_CHAR)

    }

    _getMetricSummary():string
    {
        const METRIC_SPLIT_CHARS = ['_','-', ' ']; // at which chars to split the param name
        const METRIC_NAME_MAXCHAR = 4;
        const METRIC_IS_VALUE_CHAR = ':'
        const METRIC_SEPERATOR_CHAR = ' '

        // Object.values(undefined) THROWS — the `if(!metrics)` below never caught a missing
        // calc module, it just crashed titleblock() (and with it the whole document).
        const metrics = Object.values((this._docs._archiyou as any)?.calc?.metrics() ?? {}); // TODO: publishScript too?
        if (metrics.length === 0)
        {
            return 'no metrics'
        }

        const named = metrics.filter((m: any) => m.label || m.name); // unnamed metric: nothing sensible to summarise
        const names = this._summaryNames(named.map((m: any) => m.label || m.name), METRIC_SPLIT_CHARS, METRIC_NAME_MAXCHAR);
        return named.map((m: any, i: number) => {
            // an imperial length carries its marks, so the unit is not written after it
            const unit = m?.options?.unit;
            const unitText = this._isLengthWithMarks(unit) ? '' : ` ${unit ?? ''}`;
            return `${names[i]}${METRIC_IS_VALUE_CHAR}${this._formatTitleBlockValue(m.data, unit)}${unitText}`;
        })
        .join(METRIC_SEPERATOR_CHAR)
    }

    /** The short names of params or metrics in the title block: a name of up to `maxChars`
     *  characters as it is, a longer one by the first letters of its words (BEAM_WIDTH: BW). Only
     *  its words of letters and digits count, and not what is between brackets: 'floor area
     *  (net)' is FA, not FA(. Two that would be the same take more of their last word, then
     *  their words between brackets too, so each says which it is ('Overhangs same' OSA and
     *  'Overhangs size' OSI, not twice OS) */
    _summaryNames(names:Array<string>, splitChars:Array<string>, maxChars:number):Array<string>
    {
        const MORE_LETTERS = 3;
        const wordsOf = (name:string) => (this._splitStringRecurse([name], splitChars) ?? [])
            .map(w => w.replace(/[^\p{L}\p{N}]/gu, ''))
            .filter(w => w.length > 0);
        // the variants of a name, from the shortest: without its brackets, then with them
        const variant = (name:string, v:number):string =>
        {
            if(name.length <= maxChars){ return name; }
            const bare = name.replace(/\([^)]*\)?/g, ' ');
            const [text, extra] = (v <= MORE_LETTERS && wordsOf(bare).length > 0) ? [bare, v] : [name, Math.max(0, v - MORE_LETTERS - 1)];
            const words = wordsOf(text).slice(0, maxChars);
            if(words.length === 0){ return name.slice(0, maxChars); }
            const last = words[words.length - 1];
            return words.slice(0, -1).reduce((agg, w) => agg + w[0].toUpperCase(), '') + last.slice(0, 1 + extra).toUpperCase();
        }
        const tried = names.map(() => 0);
        const result = names.map(n => variant(n, 0));
        // the ones that are the same take their next variant, until they differ (or have none left)
        for(let round = 0; round < 2*(MORE_LETTERS + 1) + 4; round++)
        {
            const clashing = result.map((r, i) => result.some((o, j) => j !== i && o === r));
            if(!clashing.some(Boolean)){ break; }
            clashing.forEach((c, i) => { if(c){ tried[i]++; result[i] = variant(names[i], tried[i]); } });
        }
        return result;
    }

    /** A param or metric value, short enough for the titleblock.
     *
     *  A length (a number with a length unit, or a string like '1200mm') is written in the
     *  document's unit system: imperial reformats it with its own marks (47 1/4", 9'-10 1/8"),
     *  metric keeps it in the unit it came in, the one the rest of the drawing reads in.
     *  Formatted lengths are never cut; other strings are.
     *
     *  @param sourceUnit the unit a numeric value is in. Anything not a length unit (€, kg)
     *      leaves the value as it is.
     */
    _formatTitleBlockValue(v:any, sourceUnit?:string):string
    {
        const TITLE_BLOCK_VALUE_MAXCHAR = 16; // 'Light (Rc 3)' whole; longer ones end in an ellipsis

        if(v === null || v === undefined){ return 'none' }
        if(typeof v === 'boolean'){ return v ? 'yes' : 'no' }

        // a number with its unit written after it: '1200mm', '123.456 mm'
        const withUnit = (typeof v === 'string') ? v.trim().match(/^(-?[\d.]+)\s*([a-z]+)$/) : null;
        if(withUnit && isNumeric(withUnit[1]) && isLengthUnit(withUnit[2]))
        {
            return this._formatTitleBlockValue(parseFloat(withUnit[1]), withUnit[2]);
        }
        if(typeof v === 'string' && ['true','false'].includes(v)){ return (v === 'true') ? 'yes' : 'no' }
        // a list (of openings, say): how many; another object has no short form
        if(Array.isArray(v)){ return String(v.length) }
        if(typeof v === 'object'){ return '…' }

        if(typeof v === 'number')
        {
            if(isLengthUnit(sourceUnit) && this.resolveUnitSystem() === 'imperial')
            {
                return formatFromUnit(v, sourceUnit, 'imperial');
            }
            return String(roundTo(v, 2));
        }

        const text = String(v);
        return (text.length > TITLE_BLOCK_VALUE_MAXCHAR) ? text.slice(0, TITLE_BLOCK_VALUE_MAXCHAR - 1).trimEnd() + '…' : text;
    }

    /** Whether a titleblock value was written with its own unit marks (imperial lengths are) */
    _isLengthWithMarks(unit?:string):boolean
    {
        return isLengthUnit(unit) && this.resolveUnitSystem() === 'imperial';
    }

    /** What the drawing's bare numbers are in: its dimensions and the lengths in the
     *  titleblock. Empty for imperial, where every value carries its own marks. */
    _dimensionUnitNote():string
    {
        if(this.resolveUnitSystem() === 'imperial'){ return '' }
        // whatever unit the model is in, see View: format.unit
        return 'All dimensions in mm';
    }

    /** Get version in different contexts
     *  In editor we use ScriptVersion->PublishScript instances
     *  In compute worker PublishScript
     */
    /** The link to share a build of this design, or null when the run is not of a published
     *  open design (`published.public`): /designs/{author}/{name}/share?v={version}&{params},
     *  on the app's own origin. The params are the ones that differ from their defaults, so
     *  the form knows the sizes the plans were made for; when they make the link too long for
     *  a small code, only the version goes. */
    _getShareUrl():string|null
    {
        const SHARE_URL_MAX = 160; // about the most a 20mm code holds that a phone still reads from paper

        const runner = this._docs._archiyou?.runner;
        const script = runner?.getActiveExecRequest?.()?.script as any;
        if(!script?.author || !script?.name || script?.published?.public !== true){ return null }

        const location = (globalThis as any).location;
        const base = this._docs.getAppBaseUrl() ?? ((location?.origin && location.origin !== 'null') ? location.origin : undefined);
        if(!base || !/^https?:\/\//.test(base)){ return null }

        const version = script.version || script.published?.version;
        const params = ((runner?.getActiveScope?.() as any)?._paramManager?.getParams?.() ?? []) as Array<ScriptParam>;
        let changes = '';
        try { changes = encodeParamChanges(params.filter(p => p instanceof ScriptParam)); }
        catch { changes = ''; } // a value the link cannot hold: the version alone still finds the design

        const link = (query:string) => `${base.replace(/\/$/, '')}/designs/${encodeURIComponent(script.author)}/${encodeURIComponent(script.name)}/share${query ? `?${query}` : ''}`;
        const head = version ? `v=${encodeURIComponent(version)}` : '';
        const full = link([head, changes].filter(Boolean).join('&'));
        return (full.length <= SHARE_URL_MAX) ? full : link(head);
    }

    _getVersion():string
    {
        // Same dead `_archiyou.worker` lookup as _getParamSummary(): read the running
        // request from the Runner instead, so a published/shared script shows its real
        // semver instead of a permanent 'v0'.
        const script = this._docs._archiyou?.runner?.getActiveExecRequest?.()?.script as any;
        const version = script?.version           // Script.version (set on publish/share)
            || script?.published?.version         // published metadata
            || '0'

        return `v${version}`
    }

    /** Get version string like 'v1.0 at 10-20-2025 */
    _getVersionSummary():string
    {
        return `${this._getVersion()} at ${new Date().toLocaleString('nl-NL')}`;
    }

    _splitStringRecurse(strings:Array<string>, splitChars:Array<string>):Array<string>
    {
        if(Array.isArray(splitChars) && splitChars.length > 0)
        {
            let newStrings = [];
            strings.forEach(s => {
                    newStrings = newStrings.concat(s.split(splitChars[0]))
                }
            ); // remain flat
            if (splitChars.length > 1)
            {
                newStrings = this._splitStringRecurse(newStrings, splitChars.slice(1))
            }

            return newStrings
        }
    }

    /** A block of labelled texts, like the fields of a title block: each label small above
     *  its text. The first label/text pair fills half of the block.
     *  @param labels   One label, or one per text.
     *  @param texts    One text, or several.
     *  @param options  x, y and width of the block (a fraction [0-1], '5%' or '40mm'),
     *                  textSize, labelSize, numTextLines, margin, line (a rule under the
     *                  label) and vars: names to set() the texts later.
     */
    labelblock(labels:string|Array<string>, texts:string|Array<string>, options:LabelBlockOptions = {}):this
    {
        this._getOrMakeActivePage();
        const MAX_ITEMS = 3; // max label/text pairs
        const LABELBLOCK_MARGIN_BETWEEN = '1mm'
        const LABELBLOCK_DEFAULTS = {
            x: 1, // right of page
            y: 0,
            width: '80mm',
            pivot: [1,0],
            textSize: '2.5mm',
            secondaryTextSize: '2mm',
            labelSize: '1.5mm',
            numTextLines: 1,
            margin: '1mm',
            line: true,
        } as LabelBlockOptions

        // Take care of multiple text/label, but no more than MAX_ITEMS
        labels = (typeof labels === 'string') ? [labels] : (Array.isArray(labels)) ? labels.slice(0,MAX_ITEMS) : null;
        texts = (typeof texts === 'string') ? [texts] : (Array.isArray(texts)) ? texts.slice(0,MAX_ITEMS) : null;

        if(!labels || !texts )
        {
            throw new Error(`Document::labelblock(): Please supply at least one label(s) and text(s). And optional: { x, y, width, pivot, textSize, labelSize, numTextLines, margin, line }`)
        }

        options = { ...LABELBLOCK_DEFAULTS, ...options }

        // prepare all info needed to start drawing: in fractions of the content area, where
        // positions and plain-number sizes are measured, so a millimeter is one on the page
        const blockWidthRel = this._activePage._contentRel(options.width, 'width');
        const blockMarginRel = this._activePage._contentRel(options.margin, 'height');
        const blockMarginBetweenRel = this._activePage._contentRel(LABELBLOCK_MARGIN_BETWEEN, 'height');

        const blockTextSizePnt = this.parseInputNumberUnitsConvertTo(options.textSize, 'pnt');
        const blockSecondaryTextSizePnt = this.parseInputNumberUnitsConvertTo(options.secondaryTextSize, 'pnt');
        const blockLabelSizePnt = this.parseInputNumberUnitsConvertTo(options.labelSize, 'pnt');
        const blockTextSizeRel = this._activePage._contentRel(blockTextSizePnt + 'pnt', 'height');
        const blockLabelSizeRel = this._activePage._contentRel(blockLabelSizePnt + 'pnt', 'height');

        const blockHeightRel = blockTextSizeRel*(options?.numTextLines ?? 1) + blockLabelSizeRel + 2*blockMarginRel + blockMarginBetweenRel;

        const xRel =  this._activePage._contentRel(options.x, 'width');
        const yRel = this._activePage._contentRel(options.y, 'height');

        // We always draw locally from left,bottom: shift positions based on pivot
        const blockXRel = xRel + (1-options.pivot[0])*blockWidthRel;
        const blockYRel = yRel - options.pivot[1]*blockHeightRel;

        this.hline({ thickness: '1pnt', color: 'black', length: blockWidthRel })
            .pivot(1,1)
            .position(blockXRel, blockYRel)

        labels.forEach((label,i,arr) =>
        {
            // label
            this.text(label, { size: blockLabelSizePnt})
            ._markWord(options.wordLabels === true)
            .width(blockWidthRel)
            .pivot((i==0) ? 1 : (arr.length > 1) ? 0.5*i/(arr.length-1) : 0.5,0)
            .position(blockXRel, blockYRel+blockMarginRel+blockTextSizeRel*options?.numTextLines*1.1+blockMarginBetweenRel); // NOTE: small factor to correct for bigger height

            // main text: on more lines when it has them, wrapped from the top of its room (one
            // line stands where it did as a single line of text, on the first)
            const pivotX = (i==0) ? 1 : (arr.length > 1) ? 0.5*i/(arr.length-1) : 0.5;
            const size = (i === 0) ? blockTextSizePnt : blockSecondaryTextSizePnt; // Secondary texts are smaller
            const lines = options?.numTextLines ?? 1;
            if(lines > 1)
            {
                this.textarea(texts[i] || '', { size, lineHeight: 1.1 })
                    .width(blockWidthRel)
                    .height(blockTextSizeRel*lines*1.1)
                    .pivot(pivotX, 1)
                    .position(blockXRel, blockYRel+blockMarginRel+blockTextSizeRel*lines*1.1)
                // named as the text it was: the texts after it keep their names, and with them
                // the keys their translations are published under (see i18n/docTexts.ts)
                this._activeContainer.name = this._generateContainerName('text');
            }
            else {
                this.text(texts[i] || '', { size })
                    .width(blockWidthRel)
                    .pivot(pivotX, 0)
                    .position(blockXRel, blockYRel+blockMarginRel+((lines-1)*blockTextSizeRel))
            }

            if(options.vars?.[i]){ this._varAdd(options.vars[i]) }
        })

        this._lastBlock = {
            x: blockXRel,
            y: blockYRel,
            width: blockWidthRel,
            height: blockHeightRel,
            pivot: options.pivot,
            bbox: [
                blockXRel -  blockWidthRel,
                blockXRel,
                blockYRel,
                blockYRel + blockHeightRel
            ]
        }

        return this // Return Document to not break chaining. Use doc.lastBlock() to get block info
    }

    //// INSTRUCTABLES ////

    /** Lay an instructable's steps out over this document's pages.
     *
     *      docs.create('manual').instructable('assembly', { columns: 2, rows: 2 });
     *
     *  Pure composition over the containers that already exist — a view, some text — the same
     *  way titleblock() and labelblock() are built. There is no flow layout anywhere in a
     *  Page (every container is absolutely positioned), so the grid and the page breaks are
     *  computed here, in relative page-content coordinates.
     *
     *  Each cell is: a step number, a title, the step's drawing, and a note under it. The
     *  drawing is a hidden-line projection taken by the Instruct — a document view draws only
     *  2D line-work, so handing it the 3D scene directly would draw nothing at all.
     *
     *  Text does not reflow the cell it is in. There are no font metrics in a worker, so
     *  TextArea wraps on an estimated character width and a long note is clipped by the
     *  cell's own clip path rather than pushing the drawing off the page. Give the step
     *  shorter prose, or more `noteLines`.
     *
     *  @param name     The instructable to lay out (default 'instructable'), made with docs.instruct().
     *  @param options  The grid and the look:
     *   - columns, rows: step cells per page (default 2 x 2)
     *   - gutter: gap between cells, a fraction of the page (default 0.03)
     *   - numbering, numberSize, titleSize, noteSize, noteLines: the texts of a step
     *   - border: a border around each cell (default false)
     *   - contextColor, subjectColor: the parts a step is not, and is, about
     *   - pageName: base name of the pages it makes (default the instructable's name)
     */
    instructable(name?:string, options?:InstructableOptions):this
    {
        const OPTIONS_DEFAULT = {
            columns: 2,
            rows: 2,
            gutter: 0.03,
            numbering: true,
            numberSize: '7mm',
            titleSize: '4.5mm',
            noteSize: '3mm',
            noteLines: 2,
            border: false,
            contextColor: '#b0b0b0' as string|null,
            subjectColor: null as string|null,
            strategy: 'clip' as const,
        } as Required<Omit<InstructableOptions,'pageName'>>

        const o = { ...OPTIONS_DEFAULT, ...(options ?? {}) };

        const instruct = (name)
                            ? this._docs.getInstruct(name)
                            : (this._docs._instructs[0] ?? null);

        if(!instruct)
        {
            throw new Error(`Document::instructable(): No instructable ${name ? `named "${name}" ` : ''}found. `
                + `Make one first with docs.instruct(${name ? `'${name}'` : ''}), then add steps to it. `
                + `Available: ${this._docs.instructs().join(', ') || '(none)'}`);
        }

        const data = instruct.toData();
        if(data.steps.length === 0)
        {
            console.warn(`Document::instructable(): instructable "${instruct._name}" has no steps yet, `
                + `so nothing was placed. Add them with docs.instruct('${instruct._name}').step('...')`);
            return this;
        }

        this._getOrMakeActivePage();

        const pageBase = options?.pageName ?? instruct._name;
        const perPage = Math.max(1, o.columns * o.rows);

        // Cell geometry, in relative page-content coordinates ([0-1], y up from the bottom)
        const cellW = (1 - o.gutter * (o.columns - 1)) / o.columns;
        const cellH = (1 - o.gutter * (o.rows - 1)) / o.rows;

        const toRelH = (v:string|number) => this._activePage._resolveValueWithUnitsStringToRel(v, 'height');
        const numberH = o.numbering ? toRelH(o.numberSize) : 0;
        const titleH = toRelH(o.titleSize);
        const noteH = toRelH(o.noteSize) * o.noteLines;

        data.steps.forEach((step, i) =>
        {
            /*  A new page whenever the grid is full. The first page is whatever was already
                active, so a script can put a title block on it first. */
            if(i > 0 && i % perPage === 0)
            {
                this.page(`${pageBase}-${Math.floor(i / perPage) + 1}`);
            }

            const slot = i % perPage;
            const col = slot % o.columns;
            const row = Math.floor(slot / o.columns);

            const left = col * (cellW + o.gutter);
            const top = 1 - row * (cellH + o.gutter);   // y up, so the first row is at the top

            this._placeStep(instruct, step, i, { left, top, cellW, cellH, numberH, titleH, noteH }, o);
        });

        return this;
    }

    /** One step's cell: number, title, drawing, note. Stacked from the top of the cell down. */
    _placeStep(
        instruct:any,
        step:any,
        index:number,
        box:{ left:number, top:number, cellW:number, cellH:number, numberH:number, titleH:number, noteH:number },
        o:Required<Omit<InstructableOptions,'pageName'>>):void
    {
        const { left, top, cellW, cellH, numberH, titleH, noteH } = box;
        let y = top;

        if(o.border)
        {
            this.rect({ width: cellW, height: cellH, units: '%' } as any, { lineWidth: 0.3, strokeColor: '#dddddd' })
                .pivot('topleft')
                .position(left, top);
        }

        if(o.numbering)
        {
            this.text(String(step.number), { size: this.parseInputNumberUnitsConvertTo(o.numberSize, 'pnt'), bold: true })
                .pivot('topleft')
                .position(left, y);
        }

        // the title sits beside the number, indented past it
        const numberIndent = o.numbering ? numberH * 0.9 : 0;
        this.text(step.title, { size: this.parseInputNumberUnitsConvertTo(o.titleSize, 'pnt') })
            .width(cellW - numberIndent)
            .pivot('topleft')
            .position(left + numberIndent, y - (o.numbering ? (numberH - titleH) / 2 : 0));

        y -= Math.max(numberH, titleH) * 1.4;

        const drawingH = cellH - (top - y) - noteH;

        /*  The drawing. projectStep() is what makes this possible at all: a view draws only 2D
            line-work, so the step's 3D parts have to be hidden-line projected first, and that
            projection is cached because it is the expensive part of a page render. */
        const projection = instruct.projectStep(index, { strategy: o.strategy });

        if(projection && drawingH > 0)
        {
            const css:Record<string,string> = {};
            if(o.contextColor && !projection.degraded)
            {
                css[`.${projection.contextGroup}`] = `stroke:${o.contextColor}`;
            }
            if(o.subjectColor && !projection.degraded)
            {
                css[`.${projection.subjectGroup}`] = `stroke:${o.subjectColor}`;
            }

            this.view(`step${step.number}`, projection.drawing, { caption: false })
                .contentAlign(['center','center'])
                .width(cellW)
                .height(drawingH)
                .pivot('topleft')
                .position(left, y);

            if(Object.keys(css).length){ (this._activeContainer as any).css(css) }
        }
        else if(!projection)
        {
            console.warn(`Document::instructable(): step ${step.number} ("${step.title}") has no `
                + `geometry to draw — it named no parts, or the ones it named are not solids.`);
        }

        y -= drawingH;

        const noteText = [
            step.note,
            step.tools?.length ? `Tools: ${step.tools.join(', ')}` : null,
            step.hardware?.length
                ? step.hardware.map((h:any) => `${h.quantity}x ${h.name}`).join(', ')
                : null,
        ].filter(Boolean).join('  ·  ');

        if(noteText && noteH > 0)
        {
            this.textarea(noteText, { size: this.parseInputNumberUnitsConvertTo(o.noteSize, 'pnt') })
                .width(cellW)
                .height(noteH)
                .pivot('topleft')
                .position(left, y);
        }
    }

    /** Where the last block made by titleblock() or labelblock() is, and how big.
     *  @returns { x, y, width, height, pivot }, relative to the page, to place things next to it.
     */
    lastBlock():ContainerBlock
    {
        return this._lastBlock
    }

    //// DEFINE ACTIVE CONTAINER ////

    /** The width of the active container (a view, image, text, table), or of the page when
     *  there is none yet.
     *  @param n  A fraction of the page's content area [0-1], a percentage '50%', a size with
     *            units like '120mm', or 'auto'.
     *
     *  @example
     *  box(1000, 500, 700)
     *  iso = all().iso().tmp()
     *  docs.create('plan')
     *      .page('iso')
     *      .view('iso', iso).width(0.5).height('60%')
     */
    width(n:WidthHeightInput):this
    {
        if(this._activeContainer)
        {
             this._activeContainer.width(n)
        }
        else {
            this._checkPageIsActive();
            this._activePage.width(n);
        }

        return this;
    }

    /** The height of the active container, or of the page when there is none yet.
     *  @param n  A fraction of the page's content area [0-1], a percentage '50%', a size with
     *            units like '80mm', or 'auto'.
     */
    height(n:WidthHeightInput):this
    {
        if(this._activeContainer)
        {
             this._activeContainer.height(n)
        }
        else {
            this._checkPageIsActive();
            this._activePage.height(n);
        }
        return this;
    }

    /** Set Position of active Container
     *   @param x
     *     - if 0 <= x <= 1 relative to page content area 0.5 center)
     *     - if > 1 in default Document units (mostly mm)
     *     - Alignment, as in pivot(): 'topright', 'bottom' (centered), or ('right', 'top')
     *     - absolute with units ('10mm')
     *     - or array [x,y]
     *   @param y see x, but without array
     *
     *  @example
     *  box(100)
     *  docs.create('plan')
     *      .page('cover')
     *      .text('Top right').position('topright').pivot('topright')
     */
    position(x:number|string|ContainerPositionLike, y?:number|string):this
    {
        if(!this._activeContainer)
        {
            throw new Error(`Document::position(): Can not set position of active container. No active container`);
        }
        if(!this._activePage)
        {
            throw new Error(`Document::position(): Can not set position of active container. No active page. Create at least one page!`);
        }

        // position('topright'): alignment words, read as pivot() reads them
        if(typeof x === 'string' && y === undefined && !isContainerPositionCoordAbs(x))
        {
            this._activeContainer.position(this._alignmentWords(x));
        }
        // two parameters, combine into ContainerPositionRel array
        else if(typeof y === 'number' || typeof y === 'string')
        {
            this._activeContainer.position([x,y] as ContainerPositionLike);
        }
        else if(isContainerPositionLike(x))
        {
            this._activeContainer.position(x as ContainerPositionLike)
        }
        else {
            throw new Error(`Document::position(): Invalid input: "[${x},${y}]". Use alignment: 'topright', relative coords [0.5,1], or ['10mm',0]`)
        }

        return this;
    }

    //// LAYOUT FROM THE TOP ////
    // A page read from the top: a container goes at a distance from the top, or below what is
    // above it, or beside the one before it. Lengths like '11mm' are measured inside the margins.
    //
    //     .page('advice')
    //     .text('Energy advice', { size: 18, bold: true }).top()
    //     .textarea(intro).width(0.58).height('38mm').below('2mm')
    //     .view('house', house).width(0.38).height('70mm').top().right()
    //     .table('summary').width(0.58).below()
    //     .chart('heating', { type: 'bar' }).width(0.48).below()
    //     .chart('hours', { type: 'bar' }).width(0.48).beside('4%')

    _active(method:string):any
    {
        if(!this._activeContainer || !this._activePage)
        {
            throw new Error(`Document::${method}(): No container to place: add one first, like .text('Title').${method}()`);
        }
        return this._activeContainer;
    }

    /** Put the top of the active container `y` below the top of the page (inside its margins):
     *  '11mm', or a fraction of the page's content height. Default 0: at the top. */
    top(y?:number|string):this { this._active('top').top(y); return this; }

    /** Put the left side of the active container `x` from the left margin. Default 0. */
    left(x?:number|string):this { this._active('left').left(x); return this; }

    /** Put the right side of the active container `x` from the right margin. Default 0. */
    right(x?:number|string):this { this._active('right').right(x); return this; }

    /** Put the active container below what is above it on the page, `gap` lower ('8mm', or a
     *  percentage of the page's content height; default 5mm).
     *  Placed when the document is made, so a table is measured with its rows. */
    below(gap?:number|string):this { this._active('below').below(gap); return this; }

    /** Put the active container to the right of the one before it, at the same height, `gap`
     *  apart ('5mm', or a percentage of the content width like '4%'; default 5mm). */
    beside(gap?:number|string):this { this._active('beside').beside(gap); return this; }

     /** Set the point of the active container that sits on its position(), relative to the
     *  container itself: (0,0) is its left bottom, (0.5,0.5) its center, (1,1) its right top.
     *  Or an alignment like 'center', 'topleft' or ('left','top'). A missing y is 0 (bottom).
     *  To align the content (text, image) within the container, use contentAlign().
     *
     *      NOTE: We won't allow offsets with units ('10mm')
     */
    pivot(x:number|ContainerPositionLike|string|Array<number|number>, y?:number):this
    {
        if(!this._activeContainer || !this._activePage)
        {
            throw new Error(`Document::pivot(): Can not set pivot of active container. No active container and/or Page created!`);
        }

        const args = Array.from(arguments); // IMPORTANT: needs to be an array

        // if something like pivot('topleft') - backward compatable
        if (typeof x === 'string')
        {
            [args[0], args[1]] = this._alignmentWords(x);
        }
        // pivot([1,0]) - backward compatable
        else if(Array.isArray(x))
        {
            args[0] = x[0];
            args[1] = x[1];
        }
        // Some forgiveness with order of alignment strings (top,left versus left,top)
        else if(isContainerVAlignment(args[0]) && isContainerHAlignment(args[1]))
        {
            args.reverse();
        }

        if (isContainerPositionLike(args))
        {
            this._activeContainer.pivot(args as ContainerPositionLike)
        }
        else if (typeof x === 'number')
        {
            this._activeContainer.pivot([x,y||0]);
        }
        else {
            throw new Error(`Document::pivot(): Invalid pivot. Try Alignment like ('topleft') or ('left', 'top') or coords relative ([0-1],[0-1]) relative to page content area origin`);
        }
        return this;
    }

    /** Alignment words as [horizontal, vertical], for position() and pivot(): 'topright' is
     *  ['right', 'top'], 'top' is ['center', 'top']. What is not said is centered. */
    _alignmentWords(words:string):ContainerAlignment
    {
        const w = words.toLowerCase();
        return [
            (w.match(/left|right/)?.[0] ?? 'center') as ContainerHAlignment,
            (w.match(/top|bottom/)?.[0] ?? 'center') as ContainerVAlignment,
        ];
    }

    /** Draw a border around the active container.
     *  @param style  { lineWidth, strokeColor, dash } (default a thin grey line).
     */
    border(style?:DocPathStyle):this
    {
        if(!this._activeContainer){ throw new Error(`Document::border(): Cannot set border on active container! Make a container first!`)};
        (this._activeContainer as View).border(style);

        return this;
    }

    /** Let the active container lie over (or under) other containers, or past the page's content
     *  area, on purpose: like a logo on a drawing. Without it, the page warns when containers
     *  overlap.
     *  @param allow  false to warn again
     *
     *  @example
     *  doc.page('main').view('front').shapes('all')
     *     .image('logo.png').position(0.95, 0.95).width(0.1).allowOverlap()
     */
    allowOverlap(allow:boolean = true):this
    {
        if(!this._activeContainer){ throw new Error(`Document::allowOverlap(): No container to allow it for. Make a container first!`)};
        this._activeContainer.allowOverlap(allow);
        return this;
    }

    /** Align the content (text, image, drawing) within the active container: 'center',
     *  'right', 'bottom', or both like ['center','center']. Default is ['left','top'].
     *  To place the container itself on the page, use position() and pivot().
     *  @param align  'left', 'center' or 'right'; 'top', 'center' or 'bottom'; or both as a pair.
     */
    contentAlign(align:ContainerHAlignment|ContainerVAlignment|ContainerAlignment):this
    {
        if(!this._activeContainer){ throw new Error(`Document::contentAlign(): Cannot set contentAlign. No active container. Please make one first!`)};
        let newContentAlign:ContainerAlignment = [...this.CONTENT_ALIGN_DEFAULT] as ContainerAlignment;
        if(isContainerHAlignment(align))
        {
            newContentAlign[0] = align as ContainerHAlignment;
        }
        else if(isContainerVAlignment(align))
        {
            newContentAlign[1] = align as ContainerVAlignment;
        }
        else if(isContainerAlignment(align))
        {
            newContentAlign = align as ContainerAlignment;
        }

        this._activeContainer._contentAlign = newContentAlign;

        return this;
    }

    /** Caption the active container. On a view, no argument means "say what you are": its
     *  name, and the scale it is drawn at, inside the view's frame. Other containers need a
     *  text, which goes under their frame. false removes it.
     *  @param s  A text; on a view also true, or { text, scale, format, align }.
     */
    caption(s?:string|boolean|Record<string,any>):this
    {
        if(!this._activeContainer){ throw new Error(`Document::caption(): Cannot set caption. No active container. Please make one first!`)};
        if(this.TYPES_WITHOUT_CAPTION.includes(this._activeContainer._type)){ console.warn(`Document::caption(): Container type ${this._activeContainer._type} does not support caption!`); return this; }
        this._activeContainer.caption(s);
        return this;
    }

    /** A title above the active container, like 'Front elevation'.
     *  @param s  The title.
     */
    title(s?:string):this
    {
        if(!this._activeContainer){ throw new Error(`Document::title(): Cannot set title. No active container. Please make one first!`)};
        if(this.TYPES_WITHOUT_CAPTION.includes(this._activeContainer._type)){ console.warn(`Document::title(): Container type ${this._activeContainer._type} does not support title!`); return this; }
        this._activeContainer.title(s);
        return this;
    }

    //// FORWARD TO SPECIFIC CONTAINER TYPES ////

    /** The shapes the active view draws: a shape or collection, usually a projection like
     *  all().iso(), or the name of one that a pipeline() makes.
     *  @param shapes  What to draw, or its name.
     *  @param all     Also draw hidden shapes (brep only).
     */
    shapes(shapes:ShapeCollection|string, all:boolean=false):this
    {
        if(!this._activeContainer){ throw new Error(`Document::shapes(): Cannot add Shapes because no View Container is active! Make a View first with view("myView")!`)};
        if(this._activeContainer._type !== 'view'){ { throw new Error(`Document::shapes(): Cannot add Shapes because no active container is a not a View. Check the order of your statements!`)};}
        (this._activeContainer as View).shapes(shapes, all);

        return this;
    }

    /** How classes are drawn in the active view, on top of the styler's rules:
     *  `.view('plan').style({ cut: { weight: 0.7 } })`. Weights and dashes in mm on paper.
     *  @param rules  Classes (like 'cut', or 'cut.wood' for both) to how they are drawn.
     */
    style(rules:Record<string,StylerRule>):this
    {
        if(!this._activeContainer || this._activeContainer._type !== 'view'){ throw new Error(`Document::style(): No active view to style. Make a view first with view("myView")!`)};
        (this._activeContainer as View).style(rules);
        return this;
    }

    /** Zoom the active view on top of its scale: 2 shows the drawing twice as big, 1/2 half.
     *  @param level  The zoom factor.
     */
    zoom(level:number):this
    {
        if(!this._activeContainer){ throw new Error(`Document::zoom(): Cannot add Shapes because no View Container is active! Make a View first with view("myView")!`)};
        if(this._activeContainer._type !== 'view'){ { throw new Error(`Document::zoom(): Cannot add Shapes because no active container is a not a View. Check the order of your statements!`)};}
        (this._activeContainer as View).zoom(level);

        return this;
    }

    /** The drawing scale of the active view.
     *  @param factor  'fit' to fill the view (the view's default); 'auto' (without a factor too)
     *                 for the largest standard scale that fits; a ratio like 1/100 or 2;
     *                 a list to choose from, like [1/50, 1/100]; or written like '1:100'.
     *
     *  @example
     *  box(2000, 600, 900)
     *  front = all().elevation('front').tmp()
     *  docs.create('plan')
     *      .page('front')
     *      .view('front', front).scale(1/20).caption()
     */
    scale(factor?:ScaleInput):this
    {
        if(!factor) factor = 'auto' as ScaleInput;

        if(!this._activeContainer){ throw new Error(`Document::scale(): Cannot add Shapes because no View Container is active! Make a View first with view("myView")!`)};
        if(this._activeContainer._type !== 'view'){ { throw new Error(`Document::scale(): Cannot add Shapes because no active container is a not a View. Check the order of your statements!`)};}
        (this._activeContainer as View).scale(factor);

        return this;
    }

    /** Draw the active view at the largest of the usual construction scales that fits it:
     *  1:5, 1:10, 1:20, 1:25, 1:30, 1:40, 1:50, 1:60, 1:75, 1:100, 1:150, 1:200 or 1:500. Short for
     *  scale([1/5, 1/10, ...]); the caption says which one it came out at.
     *
     *  @example
     *  box(4000, 200, 2600)
     *  front = all().elevation('front').tmp()
     *  docs.create('plan')
     *      .page('front')
     *      .view('front', front).autoScale().caption()
     */
    autoScale():this
    {
        if(!this._activeContainer || this._activeContainer._type !== 'view'){ throw new Error(`Document::autoScale(): No active view to scale. Make a view first with view("myView")!`)};
        (this._activeContainer as View).autoScale();

        return this;
    }

    //// DOCUMENT AGGREGATION OPERATIONS ////

    /** Add the pages of other documents to this one, like the documents of a component.
     *  @param d           A document, or a list or record of them.
     *  @param namePrefix  Put in front of the names of the pages taken over (default none).
    */
    merge(d:Document|Array<Document>|Record<string, Document>, namePrefix:string=''):this
    {
        const docsArray = (Array.isArray(d)) ? d
                            : d instanceof Document
                                ? [d]
                                : Object.values(d);

        if(docsArray.length === 0){ throw new Error(`Document::merge: Please supply at least one Document to merge!`); }

        docsArray.forEach((doc, i) =>
        {
            if(!(doc instanceof Document))
            {
                console.error(`Document::merge: Encountered a object of type ${typeof doc} which is not a Document at index ${i}. Skipping it!`);
                return;
            }
            const mergedDocName= `${doc?._component || ''}:${doc._name}`; // use component name if available
            // Add copies of the pages of incoming document to this one: the incoming document can be
            // the memoised one of a component, that is merged again on the next run
            doc._pages.forEach((page) =>
            {
                // Page name in format {{prefix}}[{{component}}]-{{pagename}} like: leftWall[WallComponent]-workdrawings
                // The same component used more than once gives the same name: number those
                const origin = `${namePrefix}${(doc?._component) ? '[' + doc?._component + ']' : ''}`;
                const mergedPageName = this._uniquePageName(origin ? `${origin}-${page.name}` : page.name);
                this._pages.push(page._copyTo(this, mergedPageName));
            });

            // Take over the variables so they can be set on this document after merging
            Object.entries(doc._variables).forEach(([name, container]) =>
            {
                // variables made for more containers (like the titleblock's) take them all
                if(Array.isArray(this._variables[name]) && Array.isArray(container))
                {
                    this._variables[name] = [...this._variables[name], ...container];
                    return;
                }
                if(name in this._variables)
                {
                    console.user(`Document::merge: Variable "${name}" from Document "${mergedDocName}" already exists in Document "${this._name}". Set it on the merged Document before merging!`);
                    return;
                }
                this._variables[name] = container;
            });

        })

        return this;
    }

    //// UTILS ////

    /** The name itself if no page has it yet, otherwise numbered: main, main2, main3 */
    _uniquePageName(name:string):string
    {
        if(!this.pageExists(name)){ return name; }
        // One more number than there are pages always has a free one
        return [...Array(this._pages.length + 1).keys()]
            .map(n => `${name}${n + 2}`)
            .find(candidate => !this.pageExists(candidate)) as string;
    }

    /* count containers of a type on active page
                and check how many are called table{x}, image{x} etc
                and iterate count */
    _generateContainerName(containerOrName:string|Container):string
    {
        const START_ITER_COUNT = 0;

        const reqName = (isAnyPageContainer(containerOrName)) ? (containerOrName.name || containerOrName._type) : (typeof containerOrName === 'string') ? containerOrName as string : null;

        if (!reqName){ throw new Error(`Document::_generateContainerName. Please supply a string or Container instance to get a name! Got: ${containerOrName}`); }

        const containersWithSameName = this._activePage._containers.filter( c => c.name === reqName || c.name.match(new RegExp(`${reqName}[\\d]+$`))); // match exactly the same or name{NUM}

        if(containersWithSameName.length === 0)
        {
            return reqName;
        }
        else {
            // look for highest iterator
            let max = START_ITER_COUNT;
            containersWithSameName.forEach( c =>
            {
                const nums = c.name.match(/[\d]+$/)
                if (nums)
                {
                    const count = parseInt(nums[0]);
                    if(count > max)
                    {
                        max = count;
                    }
                }
            });
            const reqNameClean = reqName.replace(/[\d]+$/, '')
            return `${reqNameClean}${(max+1).toString()}`;
        }
    }


    /** There is an active page: a page 'default' when none was made yet (see _getOrMakeActivePage) */
    _checkPageIsActive()
    {
        this._getOrMakeActivePage();
        return true;
    }

     /** Transform WidthHeightInput to relative width/height */
     // NOTE: we need to return ContainerSizeRelativeTo too so to register it in the container
     _resolveWidthHeightInput(n:WidthHeightInput, page:Page, side:ContainerSide):[number,ContainerSizeRelativeTo]
     {
         if(typeof n === 'number')
         {
             return [n as number, 'page-content-area' as ContainerSizeRelativeTo];
         }
         else if(isPercentageString(n))
         {
             return [this._resolvePercentageString(n), 'page-content-area' as ContainerSizeRelativeTo];
         }
         else if(isValueWithUnitsString(n))
         {
             // a length (38mm) is a fraction of the page's side, so it is kept relative to the page:
             // relative to the content area it came out short by the margins (38mm as 35.4mm on A4)
             return [this._resolveValueWithUnitsStringToRel(n, page, side), 'page' as ContainerSizeRelativeTo];
         }

         return null;
     }

     /** Percentage of page space, page minus page-padding (not entire padding) */
     _resolvePercentageString(s:PercentageString):number
     {
        // TODO: take padding into account !
        if(typeof s !== 'string'){ return null };
        const m = s.match(/(\-*[\d\.]+)%$/);
        if (m)
        {
            return parseFloat(m[1])/100;
        }
        return null;
     }

     /** Return width or height in relative coords of current Page and Document units */
     _resolveValueWithUnitsStringToRel(s:ValueWithUnitsString, page:Page, side:PageSide):number
     {
        // if given number, fallback to page units (default: mm)
        if(typeof s === 'number')
        {
            if(isContainerPositionCoordRel(s))
            {
                s = (s * 100) + '%' // relative [0-1], convert to 100%
            }
            else {
                s = s + this._units;
            }
        }
        else if(typeof s !== 'string')
        {
            console.error(`Document::_resolveValueWithUnitsStringToRel(): Invalid input given: ${s}`);
            return null;
        }

        // if already relative (40%)
        const percMatch = s.match(/(\-*[\d\.]+)(%)$/);

        if(percMatch)
        {
            const relNum = parseFloat(percMatch[1])/100; // back from 10% to 0.1
            return relNum
        }

        // if any absolute coordinate and unit
        const m = s.match(/(\-*[\d\.]+)(mm|cm|inch|\"|pnt)$/);
        if (m)
        {
            let num = parseFloat(m[1]); // value in units
            let units = m[2];
            // convert if units is '"" (short hand for inch)
            if (units === '"') units = 'inch';

            // given unit is not the Document unit
            if(units !== this._units)
            {
                num = convertValueFromToUnit(num, units as DocUnits, this._units);
            }

            // We have the num in doc units. Now make relative
            let sideLength = page[`_${side}`];
            let relativeValue = num / sideLength;

            // give a warning if it's out of the page
            if(relativeValue > 1 || relativeValue < 0)
            {
                console.warn(`Document::_resolveValueWithUnitsStringToRel: You supplied a value ('${s}') that is outside the page size! Check if this is correct!`)
            }

            return relativeValue;

         }
         return null;
     }

     /** Split given string like 10mm to number and unit and do some checking
      *     NOTE: We handle relative numbers ([0-1]) here too, in that case
     */
     _splitInputNumberUnits(s:string|number):[number,DocUnitsWithPerc]|null
     {
        if(typeof s === 'number')
        {
            if(isContainerPositionCoordRel(s))
            {
                return [s*100, '%']; // convert 0.1 => 10%
            }
            else
            {
                // absolute numbers but without unit, we use the default doc unit (mm mostly)
                return [s, this._units];
            }
        }
        if(typeof s !== 'string') return null;

        let result:[number,DocUnitsWithPerc];

        ['mm', 'cm', 'inch', 'pnt','%'].every( unit => {
            if(s.includes(unit))
            {
                result = [parseFloat(s.replace('unit', '')), unit as DocUnitsWithPerc]
                return false;
            }
            return true;
        })

        if (result){ return result; }

        // other attempt
        if (!result && isNumeric(s))
        {
            return [parseFloat(s), this._units]; // return default doc units
        }

        console.warn(`Document::_splitInputNumberUnits(${s}): Could not split input to number and units!`)
        return null;
     }


     parseInputNumberUnitsConvertTo(n:string|number, unit:DocUnitsWithPerc):number|null
     {
        const num = this._splitInputNumberUnits(n)[0];
        const inUnit = this._splitInputNumberUnits(n)[1];

        return convertValueFromToUnit(num, inUnit, unit)

     }

    //// EXPORT SVG ////

    async toSVG(cache?: Record<string, any>): Promise<string>
    {
        const PAGE_GAP_MM = 10;
        const fmt = (n: number) => +n.toFixed(4);

        // Page dimensions in mm
        const pageSizesMm = this._pages.map(p => ({
            wMm: convertValueFromToUnit(p._width,  p._units, 'mm'),
            hMm: convertValueFromToUnit(p._height, p._units, 'mm'),
        }));

        // Vertical stacking: compute y-offsets for each page
        const yOffsets: number[] = [];
        let yOffset = 0;
        for (const { hMm } of pageSizesMm)
        {
            yOffsets.push(yOffset);
            yOffset += hMm + PAGE_GAP_MM;
        }
        const totalHeight = yOffset - PAGE_GAP_MM;
        const totalWidth  = Math.max(...pageSizesMm.map(p => p.wMm));

        // Shared clip-path ID counter across all pages in this document
        let clipCounter = 0;
        const nextClipId = () => `clip${++clipCounter}`;

        const hasMultiplePages = this._pages.length > 1;

        // Render each page
        const pageLayers: string[] = [];
        for (let i = 0; i < this._pages.length; i++)
        {
            const { layer } = await this._pages[i].toSVG(yOffsets[i], nextClipId, cache, hasMultiplePages);
            pageLayers.push(layer);
        }

        // InkScape named view with one <inkscape:page> per page
        const inkscapePages = this._pages.map((p, i) =>
            `    <inkscape:page id="page${i+1}" x="0" y="${fmt(yOffsets[i])}" width="${fmt(pageSizesMm[i].wMm)}" height="${fmt(pageSizesMm[i].hMm)}" inkscape:label="${escapeXml(p.name)}"/>`
        ).join('\n');

        const namedView = `  <sodipodi:namedview id="namedview">\n${inkscapePages}\n  </sodipodi:namedview>`;

        const globalDefs = hasMultiplePages
            ? [
                `  <defs>`,
                `    <filter id="page-shadow" x="-5%" y="-5%" width="110%" height="110%">`,
                `      <feDropShadow dx="0" dy="0.5" stdDeviation="1.5" flood-color="rgba(0,0,0,0.28)"/>`,
                `    </filter>`,
                `  </defs>`,
              ].join('\n')
            : '';

        return [
            `<?xml version="1.0" encoding="UTF-8"?>`,
            `<svg`,
            `  xmlns="http://www.w3.org/2000/svg"`,
            `  xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"`,
            `  xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.0.dtd"`,
            `  id="${escapeXml(this._name)}"`,
            `  width="${fmt(totalWidth)}mm"`,
            `  height="${fmt(totalHeight)}mm"`,
            `  viewBox="0 0 ${fmt(totalWidth)} ${fmt(totalHeight)}"`,
            hasMultiplePages ? `  data-multipage="true"` : '',
            `  version="1.1">`,
            namedView,
            globalDefs,
            ...pageLayers,
            `</svg>`,
        ].filter(l => l !== '').join('\n');
    }

    /** Export each page of this Document as its own standalone SVG string.
     *  This is the intermediate step for PDF export: one PDF page per DocSVGPage.
     *  Unlike toSVG() (which stacks all pages into one combined SVG for on-screen
     *  display), each entry here is a self-contained <svg> sized to that page. */
    async toSVGPages(cache?: Record<string, any>): Promise<Array<DocSVGPage>>
    {
        const fmt = (n: number) => +n.toFixed(4);

        // Clip-path IDs only need to be unique within each standalone page SVG,
        // but we keep a single counter to avoid any cross-page collisions.
        let clipCounter = 0;
        const nextClipId = () => `clip${++clipCounter}`;

        const pages: Array<DocSVGPage> = [];

        for (const page of this._pages)
        {
            const widthMm  = convertValueFromToUnit(page._width,  page._units, 'mm');
            const heightMm = convertValueFromToUnit(page._height, page._units, 'mm');

            // Render the page layer standalone: no vertical offset, no page shadow.
            // The returned layer already embeds its own <defs> (clip-paths).
            const { layer } = await page.toSVG(0, nextClipId, cache, false);

            const svg = [
                `<?xml version="1.0" encoding="UTF-8"?>`,
                `<svg`,
                `  xmlns="http://www.w3.org/2000/svg"`,
                `  xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"`,
                `  width="${fmt(widthMm)}mm"`,
                `  height="${fmt(heightMm)}mm"`,
                `  viewBox="0 0 ${fmt(widthMm)} ${fmt(heightMm)}"`,
                `  version="1.1">`,
                layer,
                `</svg>`,
            ].join('\n');

            pages.push({
                name: page.name,
                widthMm,
                heightMm,
                orientation: page._orientation,
                svg,
            });
        }

        return pages;
    }

    //// EXPORT DATA ////

    /** Its texts in the user's language (the run's translator, see i18n/output.ts): every
     *  container's text, title and caption by its key (docTextKey), a table's text cells by what
     *  they say. In place, once: a document is made again by every run, and the run's locale is
     *  one. Without a locale it changes nothing, so what a run without one makes is the source
     *  that is published (published.texts, see i18n/docTexts.ts). */
    _localize(translator:OutputTranslator|undefined):this
    {
        if(this._localized || !translator?.language()){ return this; }
        this._localized = true;
        this._pages.forEach(page => page._containers.forEach((c:any) =>
        {
            if(c._untranslated){ return; } // a value, like the title block's parameters
            if(c._word){ c._text = translator.word(c._text); return; } // the documents' own word, from the make database
            const key = (field:DocTextField) => docTextKey(this._name, page.name, c.name, field);
            const own = c._textByLocale?.[translator.language() as string];
            if(typeof own === 'string'){ c._text = own; } // the author's own words for this language
            else if(typeof c._text === 'string'){ c._text = translator.doc(key('text'), c._text); }
            if(typeof c._title === 'string'){ c._title = translator.doc(key('title'), c._title); }
            if(typeof c._caption === 'string'){ c._caption = translator.doc(key('caption'), c._caption); }
            // its rows, title and caption come when it is drawn (Table._resolve, Chart._resolve), and a
            // view's caption gets its scale then (View._translatedCaption)
            if(c._type === 'table' || c._type === 'chart' || c._type === 'view'){ c._translator = translator; }
        }));
        return this;
    }

    async toData(cache:Record<string, any>|undefined):Promise<DocData>
    {
        const docPagesData = [];

        if(this._pages.length === 0)
        {
            console.warn(`Document::toData(): No pages in document "${this._name}". Please create at least one page!`);
        }
        else {
            for(let i = 0; i < this._pages.length; i++)
            {
                const pageData = await this._pages[i].toData();
                docPagesData.push(pageData);
            }
        }

        return {
            name: this._name,
            units: this._units,
            pages: docPagesData,
            // set model units to calculate scale later
            modelUnits: this._docs._archiyou?.modeler?.units()
        }
    }

    toString():string
    {
        return `<Document "${this._name}" with ${this._pages.length} page(s)>`;
    }

    //// COMPONENTS ////

    /** Remove all references that tie this Document instance to the execution scope */
    resolveScopeReferences():this
    {
        this._docs.executePipelines([this._name]); // make sure pipelines are executed before moving around
        this._pages.forEach( p =>
        {
            p?.resolveScopeReferences();
        });
        return this;
    }
}

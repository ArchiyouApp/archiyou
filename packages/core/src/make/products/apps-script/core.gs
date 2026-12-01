/**
 *  core.gs — the URBUILD library, the part of the core sheet MAKE_DATABASE: its buttons
 *  "Create builder sheet" and "Publish to the offer", and what a builder sheet reads from it.
 *
 *  The core is English since 2026-12 (components, builder_prices, building part, preparation cost, …);
 *  this reads it in English and, for a copy of before, in Dutch. The builder sheets and the offer
 *  stay Dutch: what goes to them keeps their names (eenheid 'st', the tab BOUWERSPRIJZEN).
 *
 *  The core is the source of the products, the operations and the components. A builder works in
 *  their own sheet, a copy of URBUILD_BOUWER_BASE (settings.builder_template) that URBUILD owns and
 *  shares with them. That copy holds the core's data as it was, not linked: the builder changes what
 *  they want, and fetches the core's again with the buttons of its tab update (builder.gs).
 *
 *  Prices go one way: a builder publishes to the core (tabs builder_prices and builders), and URBUILD
 *  publishes those to the offer (URBUILD_CLIENT_OFFER_TEMPLATE, settings.offer_sheet), with the core's
 *  CO2 and Rc per component. URBUILD itself is a builder with a sheet of its own.
 *
 *  What a builder sheet gets from the core: a row per component of the core (seedComponent()) with
 *  its size, the core's material per unit, the hours per phase and the core's price per unit as a
 *  reference. The builder does the hours; the material is the core's, unless they give their own.
 */

/** The input columns of the builder's componenten tab, A..I in this order. */
const BUILDER_INPUTS = ['component', 'gebouwdeel', 'groep', 'naam (in de offerte)', 'variant van', 'breedte (mm)', 'hoogte (mm)',
  'diepte (mm)', 'eenheid'];

/** The columns of the core's components header that the seed reads, found by the start of their name:
 *  the English heading, else the Dutch one of before 2026-12. */
function coreColumns(header)
{
  const at = (start) => header.findIndex((h) => String(h).trim().toLowerCase().startsWith(start));
  const find = (...starts) => starts.map(at).find((i) => i >= 0) ?? -1;
  const cols = {
    component: find('component'), gebouwdeel: find('building part', 'gebouwdeel'), groep: find('component group', 'componentgroep'),
    naam: find('name', 'naam'), breedte: find('representative width', 'representatieve breedte'),
    hoogte: find('representative height', 'representatieve hoogte'), diepte: find('representative depth', 'representatieve diepte'),
    maat: find('representative size', 'representatieve maat'), eenheid: find('size unit', 'eenheid maat'), fase: find('phase', 'fase'),
    product: find('product'), omschrijving: find('description', 'omschrijving'), prijseenheid: find('price unit', 'prijseenheid'),
    eenheidsprijs: find('unit price', 'eenheidsprijs'), hoeveelheid: find('quantity in price unit', 'hoeveelheid in prijseenheid'),
    materiaal: find('material cost', 'materiaalkosten'), totaal: find('total cost', 'totale kosten'),
  };
  PHASES.forEach((p) => { cols[p] = header.findIndex((h) => new RegExp(`^(${CORE_PHASES[p]} cost|${p}s?kosten)`).test(String(h).trim().toLowerCase())); });
  const missing = Object.entries(cols).filter(([, i]) => i < 0).map(([k]) => k);
  if (missing.length > 0) throw new Error(`components: columns not found: ${missing.join(', ')}`);
  // optional: the component a block is a variant of (blocks made from a script's presets have it)
  cols.variant = find('variant of', 'variant van');
  return cols;
}

/** The component blocks of the core's components rows (below the header): per block its size, its
 *  product lines (the rows of phase material: an operation names its product too), its labour cost
 *  per phase and its price per unit incl. margins, its CO2 per unit and its Rc. Two layouts: blocks
 *  (the id on a component's first row, a TOTAAL row and the price per unit below it), and a table
 *  (the id on every row, no totals: they are added up here, the price with `margins`, percentages
 *  { material, labor, general }). */
function coreBlocks(header, rows, margins)
{
  const c = coreColumns(header);
  const gwpCols = ['gwp a1-a3', 'gwp a4-c4', 'gwp d'].map((g) => header.findIndex((h) => String(h).trim().toLowerCase().startsWith(g)));
  const rcCol = header.findIndex((h) => /^rc \(|^r \(m2k\/w\)/.test(String(h).trim().toLowerCase()));
  const blocks = rows.reduce((list, r) =>
  {
    const id = text(r[c.component]);
    const last = list[list.length - 1];
    if (id !== '' && (!last || id !== last.id))
    {
      list.push({ id, gebouwdeel: text(r[c.gebouwdeel]), groep: text(r[c.groep]), naam: text(r[c.naam]),
        variant: c.variant < 0 ? '' : text(r[c.variant]),
        breedte: num(r[c.breedte]), hoogte: num(r[c.hoogte]), diepte: num(r[c.diepte]), maat: num(r[c.maat]), eenheid: text(r[c.eenheid]) || 'm2',
        rc: rcCol < 0 || text(r[rcCol]) === '' ? '' : num(r[rcCol]),
        lines: [], costs: null, baseline: null, table: false, sums: { material: 0, gwp: [0, 0, 0] } });
      PHASES.forEach((p) => { list[list.length - 1].sums[p] = 0; });
    }
    else if (id !== '' && last && text(r[c.naam]) === '') { last.table = true; }
    const block = list[list.length - 1];
    if (!block) return list;
    const omschrijving = text(r[c.omschrijving]);
    const fase = text(r[c.fase]).toLowerCase();
    if (/^(TOTAAL|TOTAL)/i.test(omschrijving))
    {
      block.costs = Object.fromEntries(PHASES.map((p) => [p, num(r[c[p]])]));
      block.costs.material = num(r[c.materiaal]);
      return list;
    }
    if (block.costs && block.baseline === null && /^per (m2|st|stuk|pcs|piece)\b.*incl/i.test(omschrijving))
    {
      block.baseline = num(r[c.totaal]);
      return list;
    }
    if (block.costs || fase === '') return list;
    // a row of the component: its costs and CO2 count, a product row is a line
    block.sums.material += num(r[c.materiaal]);
    PHASES.forEach((p) => { block.sums[p] += num(r[c[p]]); });
    gwpCols.forEach((g, i) => { if (g >= 0) block.sums.gwp[i] += num(r[g]); });
    if ((fase === 'material' || fase === 'materiaal') && text(r[c.product]) !== '')
    {
      block.lines.push({ product: text(r[c.product]), omschrijving, unit: text(r[c.prijseenheid]), price: num(r[c.eenheidsprijs]),
        qty: num(r[c.hoeveelheid]), material: num(r[c.materiaal]) });
    }
    return list;
  }, []);
  // a table has no totals: add them up, and the price per unit with the margins
  blocks.filter((b) => !b.costs && b.table).forEach((b) =>
  {
    b.costs = Object.fromEntries(PHASES.map((p) => [p, b.sums[p]]));
    b.costs.material = b.sums.material;
    if (margins && b.maat > 0)
    {
      const labour = PHASES.reduce((sum, p) => sum + b.sums[p], 0);
      b.baseline = (b.sums.material * (1 + num(margins.material) / 100) + labour * (1 + num(margins.labor) / 100))
        * (1 + num(margins.general) / 100) / b.maat;
    }
  });
  blocks.forEach((b) => { b.gwp = b.maat > 0 ? b.sums.gwp.map((v) => v / b.maat) : ['', '', '']; delete b.sums; });
  return blocks;
}

/** The label of each product of the core (tables.products: header, rows), by its id: productLabel(). */
function productLabels(header, rows)
{
  const id = header.findIndex((h) => text(h) === 'product_id');
  return new Map(rows.filter((r) => text(r[id]) !== '')
    .map((r) => [text(r[id]), productLabel(Object.fromEntries(header.map((h, i) => [text(h), r[i]])))]));
}

/** The builder row of one core block: its inputs, the core's material per unit of the component (excl.
 *  margins, incl. waste), the hours per phase for the representative element (the core's labour cost
 *  at `rate`), the core's price per unit incl. margins, and the products as the offer names them
 *  (`labels`: product id → label). Returns also what to check. */
function seedComponent(block, labels, rate)
{
  const notes = [];
  // the builder sheet is Dutch: a piece is 'st' there (the core says 'pcs' since 2026-12)
  const unit = block.eenheid === 'st' || block.eenheid === 'pcs' ? 'st' : 'm2';
  // The size the builder sheet divides by, from the inputs: m2 of breedte x hoogte, or 1 piece.
  const size = unit === 'st' ? 1 : block.breedte * block.hoogte / 1000000;
  const maat = block.maat > 0 ? block.maat : size;
  if (block.maat > 0 && size > 0 && Math.abs(size - block.maat) > 0.01 * block.maat)
  {
    notes.push(`size ${size} ${unit} from width and height against ${block.maat} in the core sheet: the hours per unit differ`);
  }
  if (!block.costs) notes.push('no TOTAL row: hours set to 0');
  const material = block.costs ? block.costs.material : block.lines.reduce((s, l) => s + l.material, 0);
  const hours = PHASES.map((p) => (block.costs && rate > 0 ? Math.round(block.costs[p] / rate * 100) / 100 : 0));
  const names = block.lines.map((l) => labels.get(l.product) || l.product);
  return {
    id: block.id,
    inputs: [block.id, block.gebouwdeel, block.groep, block.naam, block.variant || '', block.breedte || '', block.hoogte || '', block.diepte || '', unit],
    material: maat > 0 ? Math.round(material / maat * 10000) / 10000 : '',
    hours,
    baseline: block.baseline,
    omschrijving: names.filter((n, i) => names.indexOf(n) === i).join(', '),
    notes,
  };
}

/** The offer's BOUWERSPRIJZEN from the core's: its fixed rows ("alle") kept, then every builder's
 *  rows, with the core's CO2 and Rc where the component is the core's. */
function offerPriceRows(offerRows, coreRows, specs)
{
  return [...offerRows.filter((r) => text(r[0]) === 'alle'), ...withSpecs(coreRows.filter((r) => text(r[0]) !== ''), specs)];
}

/** The builders whose prices are no longer valid on `today`: "geldig tot" (the last column) before it. */
function expiredBuilders(builderRows, today)
{
  return builderRows
    .filter((r) => text(r[0]) !== '' && r[r.length - 1] instanceof Date && r[r.length - 1] < today)
    .map((r) => text(r[0]));
}

//// GOOGLE ////

/** What a builder sheet takes from the core, read once: the seeds of its component rows. */
function coreSnapshot(core)
{
  const products = (core.getRangeByName('tables.products') || core.getRangeByName('tables.producten')).getValues();
  const all = sheetOf(core, 'components', 'componenten').getDataRange().getValues();
  const headerAt = all.findIndex((r) => text(r[0]).toLowerCase() === 'component');
  const [header, rows] = [all[headerAt], all.slice(headerAt + 1)];
  const labels = productLabels(products[0], products.slice(1));
  const rate = num(named(core, 'settings.rate_labor'));
  return { seeds: coreBlocks(header, rows, coreMargins(core)).map((b) => seedComponent(b, labels, rate)) };
}

/** The core's margins, percentages: on material, on labour, and on both. */
function coreMargins(core)
{
  return { material: named(core, 'settings.margin_material'), labor: named(core, 'settings.margin_labor'), general: named(core, 'settings.margin_general') };
}

/** The Archiyou menu of the core sheet: the functions of core-sheet.gs. */
function onOpenCore()
{
  SpreadsheetApp.getUi().createMenu('Archiyou')
    .addItem('Create builder sheet', 'createBuilderSheet')
    .addItem('Publish to the offer', 'publishToOffer')
    .addToUi();
}

/** Button: a builder sheet for a new builder. A copy of the template, next to it, with the core's
 *  data as it is now; shared with the builder (edit), who also gets edit access to this core sheet:
 *  their sheet fetches the core's data from it and publishes its prices to it. */
function createBuilderSheet()
{
  const ui = SpreadsheetApp.getUi();
  const core = SpreadsheetApp.getActive();
  const name = ui.prompt('Create builder sheet', 'Name of the builder (as the offer names them):', ui.ButtonSet.OK_CANCEL);
  if (name.getSelectedButton() !== ui.Button.OK || !name.getResponseText().trim()) return;
  const alias = name.getResponseText().trim();
  const mail = ui.prompt('Create builder sheet', 'E-mail of the builder (gets edit access to their sheet and to this core sheet; empty = do not share):', ui.ButtonSet.OK_CANCEL);
  if (mail.getSelectedButton() !== ui.Button.OK) return;
  const template = text(named(core, 'settings.builder_template'));
  if (!template)
  {
    ui.alert('First fill in the builder sheet template (settings.builder_template) on the tab settings.');
    return;
  }

  const source = DriveApp.getFileById(SpreadsheetApp.openByUrl(template).getId());
  const parents = source.getParents();
  const copy = parents.hasNext() ? source.makeCopy(`URBUILD_BOUWER_${alias}`, parents.next()) : source.makeCopy(`URBUILD_BOUWER_${alias}`);
  const book = SpreadsheetApp.openById(copy.getId());
  const snapshot = coreSnapshot(core);
  const seeded = writeSeeds(book, snapshot.seeds, { overwrite: true });
  writeBuilderSettings(book, core, alias);
  setNamed(book, 'settings.updated_components', new Date());
  const email = mail.getResponseText().trim();
  if (email)
  {
    copy.addEditor(email);
    DriveApp.getFileById(core.getId()).addEditor(email);
  }
  ui.alert(`Builder sheet created: ${book.getUrl()}`
    + (seeded.notes.length ? `\n\nTo check:\n${seeded.notes.join('\n')}` : ''));
}

/** Button: the prices the builders published to this sheet (tabs builder_prices and builders) to the
 *  offer, with the core's CO2 and Rc as they are now. The offer's fixed rows ("alle") stay. */
function publishToOffer()
{
  const ui = SpreadsheetApp.getUi();
  const core = SpreadsheetApp.getActive();
  const url = text(named(core, 'settings.offer_sheet'));
  if (!url)
  {
    ui.alert('First fill in the offer sheet (settings.offer_sheet) on the tab settings.');
    return;
  }
  const coreBuilders = sheetOf(core, 'builders', 'bouwers');
  const builderWidth = coreBuilders.getLastColumn();
  const builders = dataRows(coreBuilders, CORE_FIRST_ROW, builderWidth).filter((r) => text(r[0]) !== '');
  const prices = dataRows(sheetOf(core, 'builder_prices', 'bouwersprijzen'), CORE_FIRST_ROW, PRICE_HEADER.length).filter((r) => text(r[0]) !== '');
  if (prices.length === 0)
  {
    ui.alert('There are no builder prices yet: a builder publishes them from their builder sheet (tab publiceer prijzen).');
    return;
  }
  const expired = expiredBuilders(builders, new Date());
  const names = builders.map((r) => `${text(r[0])} (${prices.filter((p) => text(p[0]) === text(r[0])).length} components)`);
  const ok = ui.alert('Publish to the offer', `${names.join('\n')}`
    + (expired.length ? `\n\nNo longer valid: ${expired.join(', ')}. Publish anyway?` : ''), ui.ButtonSet.OK_CANCEL);
  if (ok !== ui.Button.OK) return;

  const offer = SpreadsheetApp.openByUrl(url);
  const target = offer.getSheetByName('BOUWERSPRIJZEN');
  const rows = offerPriceRows(dataRows(target, OFFER_FIRST_ROW, PRICE_HEADER.length), prices, coreSpecs(core));
  writeRows(target, OFFER_FIRST_ROW, rows, PRICE_HEADER.length);
  writeRows(offer.getSheetByName('BOUWERS'), OFFER_FIRST_ROW, builders, builderWidth);
  ui.alert(`${rows.length} prices of ${builders.length} builder(s) published to ${offer.getName()}.`);
}

/**
 *  core-sheet.gs — the bound script of MAKE_DATABASE (Extensions → Apps Script). It only
 *  calls the library URBUILD (common.gs, core.gs, builder.gs; install: see common.gs). A button
 *  (Insert → Drawing → Assign script) takes one of the function names below. The Dutch names of
 *  before 2026-12 stay, so buttons assigned to them keep working.
 */

function onOpen()
{
  URBUILD.onOpenCore();
}

/** Create builder sheet: a copy of URBUILD_BOUWER_BASE for a new builder, with the core's data. */
function createBuilderSheet()
{
  URBUILD.createBuilderSheet();
}

/** Publish to the offer: the builders' prices of the tabs builder_prices and builders to the offer. */
function publishToOffer()
{
  URBUILD.publishToOffer();
}

/** The same under their Dutch names, for buttons assigned before 2026-12 */
function bouwerssheetAanmaken()
{
  createBuilderSheet();
}

function naarOffertePubliceren()
{
  publishToOffer();
}

# Formulas in table columns

| | |
|---|---|
| Dates | 2026-12-06 → 2026-12-06 |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent; researched and proposed in the conversation, no plan mode |
| Human | Mark van der Net: asked for simple formulas in table columns (+ - * /, if/else) that stay live in the Excel and HTML outputs, for offers; asked for research and a proposal; decided that every number is editable on the page by default and that formulas also read the make settings |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
```
2026-12-06 19:05 +0100  (translated from Dutch) Just do a git pull, and then I want you to do some research. Sometimes it is useful to put formulas in a column of a table. In the Excel or HTML output that can then become interactive: users can change a value and the formula is worked out again. That is useful for offers, for example. I am thinking of very simple formulas: adding, subtracting, multiplying and dividing. An if-else formula also seems useful.
                        The notation must be simple:
                        With a table with columns area, pricem2 and price you could fill in the data like [[100, 50, 'area*pricem2']], or maybe clearer: formula('area*price')? For if-else maybe ('area < 100 ? 50 : 60'). Such a string is really a function definition that gets the row data, and possibly extra variable values.
                        Is there a precedent in JS for this? Come up with research and a proposal
2026-12-06 19:23 +0100  Decisions. 1 editable all by default, later more control 2. Automatically also for make. In offer for example building scenario is important
2026-12-06 19:54 +0100  Yes add those controls but first show me the api
2026-12-06 20:02 +0100  No good for now. Commit with AI disclusure ( in english all )
```

## Plan (agent output, agreed by the human in the conversation)

### Precedents
- Spreadsheets: a cell that starts with `=` is a formula; an Excel table's calculated column (`=[@area]*[@pricem2]`).
- pandas `df.eval('price = area * pricem2')`; Airtable and Notion formula fields; Arquero `derive()` in JS.
- JS expression libraries (filtrex, jexl, mathjs, HyperFormula) evaluate, but do not translate to Excel or to page code; expr-eval has two critical code-execution CVEs (2025). So: no `eval`, no `new Function` on user text.

### Design
1. A cell holding `'=area * pricem2'` is a formula; `'\='` is the text `=`. A column formula: `table.formula('price', '=area * pricem2')`; a cell's own formula wins over its column's.
2. Values besides the row: `table.vars({ vat: 21, margins: { labor: 10 } })`, read by path (`margins.labor`); when nothing has the name, the make settings (`make.settings()`).
3. The language: numbers, 'text', column names, + - * / %, comparisons, && || !, `a ? b : c`, if(), round(), min(), max(), abs(), sum(column), col('odd name'). Parsed with acorn (already in core), only these node types accepted; compiled to a closure.
4. Outputs: the run, print, documents and JSON get the values; the xlsx keeps the formulas (`B2*C2`, `IF()`, `SUM()`), the values on a sheet `values`; the HTML page makes every number that is not worked out a field (and every value), and works the formulas out again from JS written from the checked tree.
5. In a footer a column stands for its total: `'=price * vat / 100'`.
6. The offer of make.parts() is worked out by formulas with its pricing's settings as values: rate, margins, surcharges and VAT can be changed in the workbook and on the page (building scenarios).

## Review and decisions by the human
- Every number on the page is editable by default; more control later.
- Formulas also read the make settings automatically; the offer (building scenarios) is the first use.
- Reviewed the proposed `editable()` API for finer control over what can be changed, and left it for later ("No good for now").
- Asked for the commit with the disclosure, all in English.

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|
| 8cac799 | Formulas in table columns, kept live in Excel and HTML; offers use them | 2026-12-06 19:05, 19:23 |
| (this commit) | AI records: records loader, part lists and tables, table formulas | 2026-12-06 20:02 |

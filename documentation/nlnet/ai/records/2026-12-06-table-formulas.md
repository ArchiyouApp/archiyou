# Formulas in table columns

| | |
|---|---|
| Dates | 2026-12-06 → (open) |
| Model | Claude Opus 5.5 (claude-opus-5-5), Claude Code agent |
| Tool | Claude Code as agent; researched and proposed in the conversation, no plan mode |
| Human | Mark van der Net: asked for simple formulas in table columns (+ - * /, if/else) that stay live in the Excel and HTML outputs, for offers; asked for research and a proposal; decided that every number is editable on the page by default and that formulas also read the make settings |
| Branch | develop |
| Session transcript | kept locally; the prompts are reproduced in full below |

## Prompts (verbatim, local time)
(filled when the unit closes)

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

## Commits
| Commit | Subject | Prompt it answers |
|---|---|---|

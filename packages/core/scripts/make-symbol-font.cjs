// Makes assets/fonts/InterSymbols*.js: a glyph subset of Inter for the characters Outfit lacks
// (Greek, Cyrillic, sub/superscript digits, ≤ ≥ √ and the like), used by src/docs/symbolFont.ts, and the
// TTF the CLI gives resvg (packages/cli/assets). Uses jsPDF's own TTF subsetter, so jsPDF reads
// the result back; fontkitten (in the pnpm store, via another package) reads Outfit and checks.
//   node scripts/make-symbol-font.cjs   (from packages/core; writes the TTFs to the cwd)
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '../../..');
const { jsPDF } = require('jspdf');
const store = path.join(ROOT, 'node_modules/.pnpm');
const fk = require(path.join(store, fs.readdirSync(store).find(d => d.startsWith('fontkitten@')), 'node_modules/fontkitten/dist/index.js'));
const INTER = path.join(ROOT, 'packages/cadrs-wasm/vendor/cadrs/assets/fonts/');
const FONTS = path.join(__dirname, '../assets/fonts/');

// Cyrillic (Russian, Ukrainian and the like): a document translated into those has its text in Inter
const ranges = [[0x0391, 0x03A9], [0x03B1, 0x03C9], [0x2080, 0x2089], [0x2070, 0x2079], [0x0400, 0x045F], [0x0490, 0x0491]];
const extra = '№ϕϑϵϰϖϱ≤≥≠≈≡±×÷√∞∑∏∂∆∇∫·−–—′″‰→←↑↓↔⇒⇔°¹²³½¼¾µ∅∈∉⊥∥∠⌀⁄∝≪≫∼≅∘•…‹›«»';
const chars = new Set(extra);
// characters Inter has not got, drawn by a glyph of its own of the same shape: the diameter sign
// as ø (an o struck through), so a dimension reads ⌀ 12 and copies as ⌀
const ALIASES = { '⌀': 'ø' };
for (const [a, b] of ranges) for (let c = a; c <= b; c++) if (c !== 0x03A2) chars.add(String.fromCodePoint(c));

const outfit = (f) => fk.create(Buffer.from(fs.readFileSync(FONTS + f, 'utf8').match(/'([A-Za-z0-9+/=]{1000,})'/)[1], 'base64'));
const outfits = [outfit('Outfit.js'), outfit('OutfitSemiBold.js')];

const result = {};
for (const [weight, file] of [['normal', 'Inter-Regular.ttf'], ['bold', 'Inter-SemiBold.ttf']])
{
    const bytes = new Uint8Array(fs.readFileSync(INTER + file));
    const font = jsPDF.API.TTFFont.open(bytes);
    const inter = fk.create(Buffer.from(bytes));
    const has = (ch) => inter.hasGlyphForCodePoint(ch.codePointAt(0));
    const source = (ch) => (!has(ch) && ALIASES[ch] && has(ALIASES[ch])) ? ALIASES[ch] : ch;
    const glyphOf = (ch) => font.characterToGlyph(source(ch).codePointAt(0));
    const wanted = [...chars].filter(ch => has(source(ch)));
    const ids = [0, ...wanted.map(glyphOf)];
    // the characters this font is for: those Outfit has not
    const route = wanted.filter(ch => !outfits.some(o => o.hasGlyphForCodePoint(ch.codePointAt(0))));
    // a cmap of those alone (format 4, Windows Unicode BMP), and a post table without glyph names
    font.cmap.raw = () => cmap4(route.map(ch => [ch.codePointAt(0), glyphOf(ch)]));
    const post = font.post.raw().slice(0, 32);
    post[0] = 0; post[1] = 3; post[2] = 0; post[3] = 0;
    font.post.raw = () => post;
    const style = weight === 'normal' ? 'Regular' : 'SemiBold';
    font.name.raw = () => nameTable({
        0: 'Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter). Subset.',
        1: 'InterSymbols', 2: style, 3: `InterSymbols-${style}`, 4: `InterSymbols ${style}`, 5: 'Version 1.0',
        6: `InterSymbols-${style}`, 13: 'This Font Software is licensed under the SIL Open Font License, Version 1.1.',
        14: 'https://scripts.sil.org/OFL',
    });
    const out = repack(Buffer.from(font.subset.encode([...new Set(ids)], 1)));
    const name = `InterSymbols-${weight === 'normal' ? 'Regular' : 'SemiBold'}.ttf`;
    fs.writeFileSync(name, out);
    result[weight] = { name, size: out.length, wanted };
    // the characters to send to this font: those it has and Outfit has not
    result[weight].route = route.join('');
    // check: read back, the outlines are there
    const back = fk.create(out);
    const phi = back.glyphForCodePoint(0x03C6), le = back.glyphForCodePoint(0x2264);
    const lost = route.filter(ch => !back.hasGlyphForCodePoint(ch.codePointAt(0)) || back.glyphForCodePoint(ch.codePointAt(0)).path.commands.length === 0);
    console.log(name, out.length, 'bytes;', route.length, 'routed; φ', phi.path.commands.length, '≤', le.path.commands.length, 'cmds; empty:', JSON.stringify(lost.join('')), 'A mapped:', back.hasGlyphForCodePoint(0x41), '; missing in Inter:', [...chars].filter(ch => !has(ch)).join(''), '; aliased:', wanted.filter(ch => source(ch) !== ch).join(''));
}
console.log('route', result.normal.route === result.bold.route, result.normal.route);
// assets/fonts/InterSymbolsChars.js holds this string; the .js byte strings are the TTFs in base64
fs.writeFileSync('route.txt', result.normal.route);

function cmap4(pairs)
{
    pairs.sort((a, b) => a[0] - b[0]);
    const segs = pairs.map(([c, g]) => [c, c, (g - c + 65536) % 65536]).concat([[0xFFFF, 0xFFFF, 1]]);
    const n = segs.length, len = 16 + 8 * n;
    const sub = Buffer.alloc(len);
    let p = 0;
    const w = v => { sub.writeUInt16BE(v, p); p += 2; };
    const search = 2 * 2 ** Math.floor(Math.log2(n));
    w(4); w(len); w(0); w(2 * n); w(search); w(Math.log2(search / 2)); w(2 * n - search);
    for (const s of segs) w(s[1]);
    w(0);
    for (const s of segs) w(s[0]);
    for (const s of segs) w(s[2]);
    for (const s of segs) w(0);
    const head = Buffer.alloc(12);
    head.writeUInt16BE(0, 0); head.writeUInt16BE(1, 2); head.writeUInt16BE(3, 4); head.writeUInt16BE(1, 6); head.writeUInt32BE(12, 8);
    return [...Buffer.concat([head, sub])];
}

function nameTable(names)
{
    const recs = Object.entries(names).map(([id, text]) => [Number(id), Buffer.from(text, 'utf16le').swap16()]);
    const head = Buffer.alloc(6 + 12 * recs.length);
    head.writeUInt16BE(0, 0); head.writeUInt16BE(recs.length, 2); head.writeUInt16BE(6 + 12 * recs.length, 4);
    let off = 0;
    recs.forEach(([id, bytes], k) =>
    {
        const p = 6 + 12 * k;
        head.writeUInt16BE(3, p); head.writeUInt16BE(1, p + 2); head.writeUInt16BE(0x409, p + 4);
        head.writeUInt16BE(id, p + 6); head.writeUInt16BE(bytes.length, p + 8); head.writeUInt16BE(off, p + 10);
        off += bytes.length;
    });
    return [...Buffer.concat([head, ...recs.map(r => r[1])])];
}

// jsPDF writes the table directory in its own order; the spec (and ttf-parser's binary search)
// wants it sorted by tag. Rewrite it sorted, each table 4-byte aligned, with fresh checksums.
function repack(font)
{
    const n = font.readUInt16BE(4);
    const tables = [];
    for (let i = 0; i < n; i++)
    {
        const p = 12 + 16 * i;
        const tag = font.toString('latin1', p, p + 4);
        const offset = font.readUInt32BE(p + 8), length = font.readUInt32BE(p + 12);
        tables.push({ tag, data: Buffer.from(font.subarray(offset, offset + length)) });
    }
    tables.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
    const sum = (buf) => { let s = 0; const padded = Buffer.concat([buf, Buffer.alloc((4 - buf.length % 4) % 4)]); for (let i = 0; i < padded.length; i += 4) s = (s + padded.readUInt32BE(i)) >>> 0; return s; };
    const head = tables.find(t => t.tag === 'head');
    head.data.writeUInt32BE(0, 8);
    const es = Math.floor(Math.log2(n)), sr = 16 * 2 ** es;
    const dir = Buffer.alloc(12 + 16 * n);
    dir.writeUInt32BE(0x00010000, 0); dir.writeUInt16BE(n, 4); dir.writeUInt16BE(sr, 6); dir.writeUInt16BE(es, 8); dir.writeUInt16BE(16 * n - sr, 10);
    let offset = dir.length;
    const bodies = [];
    tables.forEach((t, i) =>
    {
        const p = 12 + 16 * i;
        dir.write(t.tag, p, 'latin1'); dir.writeUInt32BE(sum(t.data), p + 4); dir.writeUInt32BE(offset, p + 8); dir.writeUInt32BE(t.data.length, p + 12);
        const padded = Buffer.concat([t.data, Buffer.alloc((4 - t.data.length % 4) % 4)]);
        bodies.push(padded); offset += padded.length;
    });
    const out = Buffer.concat([dir, ...bodies]);
    const headAt = dir.readUInt32BE(12 + 16 * tables.indexOf(head) + 8);
    out.writeUInt32BE((0xB1B0AFBA - sum(out)) >>> 0, headAt + 8);
    return out;
}

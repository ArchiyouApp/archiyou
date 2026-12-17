"""Makes assets/line-fonts/: the fonts a PDF sets lines of other scripts in (see src/docs/lineFonts.ts).
Not in the bundle: the server reads them from disk, the editor fetches them (/api/fonts/lines/...),
each only for a document that needs it.

    python3 scripts/make-line-fonts.py <sources>      (from packages/core; needs fontTools)

<sources> holds the fonts as their makers publish them (all SIL Open Font License 1.1):
  Amiri-Regular.ttf, Amiri-Bold.ttf               github.com/aliftype/amiri (release 1.003)
  NotoSansJP[wght].ttf, NotoSansSC[wght].ttf      github.com/google/fonts (ofl/notosansjp, ofl/notosanssc)

Each is cut down to what documents need, as TrueType (jsPDF reads no other outlines):
  - Amiri: Arabic (with the presentation forms jsPDF joins letters into), Latin and punctuation
  - Noto Sans JP: the characters of JIS X 0208 (kana and the ~6,300 common kanji), Latin
  - Noto Sans SC: the characters of GB 2312 (the ~6,800 common hanzi), Latin
  - the variable Noto fonts at weight 400 (regular) and 700 (bold)
No layout tables (jsPDF does not read them) and no hinting: a PDF does not use them.
A character a font has not got is drawn by a glyph of its own of the same shape (ALIASES): the
diameter sign as ø, an o struck through.
"""
import os, sys
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'line-fonts')
os.makedirs(OUT, exist_ok=True)

LATIN = set(chr(c) for c in range(0x20, 0x250)) | set('‐‑‒–—―‘’‚“”„†‡•…‰′″‹›€™−×÷°·')
# the symbols of drawings and calculations, as far as a font has them (a line in one of these
# fonts is set in it as a whole)
LATIN |= set('⌀≤≥≠≈≡±√∞∑∏∂∆∇∫→←↑↓↔⇒⇔¹²³½¼¾µ∅') | set(chr(c) for c in range(0x0391, 0x03CA))
ARABIC = set(chr(c) for r in ((0x0600, 0x06FF), (0x0750, 0x077F), (0x08A0, 0x08FF), (0xFB50, 0xFDFF), (0xFE70, 0xFEFF)) for c in range(r[0], r[1] + 1))
# the characters a font may lack, and the one whose glyph draws them then
ALIASES = {'⌀': 'ø'}


def encodable(codec):
    """The characters of a national character set, by the codec that writes it"""
    out = set()
    for cp in range(0x20, 0x10000):
        try:
            chr(cp).encode(codec)
            out.add(chr(cp))
        except (UnicodeEncodeError, UnicodeDecodeError):
            pass
    return out


def cut(font, chars, name):
    options = subset.Options()
    options.layout_features = []
    options.drop_tables += ['GSUB', 'GPOS', 'GDEF', 'BASE', 'JSTF', 'MATH', 'STAT']
    options.hinting = False
    options.name_IDs = ['*']
    options.notdef_outline = True
    sub = subset.Subsetter(options)
    sub.populate(unicodes=[ord(c) for c in chars])
    sub.subset(font)
    for table in font['cmap'].tables:
        if table.isUnicode():
            for ch, like in ALIASES.items():
                if ord(ch) not in table.cmap and ord(like) in table.cmap and (table.format != 4 or ord(ch) < 0x10000):
                    table.cmap[ord(ch)] = table.cmap[ord(like)]
    path = os.path.join(OUT, name)
    font.save(path)
    print(f'{name}: {os.path.getsize(path) / 1e6:.2f} MB, {len(font.getBestCmap())} characters')


for weight in ('Regular', 'Bold'):
    cut(TTFont(os.path.join(SRC, f'Amiri-{weight}.ttf')), ARABIC | LATIN, f'Amiri-{weight}.ttf')

for script, codec in (('JP', 'shift_jis'), ('SC', 'gb2312')):
    chars = encodable(codec) | LATIN
    for weight, wght in (('Regular', 400), ('Bold', 700)):
        font = instancer.instantiateVariableFont(TTFont(os.path.join(SRC, f'NotoSans{script}[wght].ttf')), {'wght': wght}, updateFontNames=True)
        cut(font, chars, f'NotoSans{script}-{weight}.ttf')

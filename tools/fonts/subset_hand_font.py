#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Splits the hand-written font into the files the pages load, and writes their @font-face rules.

    python3 tools/fonts/subset_hand_font.py

Source: tools/fonts/xiaolai-hand.woff2, a subset of Xiaolai (https://github.com/lxgw/kose-font, SIL Open Font License 1.1; the
licence text is frontend/public/fonts/Xiaolai-OFL.txt and ships with the app). The source file itself is not shipped. The
parts keep its name table (copyright), metrics, hinting and glyph shapes; no reserved font name is declared.

Writes (fixed paths):
  frontend/src/assets/fonts/xiaolai-hand-latin.woff2   Latin, digits, punctuation (the full-width CJK punctuation too)
  frontend/src/assets/fonts/xiaolai-hand-kana.woff2    hiragana and katakana
  frontend/src/assets/fonts/xiaolai-hand-ui.woff2      the Chinese characters and kanji of the UI texts (frontend/src/i18n)
  frontend/src/assets/fonts/xiaolai-hand-han.woff2     every other Chinese character and kanji of the source, in ONE file (many
                                                       small slices would swap the font again and again during a practice)
  frontend/src/styles/hand-font.css                    the @font-face rules with their unicode-range

Every character of the source is in exactly one part (checked here and in frontend/src/domain/hand-font.test.ts). Run it again
when that test says a UI text uses a character outside the UI part. The output depends only on the source and the texts.
Needs fontTools and brotli (pip install fonttools brotli).
"""
import io
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

REPO = Path(__file__).resolve().parents[2]
SOURCE = Path(__file__).resolve().parent / 'xiaolai-hand.woff2'
FONTS = REPO / 'frontend' / 'src' / 'assets' / 'fonts'
TEXTS = REPO / 'frontend' / 'src' / 'i18n'
CSS = REPO / 'frontend' / 'src' / 'styles' / 'hand-font.css'

HAN = (0x4E00, 0x9FFF)
KANA = (0x3040, 0x30FF)
# Curly quotes, the middle dot and the ellipsis are full-width in this font, in the system faces they are not: the page font draws the quotes
# and the dot (v3.9: a line keeps its length with "Aa" on and off), and in English text, where it would be a hole, the ellipsis too
PAGE_FONT = {0x00B7, 0x2018, 0x2019, 0x201C, 0x201D}
ELLIPSIS = {0x2026}
# v3.9: the Latin letters are about 7 % wider than those of the system faces: set a little smaller, a line breaks at the same
# word with "Aa" on and off (the full-width marks keep their size: they stand in the square of a Chinese character)
LATIN_SIZE = '93%'

HEAD = """/* Written by tools/fonts/subset_hand_font.py: change the script, not this file.
   The hand-written face of blackboard mode: Xiaolai (OFL, github.com/lxgw/kose-font; licence in public/fonts/Xiaolai-OFL.txt,
   shipped as /fonts/Xiaolai-OFL.txt) with the characters of the UI texts, the 3755 common simplified Chinese characters
   (GB2312 level 1), the 2965 common Japanese kanji (JIS level 1), kana and ASCII. It is split by unicode-range, so a browser
   fetches only the parts a page shows: Latin + punctuation, kana, the characters of the UI texts, the other characters. The
   last part has the broad range and stands first: where ranges overlap, the later rule wins.
   'Xexam Hand' is the family of Chinese and Japanese text. 'Xexam Hand Latin' (English text) is the same without the
   ellipsis, which is full-width in this font. Curly quotes and the middle dot come from the normal face in both. Latin letters and digits
   have a rule of their own (size-adjust): a little smaller, as wide as those of the system faces, so the lines of a page keep their
   length when the face changes. */
"""


def in_range(c, r):
    return r[0] <= c <= r[1]


def ui_characters():
    """The characters of the UI texts: every source file of frontend/src/i18n except the tests."""
    out = set()
    for f in sorted(TEXTS.rglob('*.ts')):
        if not f.name.endswith('.test.ts'):
            out |= {ord(c) for c in f.read_text(encoding='utf-8')}
    return out


def unicode_range(chars):
    runs = []
    for c in sorted(chars):
        if runs and c == runs[-1][1] + 1:
            runs[-1][1] = c
        else:
            runs.append([c, c])
    return ', '.join('U+%X' % a if a == b else 'U+%X-%X' % (a, b) for a, b in runs)


def make_part(chars):
    """The source cut down to `chars`, as woff2 bytes."""
    opt = subset.Options()
    opt.flavor = 'woff2'
    opt.layout_features = ['*']
    opt.name_IDs = ['*']
    opt.name_languages = ['*']
    opt.name_legacy = True
    opt.notdef_outline = True
    opt.recalc_timestamp = False
    font = TTFont(SOURCE, recalcTimestamp=False)
    s = subset.Subsetter(opt)
    s.populate(unicodes=chars)
    s.subset(font)
    out = io.BytesIO()
    font.flavor = 'woff2'
    font.save(out)
    return out.getvalue()


def outline(font, c):
    """What the reader sees of one character: its advance and its drawing."""
    name = font.getBestCmap()[c]
    coords, ends, flags = font['glyf'][name].getCoordinates(font['glyf'])
    return font['hmtx'][name], list(coords), list(ends), [f & 1 for f in flags]


def main():
    source = TTFont(SOURCE)
    every = set(source.getBestCmap())
    han = {c for c in every if in_range(c, HAN)}
    kana = {c for c in every if in_range(c, KANA)}
    ui = han & ui_characters()
    parts = {'latin': every - han - kana, 'kana': kana, 'ui': ui, 'han': han - ui}

    for key, chars in parts.items():
        data = make_part(chars)
        made = TTFont(io.BytesIO(data))
        if set(made.getBestCmap()) != chars:
            sys.exit('%s: the part does not hold exactly its characters' % key)
        for c in chars:
            if outline(made, c) != outline(source, c):
                sys.exit('%s: U+%04X is drawn differently' % (key, c))
        for table, field in (('hhea', 'ascent'), ('hhea', 'descent'), ('hhea', 'lineGap'), ('OS/2', 'sTypoAscender'),
                             ('OS/2', 'sTypoDescender'), ('OS/2', 'usWinAscent'), ('OS/2', 'usWinDescent'), ('OS/2', 'xAvgCharWidth')):
            if getattr(made[table], field) != getattr(source[table], field):
                sys.exit('%s: %s.%s changed' % (key, table, field))
        (FONTS / ('xiaolai-hand-%s.woff2' % key)).write_bytes(data)
        print('%-6s %5d characters  %7d bytes' % (key, len(chars), len(data)))

    rules = []
    for family, left_out in (('Xexam Hand', PAGE_FONT), ('Xexam Hand Latin', PAGE_FONT | ELLIPSIS)):
        wide = {c for c in parts['latin'] if c >= 0x2000} - left_out
        for key, chars, size in (('han', None, ''), ('ui', ui, ''), ('kana', kana, ''), ('latin', wide, ''),
                                 ('latin', {c for c in parts['latin'] if c < 0x2000} - left_out, ' size-adjust: %s;' % LATIN_SIZE)):
            rules.append("@font-face { font-family: '%s'; src: url('../assets/fonts/xiaolai-hand-%s.woff2') format('woff2'); font-display: swap;%s\n"
                         "  unicode-range: %s; }\n" % (family, key, size, unicode_range(chars) if chars else 'U+%X-%X' % HAN))
    CSS.write_text(HEAD + ''.join(rules), encoding='utf-8', newline='\n')
    print('%s: %d bytes' % (CSS.name, CSS.stat().st_size))


if __name__ == '__main__':
    main()

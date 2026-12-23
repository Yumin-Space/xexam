# -*- coding: utf-8 -*-
"""Made-up banks with pictures for the phone walk (v3.7, checks_v37.py). Nothing here comes from a real exam, and every drawing
is made by this file: boxes joined by a line, without a word.

png(w, h, ...)           one drawing as the bytes of a PNG (zlib and struct only); the number of small squares in its first box
                         tells two drawings apart
build_bank(folder)       writes "Picture sample bank.xlsx": KEYS below, then MANY questions with one drawing each for the long
                         review page; returns its path
build_update(folder)     writes the file for the import preview: the same bank, where most pictures are gone and some cannot be used
"""
import os
import struct
import sys
import zipfile
import zlib
from xml.sax.saxutils import escape, quoteattr

HERE = os.path.dirname(os.path.abspath(__file__))
SHOTS = os.path.join(os.path.dirname(HERE), 'screenshots')
if SHOTS not in sys.path:
    sys.path.insert(0, SHOTS)

import demo_banks  # noqa: E402

BANK_NAME = 'Picture sample bank'
MANY = 24
ALT = 'Three boxes joined by a line, from top to bottom'      # says what is shown, never what is right
# The questions in file order; every stem holds its key in every language, so a check finds the question on the page
KEYS = ['tall', 'wide', 'tiny', 'clear', 'broken', 'plain']

INK, RED, GREEN, BLUE = 1, 2, 3, 4
PALETTE = bytes.fromhex('ffffff' '1f2328' 'd1242f' '1a7f37' 'ddf4ff')


# ---------------------------------------------------------------- the drawings

def _chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))


def png(w, h, dots=1, bad=None, good=None, clear=False):
    """Boxes joined by a line: from top to bottom, or from left to right when the drawing is wide. `dots` small squares stand in
    the first box; box number `bad` is red, `good` green. `clear` = a transparent background."""
    rows = [bytearray(w) for _ in range(h)]

    def rect(x0, y0, x1, y1, color):
        for y in range(max(0, int(y0)), min(h, int(y1))):
            a, b = max(0, int(x0)), min(w, int(x1))
            rows[y][a:b] = bytes([color]) * (b - a)

    line = max(2, min(w, h) // 90)
    wide = w > h * 1.5
    n = max(3, round((w / h if wide else h / w) * 3))
    cell = (w if wide else h) / n
    if wide:
        rect(cell / 2, h / 2 - line, w - cell / 2, h / 2 + line, INK)
    else:
        rect(w / 2 - line, cell / 2, w / 2 + line, h - cell / 2, INK)
    for i in range(n):
        cx, cy = ((i + 0.5) * cell, h / 2) if wide else (w / 2, (i + 0.5) * cell)
        dx, dy = (cell * 0.32, h * 0.3) if wide else (w * 0.36, cell * 0.3)
        rect(cx - dx, cy - dy, cx + dx, cy + dy, RED if i == bad else GREEN if i == good else INK)
        rect(cx - dx + 2 * line, cy - dy + 2 * line, cx + dx - 2 * line, cy + dy - 2 * line, 0 if clear else BLUE)
        if i == 0:
            step = 2 * dx / (dots + 1)
            side = min(step, dy) * 0.3
            for k in range(dots):
                x = cx - dx + step * (k + 1)
                rect(x - side, cy - side, x + side, cy + side, INK)
    data = zlib.compress(b''.join(b'\0' + bytes(r) for r in rows), 9)
    return (b'\x89PNG\r\n\x1a\n' + _chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 3, 0, 0, 0)) + _chunk(b'PLTE', PALETTE)
            + (_chunk(b'tRNS', b'\0') if clear else b'') + _chunk(b'IDAT', data) + _chunk(b'IEND', b''))


def broken(w, h):
    """A size, and then nothing a browser can read (the app looks at the header only, so it is imported)."""
    return b'\x89PNG\r\n\x1a\n' + _chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 3, 0, 0, 0)) + b'\0' * 200


# ---------------------------------------------------------------- the workbook

NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG = 'http://schemas.openxmlformats.org/package/2006/relationships'
DRAW = 'http://schemas.openxmlformats.org/drawingml/2006'
CT = 'application/vnd.openxmlformats-officedocument'
SHAPE = '<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="9" name="Shape"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr/></xdr:sp>'


def _anchor(cell, inner, left):
    """Over `cell` ('D2'), under the text, 60 x 75 px, `left` px from its left edge."""
    return ('<xdr:oneCellAnchor><xdr:from><xdr:col>%d</xdr:col><xdr:colOff>%d</xdr:colOff><xdr:row>%d</xdr:row>'
            '<xdr:rowOff>%d</xdr:rowOff></xdr:from><xdr:ext cx="%d" cy="%d"/>%s<xdr:clientData/></xdr:oneCellAnchor>'
            % (ord(cell[0]) - 65, left * 9525, int(cell[1:]) - 1, 100 * 9525, 60 * 9525, 75 * 9525, inner))


def save(path, sheet, rows, pictures):
    """A one-sheet workbook: `rows` = lists of six texts from row 1 on; `pictures` = (cell, bytes, alt text) in drawing order,
    bytes None = a shape drawn in Excel. Pictures of one cell stand side by side."""
    cells = ''.join('<row r="%d" ht="200" customHeight="1">%s</row>' % (r, ''.join(
        '<c r="%s%d" t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>' % (chr(65 + k), r, escape(t)) for k, t in enumerate(row)))
        for r, row in enumerate(rows, 1))
    anchors, rels, media, used = [], [], {}, {}
    for i, (cell, data, alt) in enumerate(pictures, 1):
        left = used[cell] = used.get(cell, -70) + 80
        if data is None:
            anchors.append(_anchor(cell, SHAPE, left))
            continue
        name = media.setdefault(data, 'image%d.png' % (len(media) + 1))
        rels.append('<Relationship Id="rId%d" Type="%s/image" Target="../media/%s"/>' % (i, REL, name))
        anchors.append(_anchor(cell, '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="%d" name="Picture %d" descr=%s/><xdr:cNvPicPr/></xdr:nvPicPr>'
                               '<xdr:blipFill><a:blip r:embed="rId%d"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>'
                               '<xdr:spPr><a:prstGeom prst="rect"/></xdr:spPr></xdr:pic>' % (i + 1, i, quoteattr(alt or ''), i), left))
    parts = {
        '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                               '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                               '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'
                               '<Override PartName="/xl/workbook.xml" ContentType="%s.spreadsheetml.sheet.main+xml"/>'
                               '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="%s.spreadsheetml.worksheet+xml"/>'
                               '<Override PartName="/xl/drawings/drawing1.xml" ContentType="%s.drawing+xml"/></Types>' % (CT, CT, CT),
        '_rels/.rels': '<Relationships xmlns="%s"><Relationship Id="rId1" Type="%s/officeDocument" Target="xl/workbook.xml"/></Relationships>' % (PKG, REL),
        'xl/workbook.xml': '<workbook xmlns="%s" xmlns:r="%s"><sheets><sheet name=%s sheetId="1" r:id="rId1"/></sheets></workbook>' % (NS, REL, quoteattr(sheet)),
        'xl/_rels/workbook.xml.rels': '<Relationships xmlns="%s"><Relationship Id="rId1" Type="%s/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' % (PKG, REL),
        'xl/worksheets/sheet1.xml': '<worksheet xmlns="%s" xmlns:r="%s"><cols><col min="1" max="6" width="60" customWidth="1"/></cols>'
                                    '<sheetData>%s</sheetData><drawing r:id="rId1"/></worksheet>' % (NS, REL, cells),
        'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships xmlns="%s"><Relationship Id="rId1" Type="%s/drawing" Target="../drawings/drawing1.xml"/></Relationships>' % (PKG, REL),
        'xl/drawings/drawing1.xml': '<xdr:wsDr xmlns:xdr="%s/spreadsheetDrawing" xmlns:a="%s/main" xmlns:r="%s">%s</xdr:wsDr>' % (DRAW, DRAW, REL, ''.join(anchors)),
        'xl/drawings/_rels/drawing1.xml.rels': '<Relationships xmlns="%s">%s</Relationships>' % (PKG, ''.join(rels)),
    }
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, text in parts.items():
            z.writestr(name, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + text)
        for data, name in media.items():
            z.writestr('xl/media/' + name, data)
    return path


def question(key):
    return demo_banks.q(
        'Sample %s: which box is the first one in a drawing that is read from top to bottom?\n\nA. The lowest box\nB. The highest box\nC. The widest box' % key,
        '示例 %s：从上往下看的图里，哪一个方框是第一个？\n\nA. 最下面的\nB. 最上面的\nC. 最宽的' % key,
        '例 %s：上から下へ読む図で、最初の箱はどれですか？\n\nA. いちばん下の箱\nB. いちばん上の箱\nC. いちばん幅の広い箱' % key,
        demo_banks.ans('B', 'Reading starts at the top, so the highest box comes first and the others follow the line.', 'Top first.',
                       'B', '从上面开始看，所以最上面的方框是第一个，其余的顺着线往下。', '先看上面。',
                       'B', '上から読み始めるので、いちばん上の箱が最初で、残りは線に沿って続きます。', 'まず上から。'))


ROWS = [question(k) for k in KEYS] + [question('no. %d' % (i + 1)) for i in range(MANY)]


def build_bank(folder):
    portrait = [png(1080, 1350, dots=n, bad=1, good=2) for n in (1, 2, 3)]
    pictures = [
        # tall: 4:5; the question in one column only (every language shows it), the explanation in all three
        ('A1', png(1080, 1350, dots=4), ALT), ('D1', portrait[0], ALT), ('E1', portrait[1], '三个方框，用一条线从上到下连起来'), ('F1', portrait[2], '線でつながった三つの箱'),
        # wide; the explanation is twice as high as wide and stands in the Chinese column only
        ('A2', png(1600, 480, dots=5), ''), ('E2', png(1080, 2160, dots=6, good=5), ''),
        # tiny; the explanation has two pictures in one cell
        ('A3', png(60, 60), ''), ('D3', png(1080, 1080, dots=7, bad=0), ''), ('D3', png(1080, 1080, dots=8, good=0), ''),
        ('A4', png(900, 900, dots=9, clear=True), ''), ('D4', png(900, 1100, dots=3, clear=True), ''),
        ('A5', broken(1080, 1350), ''), ('D5', png(1080, 1350, dots=10), ''),
    ] + [('A%d' % (len(KEYS) + i + 1), png(1080, 1350, dots=1 + i % 12, bad=i // 12), '') for i in range(MANY)]
    return save(os.path.join(folder, BANK_NAME + '.xlsx'), 'Drawings', ROWS, pictures)


def build_update(folder):
    """Two pictures left of the many: the others are lost. Six cannot be used (two reasons twice), one is very small."""
    pictures = [('A1', png(1080, 1350, dots=4), ALT), ('D1', png(1080, 1350, dots=2, good=0), ''), ('A3', png(60, 60), ''),
                ('A2', b'RIFF\0\0\0\0WEBPVP8 ', ''), ('E2', b'RIFF\0\0\0\0WEBPVP8 ', ''), ('D4', None, ''), ('G5', png(500, 500), ''),
                ('D6', png(20, 5100), ''), ('B7', png(500, 500) + b'\0' * (2 << 20), '')]
    return save(os.path.join(folder, BANK_NAME + ' (new).xlsx'), 'Drawings', ROWS, pictures)


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit('usage: python tools/phone-walk/seed_pictures.py <output folder>')
    for make in (build_bank, build_update):
        print('written', make(sys.argv[1]))

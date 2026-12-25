// v3.5: the hand-written font is split into four files (tools/fonts/subset_hand_font.py). Every character of the source font
// sits in exactly one of them, the @font-face rules send each character to the file that holds it, the UI texts never need
// the large file, and English text does not take the full-width quotes. Run with `node --experimental-strip-types --test`.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { brotliDecompressSync } from 'node:zlib';

const SRC = new URL('../', import.meta.url);
const read = (rel: string): string => readFileSync(new URL(rel, SRC), 'utf8');

/** The characters of a woff2 file: its table directory, then the format 4 cmap in the brotli stream (the cmap is stored as is) */
function charsOf(url: URL): Set<number> {
  const b = readFileSync(url);
  assert.equal(b.toString('latin1', 0, 4), 'wOF2');
  const count = b.readUInt16BE(12);
  let at = 48;
  const num = (): number => {
    let v = 0;
    for (;;) {
      const x = b[at++]!;
      v = v * 128 + (x & 127);
      if (!(x & 128)) return v;
    }
  };
  let offset = 0;
  let cmapAt = -1;
  for (let i = 0; i < count; i++) {
    const flags = b[at++]!;
    const known = flags & 63;
    if (known === 63) at += 4;
    let length = num();
    // glyf (10) and loca (11) are transformed unless the version is 3, every other table only with a version above 0
    const version = flags >> 6;
    if (known === 10 || known === 11 ? version !== 3 : version !== 0) length = num();
    if (known === 0) cmapAt = offset;
    offset += length;
  }
  assert.ok(cmapAt >= 0, 'a cmap table');
  const cmap = brotliDecompressSync(b.subarray(at, at + b.readUInt32BE(20))).subarray(cmapAt);
  const sub = cmap.subarray(cmap.readUInt32BE(8));
  assert.equal(sub.readUInt16BE(0), 4, 'cmap format 4');
  const segs = sub.readUInt16BE(6);          // twice the number of segments
  const out = new Set<number>();
  for (let s = 0; s < segs; s += 2) {
    const end = sub.readUInt16BE(14 + s), start = sub.readUInt16BE(16 + segs + s);
    const delta = sub.readUInt16BE(16 + 2 * segs + s), roAt = 16 + 3 * segs + s, ro = sub.readUInt16BE(roAt);
    for (let c = start; c <= end && c < 0xffff; c++) {
      const g = ro ? sub.readUInt16BE(roAt + ro + 2 * (c - start)) : c;
      if (ro ? g : (g + delta) & 0xffff) out.add(c);
    }
  }
  return out;
}

interface Face { family: string; file: string; ranges: Array<[number, number]> }
const FACES: Face[] = [...read('styles/hand-font.css').matchAll(/@font-face \{([^}]*)\}/g)].map((m) => {
  const css = m[1]!;
  return {
    family: /font-family: '([^']+)'/.exec(css)![1]!,
    file: /url\('\.\.\/assets\/fonts\/([^']+)'\)/.exec(css)![1]!,
    ranges: [.../unicode-range: ([^;]+);/.exec(css)![1]!.matchAll(/U\+([0-9A-F]+)(?:-([0-9A-F]+))?/g)]
      .map((r) => [parseInt(r[1]!, 16), parseInt(r[2] ?? r[1]!, 16)]),
  };
});
/** The file a browser takes for a character: of the faces of the family whose range holds it, the last one declared */
const fileFor = (family: string, c: number): string | null =>
  FACES.filter((f) => f.family === family && f.ranges.some(([a, b]) => c >= a && c <= b)).at(-1)?.file ?? null;

const HAN_FILE = 'xiaolai-hand-han.woff2';
const PARTS = new Map(['latin', 'kana', 'ui', 'han'].map((k) => [`xiaolai-hand-${k}.woff2`, charsOf(new URL(`assets/fonts/xiaolai-hand-${k}.woff2`, SRC))]));
const SOURCE = charsOf(new URL('../../tools/fonts/xiaolai-hand.woff2', SRC));
/** Full-width in this font: the normal face draws them, so a line is as long with "Aa" on and off */
const PAGE_FONT = [0xb7, 0x2018, 0x2019, 0x201c, 0x201d];

test('the four files hold every character of the source font, each exactly once, and nothing else is bundled', () => {
  assert.ok(SOURCE.size > 5000);
  let sum = 0;
  for (const chars of PARTS.values()) {
    sum += chars.size;
    for (const c of chars) assert.ok(SOURCE.has(c), `U+${c.toString(16)}`);
  }
  assert.equal(sum, SOURCE.size);
  assert.equal(new Set([...PARTS.values()].flatMap((s) => [...s])).size, SOURCE.size);
  assert.deepEqual(readdirSync(new URL('assets/fonts/', SRC)).sort(), [...PARTS.keys()].sort());
  assert.ok(statSync(new URL('assets/fonts/xiaolai-hand-latin.woff2', SRC)).size < 20_000, 'an English page loads only a small file');
});

test('the @font-face rules send every character to the file that holds it', () => {
  assert.deepEqual([...new Set(FACES.map((f) => f.family))], ['Xexam Hand', 'Xexam Hand Latin']);
  for (const [file, chars] of PARTS) {
    for (const c of chars) {
      const at = `U+${c.toString(16)}`;
      assert.equal(fileFor('Xexam Hand', c), PAGE_FONT.includes(c) ? null : file, at);
      assert.equal(fileFor('Xexam Hand Latin', c), [...PAGE_FONT, 0x2026].includes(c) ? null : file, `${at} (English)`);
    }
  }
});

test('no UI text needs the large file (else run tools/fonts/subset_hand_font.py again)', () => {
  const dir = new URL('i18n/catalog/', SRC);
  const missing = new Set<string>();
  for (const f of readdirSync(dir)) {
    for (const ch of readFileSync(new URL(f, dir), 'utf8')) {
      const c = ch.codePointAt(0)!;
      if (SOURCE.has(c) && fileFor('Xexam Hand', c) === HAN_FILE) missing.add(ch);
    }
  }
  assert.equal([...missing].join(''), '');
});

test('no UI text has a letter that nobody drew: it would stand in the system face in the middle of a hand-written sentence', async () => {
  // Three spaces, and the full-width wave between two numbers (the pages of the question banks)
  const known = new Set(['\u00a0', '\u200b', '\u3000', '\uff5e']);
  const missing: string[] = [];
  for (const f of readdirSync(new URL('i18n/catalog/', SRC))) {
    const texts = ((await import(new URL(`i18n/catalog/${f}`, SRC).href)) as { default: Record<string, Record<string, string>> }).default;
    for (const [lang, dict] of Object.entries(texts)) {
      for (const [key, text] of Object.entries(dict)) {
        for (const ch of text) if (!SOURCE.has(ch.codePointAt(0)!) && ch !== '\n' && !known.has(ch)) missing.push(`${lang} ${key}: ${ch}`);
      }
    }
  }
  assert.deepEqual(missing, [], 'choose another word (tools/fonts/xiaolai-hand.woff2 has all letters there are)');
});

test('English text uses the face without the full-width ellipsis, Chinese and Japanese text the complete one', () => {
  let base = 0;
  for (const f of ['dashboard', 'home', 'quiz', 'records', 'review', 'ai', 'settings']) {
    const css = read(`styles/${f}.css`).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{}]+)\{[^{}]*font-family: '(Xexam Hand(?: Latin)?)', var\(--(en|zh|jp)\)/g)) {
      const sel = m[1]!.trim();
      // the picture of the empty chat says only "Xexam"
      if (sel === '.ai-welcome-name') continue;
      assert.equal(m[2], m[3] === 'en' ? 'Xexam Hand Latin' : 'Xexam Hand', `${f}.css: ${sel}`);
      assert.equal(/:lang\(|\[lang(\||=)/.test(sel), m[3] !== 'en', `${f}.css: ${sel}`);
      if (m[3] === 'en') base++;
    }
  }
  // one base rule each in dashboard, home, quiz, records, review and ai (v3.9: settings uses --hand)
  assert.equal(base, 6);
});

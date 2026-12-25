import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { blocks, inlineTokens, parseChangelog } from './changelog.ts';

const SAMPLE = [
  '# Title', '', '## Changelog', '', 'Intro text that is not an entry.', '',
  '### v0.5 — 2026-11-10', '', '**Summary line.**', '<!-- inside an entry -->', '', '- **New**: one', '  continued', '- two `code`', '  - nested',
  '', '### v0.4 - 2026-11-09', '- old', '<!-- a comment for maintainers -->', '', '## Next section', '- not part of the changelog',
].join('\n');

test('parseChangelog finds every entry and stops at the next level-2 section and skips comment lines', () => {
  const e = parseChangelog(SAMPLE);
  assert.deepEqual(e.map((x) => [x.version, x.date]), [['0.5', '2026-11-10'], ['0.4', '2026-11-09']]);
  assert.deepEqual(e[1]?.lines, ['- old']);
  assert.equal(e[0]?.lines[0], '**Summary line.**');
});

test('blocks groups paragraphs, bullets, continuation lines and nested bullets', () => {
  const b = blocks(parseChangelog(SAMPLE)[0]?.lines ?? []);
  assert.equal(b.length, 2);
  assert.deepEqual(b[0], { kind: 'para', text: '**Summary line.**' });
  assert.deepEqual(b[1], { kind: 'list', items: [{ text: '**New**: one continued', children: [] }, { text: 'two `code`', children: ['nested'] }] });
});

test('inlineTokens splits bold, code and links and keeps the rest as text', () => {
  assert.deepEqual(inlineTokens('a **b** `c` [d](docs/en/api.md) e'), [
    { kind: 'text', text: 'a ' }, { kind: 'bold', text: 'b' }, { kind: 'text', text: ' ' }, { kind: 'code', text: 'c' },
    { kind: 'text', text: ' ' }, { kind: 'link', text: 'd', href: 'docs/en/api.md' }, { kind: 'text', text: ' e' },
  ]);
  assert.deepEqual(inlineTokens('plain'), [{ kind: 'text', text: 'plain' }]);
});

test('v3.5: a link and code inside bold: the inside goes through inlineTokens again', () => {
  const [bold, ...rest] = inlineTokens('**a [b](c.md) `d` e**');
  assert.deepEqual([bold, rest.length], [{ kind: 'bold', text: 'a [b](c.md) `d` e' }, 0]);
  assert.deepEqual(inlineTokens(bold!.text), [
    { kind: 'text', text: 'a ' }, { kind: 'link', text: 'b', href: 'c.md' }, { kind: 'text', text: ' ' }, { kind: 'code', text: 'd' }, { kind: 'text', text: ' e' },
  ]);
  const about = readFileSync(new URL('../pages/about.ts', import.meta.url), 'utf8');
  assert.match(about, /case 'bold':\s*return h\('strong', null, inline\(tok\.text\)\);/);
  // Read the way the page draws them, the entries of the real changelogs show no Markdown link, code, bold or emphasis marks
  const shown = (line: string): string =>
    inlineTokens(line).map((x) => (x.kind === 'bold' || x.kind === 'em' ? shown(x.text) : x.kind === 'code' ? '' : x.text)).join('');
  for (const f of ['docs/en/changelog.md', 'docs/ja/changelog.md', 'docs/zh-CN/changelog.md']) {
    for (const e of parseChangelog(readFileSync(new URL(f, new URL('../../../', import.meta.url)), 'utf8'))) {
      for (const b of blocks(e.lines)) {
        const lines = b.kind === 'para' ? [b.text] : b.items.flatMap((it) => [it.text, ...it.children]);
        for (const l of lines) assert.doesNotMatch(shown(l), /\]\(|`|\*/, `${f} v${e.version}`);
      }
    }
  }
});

test('v3.8: *emphasis*, and bold with a star in its code; a star that belongs to no pair stays as it is', () => {
  assert.deepEqual(inlineTokens('placed *in* a cell'), [
    { kind: 'text', text: 'placed ' }, { kind: 'em', text: 'in' }, { kind: 'text', text: ' a cell' },
  ]);
  assert.deepEqual(inlineTokens('**b** *two words* `*.example.com`'), [
    { kind: 'bold', text: 'b' }, { kind: 'text', text: ' ' }, { kind: 'em', text: 'two words' }, { kind: 'text', text: ' ' }, { kind: 'code', text: '*.example.com' },
  ]);
  for (const s of ['a * b * c', 'only one *', '* a*', '']) assert.deepEqual(inlineTokens(s), s ? [{ kind: 'text', text: s }] : [], s);
  assert.deepEqual(inlineTokens('**restore `backup-*.db` first** then `x*`'), [
    { kind: 'bold', text: 'restore `backup-*.db` first' }, { kind: 'text', text: ' then ' }, { kind: 'code', text: 'x*' },
  ]);
  const about = readFileSync(new URL('../pages/about.ts', import.meta.url), 'utf8');
  assert.match(about, /case 'em':\s*return h\('em', null, inline\(tok\.text\)\);/);
});

test('the three changelogs have the same entries, the newest equal to CODE_VERSION in VERSION; the READMEs have none', () => {
  const root = new URL('../../../', import.meta.url);
  // VERSION has KEY=VALUE lines (CODE_VERSION, RELEASE_VERSION) and # comments; the changelog follows CODE_VERSION
  const version = /^CODE_VERSION=\s*(\S+)\s*$/m.exec(readFileSync(new URL('VERSION', root), 'utf8'))?.[1] ?? '';
  const read = (f: string) => parseChangelog(readFileSync(new URL(f, root), 'utf8'));
  const heads = (f: string) => read(f).map((e) => `${e.version} ${e.date}`);
  for (const f of ['docs/en/changelog.md', 'docs/ja/changelog.md', 'docs/zh-CN/changelog.md']) {
    const e = read(f);
    assert.ok(e.length > 3, `${f}: changelog entries found`);
    assert.equal(e[0]?.version, version, `${f}: newest entry`);
    assert.ok((e[0]?.lines.length ?? 0) > 0, `${f}: newest entry has text`);
    assert.deepEqual(heads(f), heads('docs/en/changelog.md'), `${f}: same entries as docs/en/changelog.md`);
    assert.ok(e.every((x) => x.lines.every((l) => !l.includes('<!--'))), `${f}: no comment shown as text`);
  }
  for (const f of ['README.md', 'README/README.ja.md', 'README/README.zh-CN.md']) {
    assert.equal(read(f).length, 0, `${f}: the changelog is in docs/<lang>/changelog.md, not in the README`);
  }
});

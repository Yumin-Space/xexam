// The Markdown subset of AI answers (v0.8): blocks, inline marks, an unclosed fence while an answer is still being written,
// links as plain text, and no HTML interpretation ("<script>" stays text). Made-up text only.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import test from 'node:test';
import { blockKey, inlineText, parseInline, parseMarkdown, sameBlocks, type Block, type ListItem } from './ai-markdown.ts';

const itemText = (it: ListItem): string => inlineText(it.c);

test('paragraphs, headings, lists, code blocks and rules', () => {
  const src = [
    '# Water cycle',
    'Water moves in a **loop**.',
    'It never stops.',
    '',
    '- evaporation',
    '- condensation',
    '* precipitation',
    '',
    '3. first',
    '4. second',
    '',
    '```text',
    'a  b',
    '  c',
    '```',
    '---',
    'End.',
  ].join('\n');
  const blocks = parseMarkdown(src);
  assert.deepEqual(blocks.map((b) => b.t), ['h', 'p', 'ul', 'ol', 'pre', 'hr', 'p']);
  const [h, p, ul, ol, pre] = blocks;
  assert.equal(h?.t === 'h' && inlineText(h.c), 'Water cycle');
  assert.ok(p?.t === 'p');
  assert.deepEqual(p.c, [{ t: 'text', v: 'Water moves in a ' }, { t: 'b', c: [{ t: 'text', v: 'loop' }] }, { t: 'text', v: '.\nIt never stops.' }]);
  assert.ok(ul?.t === 'ul');
  assert.deepEqual(ul.items.map(itemText), ['evaporation', 'condensation', 'precipitation']);
  assert.ok(ol?.t === 'ol');
  assert.equal(ol.start, 3);
  assert.deepEqual(ol.items.map(itemText), ['first', 'second']);
  assert.deepEqual(pre, { t: 'pre', v: 'a  b\n  c' });
});

test('inline: bold, emphasis, code; lone stars, snake_case and unclosed marks stay text', () => {
  assert.deepEqual(parseInline('a **b** *c* `d`'), [
    { t: 'text', v: 'a ' }, { t: 'b', c: [{ t: 'text', v: 'b' }] }, { t: 'text', v: ' ' }, { t: 'em', c: [{ t: 'text', v: 'c' }] },
    { t: 'text', v: ' ' }, { t: 'code', v: 'd' },
  ]);
  assert.deepEqual(parseInline('2 * 3 * 4'), [{ t: 'text', v: '2 * 3 * 4' }]);
  assert.deepEqual(parseInline('snake_case_name'), [{ t: 'text', v: 'snake_case_name' }]);
  assert.deepEqual(parseInline('**open'), [{ t: 'text', v: '**open' }]);
  assert.deepEqual(parseInline('`open'), [{ t: 'text', v: '`open' }]);
  assert.deepEqual(parseInline('``a ` b``'), [{ t: 'code', v: 'a ` b' }]);
  // code keeps its content literally, marks inside it are not parsed
  assert.deepEqual(parseInline('`**x**`'), [{ t: 'code', v: '**x**' }]);
});

test('an unclosed fence (an answer still being written) runs to the end', () => {
  const blocks = parseMarkdown('Look:\n```\nline 1\nline 2');
  assert.deepEqual(blocks, [{ t: 'p', c: [{ t: 'text', v: 'Look:' }] }, { t: 'pre', v: 'line 1\nline 2' }]);
  assert.deepEqual(parseMarkdown(''), []);
  assert.deepEqual(parseMarkdown('\n\n'), []);
});

test('links become plain text; HTML is never interpreted', () => {
  assert.deepEqual(parseInline('see [the notes](https://example.com/notes) here'), [{ t: 'text', v: 'see the notes (https://example.com/notes) here' }]);
  const blocks = parseMarkdown('<script>alert(1)</script>\n\n<b>bold?</b> & <i>');
  assert.deepEqual(blocks, [
    { t: 'p', c: [{ t: 'text', v: '<script>alert(1)</script>' }] },
    { t: 'p', c: [{ t: 'text', v: '<b>bold?</b> & <i>' }] },
  ]);
});

test('a list item continues on an indented line; a blank line between items keeps one list', () => {
  const blocks = parseMarkdown('- one\n  more of one\n\n- two\n\nAfter.');
  assert.equal(blocks.length, 2);
  const [ul, p] = blocks;
  assert.ok(ul?.t === 'ul');
  assert.deepEqual(ul.items.map(itemText), ['one\nmore of one', 'two']);
  assert.ok(p?.t === 'p' && inlineText(p.c) === 'After.');
  // CRLF line ends
  assert.deepEqual(parseMarkdown('a\r\n\r\nb').map((b) => b.t), ['p', 'p']);
});

const text = (v: string): Block => ({ t: 'p', c: [{ t: 'text', v }] });

test('tables: header and separator rows, alignment, missing and extra cells, pipes in code and escaped pipes', () => {
  const src = ['Compare:', '| Kind | Size |', '|:---|---:|', '| **big** | 10 |', '| small |', '| a \\| b | `x | y` | extra |', '', 'After.'].join('\n');
  const blocks = parseMarkdown(src);
  assert.deepEqual(blocks.map((b) => b.t), ['p', 'table', 'p']);
  const t = blocks[1];
  assert.ok(t?.t === 'table');
  assert.deepEqual(t.align, ['left', 'right']);
  assert.deepEqual(t.head.map(inlineText), ['Kind', 'Size']);
  assert.deepEqual(t.rows.map((r) => r.map(inlineText)), [['big', '10'], ['small', ''], ['a | b', 'x | y']]);
  assert.equal(t.rows[0]?.[0]?.[0]?.t, 'b');
  // without outer pipes, and a line break inside a cell
  const bare = parseMarkdown('A | B\n--- | ---\n1<br>2 | 3')[0];
  assert.ok(bare?.t === 'table');
  assert.deepEqual(bare.rows.map((r) => r.map(inlineText)), [['1\n2', '3']]);
});

test('a "|" or ">" in ordinary text is no table and no quote', () => {
  for (const s of ['a | b', 'a | b\nc | d', 'a | b\n---', '| only a header |', 'x > y', '>= 3 parts', '>5 parts', '| a | b |\n|---|']) {
    assert.deepEqual(parseMarkdown(s), [text(s)], s);
  }
});

test('a very long run of spaces under a line with "|" is read in no time', () => {
  const from = performance.now();
  parseMarkdown(`a|b\n${' '.repeat(100_000)}x|`);
  // (a quadratic rule needs many seconds here)
  assert.ok(performance.now() - from < 2000);
  assert.deepEqual(parseMarkdown('a | b\n  | :-- | --: |  \n1 | 2').map((b) => b.t), ['table']);
});

test('quotes hold blocks of their own; HTML in a quote or a cell stays text', () => {
  assert.deepEqual(parseMarkdown('> Note:\n> - one\n>\n> end\n\nAfter'), [
    { t: 'quote', c: [text('Note:'), { t: 'ul', items: [{ c: [{ t: 'text', v: 'one' }] }] }, text('end')] }, text('After'),
  ]);
  assert.deepEqual(parseMarkdown('> <img src=x onerror=1>'), [{ t: 'quote', c: [text('<img src=x onerror=1>')] }]);
  const t = parseMarkdown('| a |\n|---|\n| <b>x</b> |')[0];
  assert.ok(t?.t === 'table' && inlineText(t.rows[0]?.[0] ?? []) === '<b>x</b>');
});

test('bold italic', () => {
  assert.deepEqual(parseInline('***x*** y'), [{ t: 'b', c: [{ t: 'em', c: [{ t: 'text', v: 'x' }] }] }, { t: 'text', v: ' y' }]);
  assert.deepEqual(parseInline('**a *b***'), [{ t: 'b', c: [{ t: 'text', v: 'a ' }, { t: 'em', c: [{ t: 'text', v: 'b' }] }] }]);
  assert.deepEqual(parseInline('***open'), [{ t: 'text', v: '***open' }]);
});

test('a code block, a list and a paragraph indented under a list item stay in that item', () => {
  const src = ['1. Install:', '', '    ```js', '    # x', '      y', '    ```', '2. Check', '   - one', '     - deep', '   - two', '', '   More.', '', 'After.'].join('\n');
  const blocks = parseMarkdown(src);
  assert.deepEqual(blocks.map((b) => b.t), ['ol', 'p']);
  const ol = blocks[0];
  assert.ok(ol?.t === 'ol');
  assert.deepEqual(ol.items.map(itemText), ['Install:', 'Check']);
  assert.deepEqual(ol.items[0]?.sub, [{ t: 'pre', v: '# x\n  y' }]);
  const [ul, p] = ol.items[1]?.sub ?? [];
  assert.ok(ul?.t === 'ul');
  assert.deepEqual(ul.items.map(itemText), ['one', 'two']);
  assert.equal(ul.items[0]?.sub?.[0]?.t, 'ul');
  assert.deepEqual(p, text('More.'));
  // a code block at the left edge ends the list; the numbers go on
  assert.deepEqual(parseMarkdown('1. a\n```\nx\n```\n2. b').map((b) => (b.t === 'ol' ? b.start : b.t)), [1, 'pre', 2]);
});

test('a fence is closed only by the same characters, at least as many; "```x```" on one line is code', () => {
  assert.deepEqual(parseMarkdown('````md\n```js\na\n```\n````\nend'), [{ t: 'pre', v: '```js\na\n```' }, text('end')]);
  assert.deepEqual(parseMarkdown('~~~\n```\n~~~'), [{ t: 'pre', v: '```' }]);
  assert.deepEqual(parseMarkdown('```x``` y'), [{ t: 'p', c: [{ t: 'code', v: 'x' }, { t: 'text', v: ' y' }] }]);
});

test('deep nesting and a text full of "[" are read in one go', () => {
  const deep = parseMarkdown(`${'> '.repeat(200)}x`);
  assert.ok(JSON.stringify(deep).length < 2000);
  const many = '['.repeat(64_000);
  assert.deepEqual(parseInline(many), [{ t: 'text', v: many }]);
});

test('a growing answer: the kept blocks and the new ones are the whole answer, at every length', () => {
  const src = [
    '# Title', 'Some **bold** text', 'and more.', '', '- one', '  - under', '- two', '', '  ```', '  code', '  ```', '', '| A | B |', '|---|---|',
    '| 1 | `a | b` |', '| 2 |', '', '> quote', '> - x', '', '````', '```', '````', '1. a', '', '   b', '2. ***c***', '---', 'End [x](y).',
  ].join('\n');
  let shown: Block[] = [];
  let keys: string[] = [];
  let kept = 0;
  for (let n = 1; n <= src.length; n++) {
    const next = parseMarkdown(src.slice(0, n));
    const nextKeys = next.map(blockKey);
    const same = sameBlocks(keys, nextKeys);
    shown = [...shown.slice(0, same), ...next.slice(same)];
    keys = nextKeys;
    kept = Math.max(kept, same);
    assert.deepEqual(shown, next, `after ${n} characters`);
  }
  assert.ok(kept >= 7, 'finished blocks are kept');
  assert.equal(sameBlocks(['a', 'b'], ['a']), 1);
});

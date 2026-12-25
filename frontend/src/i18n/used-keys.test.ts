// Every text of the catalogs is used: a key must stand as a literal in the source ('home.start'), be the `_one` form of a key that
// does, or belong to a family whose keys are put together at run time (the list below). A key nobody uses is deleted, not kept.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SRC = new URL('../', import.meta.url);
const CATALOG = 'i18n/catalog/';

/** Families of keys built at run time, with the place that builds them */
const AT_RUN_TIME: ReadonlyArray<readonly [RegExp, string]> = [
  [/^act\.(a|reason|col|group)\./, 'components/activity-log.ts'],
  [/^act\.(k|kv|v|data|page)\./, 'i18n/activity-detail.ts'],
  [/^ai\.err\./, 'i18n/errors.ts (the codes of ai-service)'],
  [/^ai\.feature\./, 'domain/ai-features.ts'],
  [/^ai\.set\.slot\.(default|chat|hint|explain|summary|assess|generate|import)$/, 'pages/ai-settings/models.ts'],
  [/^ai\.set\.short\./, 'pages/ai-settings/usage.ts'],
  [/^ai\.set\.usage\.purpose\./, 'pages/ai-settings/usage.ts'],
  [/^ai\.set\.uc\.(model|purpose)\.(calls|tokens)$/, 'components/usage-charts.ts'],
  [/^ai\.set\.gen\.(source|state|phase|d\.mode)\./, 'domain/gen-jobs.ts'],
  [/^aigen\.badge\.tipFile(Material)?NoAuthor$/, 'domain/ai-gen.ts'],
  [/^banks\.fig\./, 'pages/banks.ts'],
  [/^banks\.guide\.aiStep\d$/, 'pages/banks.ts'],
  [/^guide\.install\.ios(Safari|Chrome)\.\d$/, 'components/guide.ts'],
  [/^guide\.denied\.(ios|androidApp|android|desktop)\.\d$/, 'components/guide.ts'],
  [/^home\.ago\./, 'pages/study.ts'],
  [/^quiz\.chip\./, 'pages/quiz.ts'],
  [/^settings\.notify\.state\./, 'pages/settings.ts'],
  [/^users\.geo\.(map|code)\./, 'pages/users.ts, i18n/errors.ts'],
  [/^users\.kinds\.(remind|bank|grant|version|test)$/, 'pages/users.ts'],
  [/^users\.signinInfo\.(on|off)\.ask\.(title|body|ok)$/, 'pages/users.ts'],
  [/^users\.sort\./, 'pages/users.ts'],
];

const files = readdirSync(fileURLToPath(SRC), { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/'));
const catalogs = files.filter((f) => f.startsWith(CATALOG) && f.endsWith('.ts'));
const code = files.filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.startsWith(CATALOG));

const keys: string[] = [];
for (const f of catalogs) {
  const mod = (await import(new URL(f, SRC).href)) as { default: { en: Record<string, string> } };
  keys.push(...Object.keys(mod.default.en));
}
const literals = new Set<string>();
for (const f of code) {
  for (const m of readFileSync(new URL(f, SRC), 'utf8').matchAll(/(['"`])([A-Za-z][\w.]*)\1/g)) literals.add(m[2] as string);
}

test('every text is used by the code', () => {
  assert.ok(keys.length > 2000 && code.length > 100, `${keys.length} keys, ${code.length} files`);
  const unused = keys.filter((key) => {
    const base = key.replace(/_one$/, '');
    return !literals.has(base) && !AT_RUN_TIME.some(([family]) => family.test(base));
  });
  assert.deepEqual(unused, [], 'delete these keys in all three languages, or add the family they are built from to AT_RUN_TIME');
});

test('the list of run-time families has no leftover', () => {
  const idle = AT_RUN_TIME.filter(([family]) => !keys.some((key) => family.test(key) && !literals.has(key)));
  assert.deepEqual(idle.map(([family]) => String(family)), []);
});

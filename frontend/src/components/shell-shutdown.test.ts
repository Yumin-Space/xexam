// v3.8: Enter must not stop the program for everybody: the question about it starts at the way back.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { FakeEl, fire, installFakeDom, page } from '../utils/fake-dom.ts';

registerHooks({
  load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)),
});
installFakeDom();
const G = globalThis as unknown as Record<string, unknown>;
G.matchMedia = () => ({ matches: false, addEventListener: () => {} });
G.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const create = page.createElement.bind(page);
page.createElement = (tag: string): FakeEl => {
  const el = create(tag);
  return tag === 'dialog' ? Object.assign(el, { showModal: () => el.setAttribute('open', '') }) : el;
};
const { footer } = await import('./shell.ts');
const { S } = await import('../state/store.ts');
const { t } = await import('../i18n/index.ts');

test('the question about shutting down starts at Keep running', () => {
  S.info = { ...S.info, canShutdown: true };
  S.user = { id: 1, username: 'sam', role: 'admin' } as NonNullable<typeof S.user>;
  const foot = footer() as unknown as FakeEl;
  page.body.append(foot);
  const btn = foot.querySelectorAll('button').find((b) => b.textContent === t('footer.shutdown'));
  assert.ok(btn);
  fire(btn, 'click');
  assert.ok(page.querySelector('dialog'));
  assert.equal(page.activeElement.textContent, t('shutdown.cancel'));
});

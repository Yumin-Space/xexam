// v3.8: when an open page loads the new version of the app by itself, when it only offers it, and when it does nothing.
import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { installFakeDom, page } from '../utils/fake-dom.ts';

installFakeDom();
/** What the browser tells the window */
const winOn = new Map<string, Array<() => void>>();
const G = globalThis as unknown as Record<string, unknown>;
G.addEventListener = (type: string, fn: () => void) => void winOn.set(type, [...(winOn.get(type) ?? []), fn]);
const win = (type: string): void => winOn.get(type)?.forEach((fn) => fn());
const mem = new Map<string, string>();
const storage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
};
let storageWorks = true;
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
Object.defineProperty(globalThis, 'sessionStorage', { get: () => { if (!storageWorks) throw new Error('blocked'); return storage; }, configurable: true });
let reloads = 0;
(G.location as Record<string, unknown>).reload = () => { reloads += 1; };
const html = (name: string): string => `<html><head><script src="/assets/boot-AbC_1-23.js"></script><script type="module" crossorigin src="/assets/${name}.js"></script></head></html>`;
let served = html('index-OLD');
let reads = 0;
/** Something that happens while index.html is on its way */
let meanwhile: (() => void) | null = null;
G.fetch = (url: string) => {
  assert.equal(url, '/index.html');
  reads += 1;
  meanwhile?.();
  return Promise.resolve(new Response(served, { status: 200 }));
};
page.body.append(Object.assign(page.createElement('script'), { outerHTML: '<script type="module" crossorigin="" src="/assets/index-OLD.js"></script>' }));
const script = page.querySelectorAll('script')[0]!;
script.setAttribute('type', 'module');
script.setAttribute('src', '/assets/index-OLD.js');

const { checkAppUpdate, closeUpdateOffer, entryScript, holdReload, installAppUpdate, noteServerVersion, updateOffered, updateStep } = await import('./app-update.ts');
const { S } = await import('./store.ts');
let draws = 0;
let busy = false;
installAppUpdate(() => { draws += 1; });
holdReload(() => busy);
const settle = (): Promise<void> => new Promise((done) => { setTimeout(done, 10); });
/** The person leaves the page and is back; the clock goes on, so a touch before it is older */
const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;
after(() => { Date.now = realNow; });
const comeBack = (): void => {
  win('blur');
  ahead += 120_000;
  win('focus');
};

beforeEach(() => {
  mem.clear();
  meanwhile = null;
  closeUpdateOffer();
  comeBack();
  Object.assign(S, { phase: 'ready', authView: null, navOpen: false, route: { name: 'home' }, result: null });
  served = html('index-NEW');
  storageWorks = true;
  busy = false;
  reloads = draws = reads = 0;
});

test('entryScript: the entry of a built page only', () => {
  assert.equal(entryScript(html('index-qswb-Tr_k')), '/assets/index-qswb-Tr_k.js');
  assert.equal(entryScript('<script type="module" src="/src/main.ts"></script>'), null, 'the dev server');
  assert.equal(entryScript('<html><script src="/assets/index-A.js"></script></html>'), null);
  assert.equal(entryScript('<html>Sign in</html>'), null);
  assert.equal(entryScript('<script type="module" src="https://elsewhere.example/assets/index-A.js"></script>'), null);
});

test('updateStep: a reload by itself only when the person just came back to a plain page', () => {
  const plain = { route: 'home', busy: false, inUse: false } as const;
  const step = (cause: 'back' | 'needed' | 'seen', page: object = {}, tried: string | null = null): string => updateStep('a', 'b', tried, cause, { ...plain, ...page });
  assert.equal(updateStep('a', 'a', null, 'back', plain), 'none');
  assert.equal(updateStep('a', null, null, 'back', plain), 'none');
  assert.equal(updateStep(null, 'b', null, 'back', plain), 'none');
  assert.equal(step('back'), 'reload');
  assert.equal(step('seen'), 'offer');
  assert.equal(step('back', { inUse: true }), 'offer');
  assert.equal(step('back', { busy: true }), 'offer');
  for (const route of ['quiz', 'result', 'ai', 'banks', 'study', 'users', 'profile', 'aiSettings']) assert.equal(step('back', { route }), 'offer', route);
  // asked for: any page but a quiz or a result, and nothing half done
  assert.equal(step('needed', { route: 'aiSettings', inUse: true }), 'reload');
  assert.equal(step('needed', { route: 'quiz' }), 'offer');
  assert.equal(step('needed', { busy: true }), 'offer');
  assert.equal(step('needed', {}, 'b'), 'offer', 'once per new script');
});

test('coming back reloads once per new script; after that the page offers it', async () => {
  await checkAppUpdate('back');
  assert.equal(reloads, 1);
  assert.equal(updateOffered(), false);
  // the reload brought the old script again (a cache in between)
  await checkAppUpdate('back');
  assert.equal(reloads, 1);
  assert.equal(updateOffered(), true);
  assert.equal(draws, 1);
});

test('no reload without a storage that remembers it, while something is running, in an open dialog, or over typed text', async () => {
  storageWorks = false;
  await checkAppUpdate('back');
  assert.equal(reloads, 0);
  storageWorks = true;
  busy = true;
  await checkAppUpdate('back');
  assert.equal(reloads, 0);
  busy = false;
  const dialog = page.createElement('dialog');
  dialog.setAttribute('open', '');
  page.body.append(dialog);
  await checkAppUpdate('needed');
  dialog.remove();
  assert.equal(reloads, 0);
  const field = page.createElement('textarea');
  field.value = 'half a sentence';
  page.body.append(field);
  await checkAppUpdate('back');
  assert.equal(reloads, 0);
  field.value = '';
  await checkAppUpdate('back');
  field.remove();
  assert.equal(reloads, 1);
});

test('never over a quiz: the line comes after it', async () => {
  S.route = { name: 'quiz' };
  await checkAppUpdate('back');
  assert.equal(reloads, 0);
  assert.equal(updateOffered(), false);
  S.route = { name: 'records' };
  assert.equal(updateOffered(), true);
});

test('the version of the server only tells when to look; a server upgraded alone changes nothing but the version shown', async () => {
  S.info = { ...S.info, version: '3.7' };
  noteServerVersion('3.7', false);
  noteServerVersion(undefined, false);
  assert.equal(reads, 0);
  served = html('index-OLD');
  noteServerVersion('3.8', false);
  await settle();
  assert.equal(reads, 1);
  assert.equal(updateOffered(), false);
  assert.equal(S.info.version, '3.8');
  // not again at once
  noteServerVersion('3.8', false);
  assert.equal(reads, 1);
});

test('a touch after coming back stops the reload, also one that is faster than the answer about the session', async () => {
  S.route = { name: 'records' };
  win('pointerdown');
  noteServerVersion('3.8', true);
  await settle();
  assert.equal(reloads, 0);
  assert.equal(updateOffered(), true);
  // the next return, with nothing touched
  comeBack();
  noteServerVersion('3.8', true);
  await settle();
  assert.equal(reloads, 1);
});

test('no reload under somebody who came back a while ago: the network returned, or the answer was slow', async () => {
  ahead += 11_000;
  noteServerVersion('3.8', true);
  await settle();
  assert.equal(reloads, 0);
  assert.equal(updateOffered(), true);
});

test('a closed line stays closed until the person comes back', async () => {
  await checkAppUpdate('seen');
  assert.equal(updateOffered(), true);
  closeUpdateOffer();
  ahead += 120_000;
  // the regular check, a page change, the network that returns
  noteServerVersion('3.8', false);
  noteServerVersion('3.8', true);
  await settle();
  assert.equal(updateOffered(), false);
  assert.equal(reads, 1);
  S.route = { name: 'study' };
  comeBack();
  noteServerVersion('3.8', true);
  await settle();
  assert.equal(updateOffered(), true);
  // closed while a check runs
  closeUpdateOffer();
  comeBack();
  meanwhile = closeUpdateOffer;
  noteServerVersion('3.8', true);
  await settle();
  assert.equal(updateOffered(), false);
});

test('the tapped notification counts also while another check runs', async () => {
  S.route = { name: 'about' };
  win('pointerdown');
  meanwhile = () => void checkAppUpdate('needed');
  await checkAppUpdate('back');
  assert.equal(reads, 1);
  assert.equal(reloads, 1);
});

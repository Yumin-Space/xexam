// User management: what is in memory is also shown. A list or notification data that arrives without a redraw is drawn at the next
// chance, and an unchanged answer draws nothing. Made-up accounts only.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, mock, test } from 'node:test';
import type { UserRow } from '../types/api.ts';
import { type FakeEl, fire, installFakeDom, page } from '../utils/fake-dom.ts';

const fake = {
  disabled: false,
  plane: 'none',
  renders: 0,
  /** Waits before the list answers (set by a test) */
  slow: null as Promise<void> | null,
  slowPush: null as Promise<void> | null,
  users: async (): Promise<unknown> => {
    const answer = { users: [row(1, 'admin'), row(2, 'user'), row(3, 'user', fake.disabled)], aiAvailable: false, signinInfo: false, geoSource: 'cloudflare', aiServiceUp: false };
    await fake.slow;
    return answer;
  },
  push: async (): Promise<unknown> => {
    const answer = { enabled: true, required: false, users: [], mark: fake.plane };
    await fake.slowPush;
    return answer;
  },
  render: (): void => {},
};
const row = (id: number, role: string, disabled = false): UserRow => ({
  id, username: `user${id}@example.com`, displayName: null, role, disabled, createdAt: '2026-01-01 10:00', lastLoginAt: null, lastActiveAt: null,
  mustChangePassword: false, records: 0, banks: [], newBanks: false, canManageBanks: false, canDownloadBanks: false, ai: false, ownedBanks: [],
  lock: null, devices: 0,
} as unknown as UserRow);

(globalThis as Record<string, unknown>).__fake = fake;
const none = (...names: string[]): string => names.map((n) => `export const ${n} = async () => ({});`).join('\n');
const STUBS: Record<string, string> = {
  '/api/users.ts': `export const fetchUsers = () => __fake.users(); export const fetchPushUsers = () => __fake.push();
    ${none('clearSigninInfo', 'createUser', 'deleteUser', 'resetUserPassword', 'setGeoSource', 'setPushSettings', 'setSigninInfo', 'unlockUser', 'updateUser')}`,
  '/api/geo.ts': none('deleteGeo', 'enableGeo', 'fetchGeo', 'saveGeo', 'testGeo'),
  '/api/bank.ts': 'export const fetchBanks = async () => [];',
  '/api/devices.ts': none('fetchUserDevices', 'signOutUserDevice'),
  '/state/actions.ts': `export const render = () => __fake.render(); export const navigate = () => {}; export const onRouteChange = () => {};
    export const onSignedIn = () => {}; ${none('refreshAi', 'refreshLibrary')}`,
  '/state/app-back.ts': 'export const goHash = () => {}; export const noteUrl = () => {};',
  '/state/push.ts': 'export const notePushSwitches = () => {}; export const pushFeatureOn = () => true;',
  '/components/shell.ts': `import { h } from '../utils/dom.ts';
    export const ICONS = {}; export const icon = () => h('span'); export const roleName = (r) => r;`,
  '/utils/dialog.ts': `export const ask = async () => false; export const dialogTitleId = () => 'dlg';
    export const formDialog = async () => false;`,
  '/utils/toast.ts': 'export const toast = () => {};',
};
registerHooks({
  load: (url, ctx, next) => {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    const hit = Object.keys(STUBS).find((k) => url.endsWith(k));
    return hit ? { format: 'module', source: STUBS[hit], shortCircuit: true } : next(url, ctx);
  },
});
installFakeDom();
(globalThis as unknown as { location: { hash: string } }).location.hash = '#/users';
mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { S } = await import('../state/store.ts');
const { renderUsers } = await import('./users.ts');
Object.assign(S, { route: { name: 'users' }, phase: 'ready', authView: null, user: { id: 1, role: 'admin', username: 'user1@example.com' } });
fake.render = () => {
  fake.renders += 1;
  page.body.replaceChildren(renderUsers() as unknown as FakeEl);
};

const settle = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
const go = async (ms: number): Promise<void> => {
  mock.timers.tick(ms);
  await settle();
};
const isOff = (id: number): boolean => page.getElementById(`us-name-${id}`)?.closest('li')?.classList.contains('off') === true;
const gate = (): { p: Promise<void>; open: () => void } => {
  let open = (): void => {};
  const p = new Promise<void>((r) => { open = r; });
  return { p, open };
};
const POLL_MS = 30_000;

beforeEach(async () => {
  Object.assign(fake, { disabled: false, plane: 'none', slow: null, slowPush: null });
  fake.render();
  await settle();
  await go(POLL_MS);
  fake.renders = 0;
});

test('the poll draws nothing while the answers stay the same, and once when the list changed', async () => {
  await go(POLL_MS);
  assert.equal(fake.renders, 0);
  fake.disabled = true;
  await go(POLL_MS);
  assert.deepEqual([fake.renders, isOff(3)], [1, true]);
});

test('the bank dialog gave up waiting for the list: the late answer is shown', async () => {
  const late = gate();
  fake.slow = late.p;
  fake.disabled = true;
  fire(page.getElementById('us-banks-3') as FakeEl, 'click');
  await settle();
  await go(8000); // the dialog opens with the data in memory and is cancelled
  fake.slow = null;
  assert.equal(isOff(3), false);
  late.open();
  await settle();
  assert.equal(isOff(3), true);
});

test('notification data read next to a list that was overtaken is still drawn', async () => {
  const list = gate();
  const push = gate();
  Object.assign(fake, { slow: list.p, slowPush: push.p, plane: 'changed' });
  mock.timers.tick(POLL_MS); // reads both
  await settle();
  fake.slow = null;
  fire(page.getElementById('us-banks-2') as FakeEl, 'click'); // reads the list itself: the poll's one is out of date
  await settle();
  fake.renders = 0;
  list.open();
  await settle();
  assert.equal(fake.renders, 0);
  push.open();
  await settle();
  assert.equal(fake.renders, 1);
});

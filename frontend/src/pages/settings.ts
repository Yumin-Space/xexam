// Settings page: theme, interface language, default question language, auto-advance, reset to defaults. (v2.6: the account,
// the username and "Change password" moved to the Profile page, pages/profile.ts.)
// v1.0: "Change password" is one collapsed 44 px row that opens the three fields in place (ST-1); the theme is a segmented
// control (icon + short label) under PHONE and the preview cards otherwise (ST-2); the page lead is an (i) tip and the
// descriptions that only repeat their heading are gone (ST-3); "Saved" (check icon + text) appears next to the section that
// changed for 2 s, the heading status stays for screen readers (ST-4). v1.1 (A-OWNER-21): the AI chat mode moved to AI settings >
// AI+ users (one free-mode switch per administrator row).
// Every change goes through updateSettings(): applied at once (optimistic), saved on the server (Xexam's data directory),
// and rolled back with a toast when saving fails. The page is redrawn where it stands; the focused control keeps the focus.
// v3.1: three sections after "Answering": Notifications (the account switch, this device's state, Enable and Test), Install as an
// app (phones and tablets only) and Signed-in devices (the list of components/device-list.ts and "Sign out all other devices").
// The browser side (permission, subscription, install prompt) is state/push.ts; what each state allows is domain/push-env.ts.
import '../styles/settings.css';
import { fetchDevices, signOutDevice, signOutOtherDevices } from '../api/devices.ts';
import { deviceList } from '../components/device-list.ts';
import { pageHead } from '../components/common.ts';
import { miniIcon } from '../components/mini-icons.ts';
import { infoTip } from '../components/tooltip.ts';
import { signOutTargets } from '../domain/devices.ts';
import { devicePushState, installView, notifyActions } from '../domain/push-env.ts';
import { localeTag, t, tn, uiLang, type MsgKey } from '../i18n/index.ts';
import { UI_LANGS } from '../i18n/define.ts';
import { errorText } from '../i18n/errors.ts';
import { navigate, onRouteChange, onSignedIn, redrawInPlace, redrawOnChange, render } from '../state/actions.ts';
import { resetSettings, updateSettings } from '../state/preferences.ts';
import { enablePush, onPushChange, promptInstall, pushFeatureOn, pushReady, pushRequired, pushView, reconfirmPush, reopenGuide, sendTestPush } from '../state/push.ts';
import { DEFAULT_SETTINGS } from '../state/settings-cache.ts';
import { S } from '../state/store.ts';
import type { Device, DevicesResponse, QuestionLang, Settings, Theme, UiLang } from '../types/api.ts';
import { ask } from '../utils/dialog.ts';
import { h, type Child } from '../utils/dom.ts';
import { toast } from '../utils/toast.ts';

const THEMES: readonly Theme[] = ['system', 'light', 'dark'];
/** The segmented control (PHONE): light, dark, then "follow the system"; the icon and the short name of each */
const THEME_SEG: ReadonlyArray<{ theme: Theme; icon: 'sun' | 'moon' | 'auto'; name: MsgKey }> = [
  { theme: 'light', icon: 'sun', name: 'settings.theme.light' },
  { theme: 'dark', icon: 'moon', name: 'settings.theme.dark' },
  { theme: 'system', icon: 'auto', name: 'settings.theme.systemShort' },
];
/** The sections that can show "Saved" next to their heading */
type SavedSection = 'appearance' | 'language' | 'text' | 'answering' | 'notify';

const THEME_NAME: Record<Theme, MsgKey> = {
  system: 'settings.theme.system',
  light: 'settings.theme.light',
  dark: 'settings.theme.dark',
};
const THEME_DESC: Record<Theme, MsgKey> = {
  system: 'settings.theme.system.desc',
  light: 'settings.theme.light.desc',
  dark: 'settings.theme.dark.desc',
};
/** Each language's own name (the same in every UI language; the cards show nothing else, see settings.css) */
const LANG_NATIVE: Record<UiLang, MsgKey> = {
  en: 'settings.lang.native.en',
  zh: 'settings.lang.native.zh',
  ja: 'settings.lang.native.ja',
};

// ---------------------------------------------------------------- page-local state

/** Saves still waiting for the server */
let pending = 0;
/** "Saved" is shown for a moment after the last save succeeded, next to the section that changed (ST-4) */
let savedShown = false;
let savedSection: SavedSection | null = null;
let savedTimer: number | undefined;
/** The "Saved" slot of each section of the current render (updated in place, without a redraw) */
let sectionStatus: Partial<Record<SavedSection, HTMLElement>> = {};
/** How long "Saved" stays next to its section */
const SAVED_MS = 2000;
let resetting = false;
/** The status text of the current render (updated in place, without a redraw) */
let statusEl: HTMLElement | null = null;
/** One live region that outlives every render, so a change of the device state is announced (a node inserted together with its text often is not) */
const devLive: HTMLElement = h('span', { class: 'sr-only', role: 'status' });
/** A control to focus after the next render instead of the one that had the focus */
let forceFocus: string | null = null;

// v3.1: notifications and devices (page-local; the devices are read when the page opens and kept until it is left)
/** Enable is running (the permission prompt and the subscription) */
let enabling = false;
/** A test notification is being sent */
let testing = false;
const dev = { data: null as DevicesResponse | null, loading: false, error: null as string | null, busyId: null as number | null, othersBusy: false, gen: 0 };

function forgetDevices(): void {
  dev.gen += 1;
  Object.assign(dev, { data: null, loading: false, error: null, busyId: null, othersBusy: false });
}
onRouteChange((from, to) => {
  if (from.name === 'settings' && to.name !== 'settings') forgetDevices();
});
onSignedIn(forgetDevices);
// The browser side changed (permission, subscription, install prompt, the server key): redraw the notification state
onPushChange(() => {
  if (S.route.name === 'settings') render();
});

/** Drops the cached device list and reads it again (a no-op away from Settings) */
function refreshDevices(): void {
  if (S.route.name !== 'settings') return;
  dev.gen += 1;
  dev.data = null;
  dev.loading = false;
  loadDevices();
  render();
}

/** Reads the device list (the page shows "Loading" meanwhile; a failure shows the reason and a retry button) */
function loadDevices(): void {
  if (dev.loading) return;
  const gen = dev.gen;
  dev.loading = true;
  dev.error = null;
  fetchDevices().then((r) => {
    if (gen === dev.gen) dev.data = r;
  }).catch((e: unknown) => {
    if (gen === dev.gen) dev.error = errorText(e);
  }).finally(() => {
    if (gen !== dev.gen) return;
    dev.loading = false;
    if (S.route.name === 'settings') render();
  });
}

const statusText = (): string => (pending > 0 ? t('common.saving') : savedShown ? t('common.saved') : '');

function showStatus(): void {
  if (statusEl) statusEl.textContent = statusText();
  for (const [key, el] of Object.entries(sectionStatus) as Array<[SavedSection, HTMLElement]>) {
    el.replaceChildren(...(savedShown && savedSection === key ? [miniIcon('check', 'saved-ic'), t('common.saved')] : []));
  }
}

/** The section a changed setting belongs to */
function sectionOf(patch: Partial<Settings>): SavedSection {
  return 'theme' in patch ? 'appearance' : 'uiLang' in patch || 'questionLang' in patch ? 'language' : 'handMode' in patch ? 'text' : 'push' in patch ? 'notify' : 'answering';
}

/** The data-focus key of the focused control, so it gets the focus back after the page is redrawn */
function focusedKey(): string | null {
  const a = document.activeElement;
  return a instanceof HTMLElement ? a.dataset.focus ?? null : null;
}

function restoreFocus(root: HTMLElement, key: string | null): void {
  if (!key) return;
  queueMicrotask(() => {
    if (!root.isConnected) return;
    const el = root.querySelector<HTMLElement>(`[data-focus="${key}"]`);
    if (el && !(el instanceof HTMLButtonElement && el.disabled)) el.focus({ preventScroll: true });
  });
}

const atDefaults = (s: Settings): boolean =>
  s.theme === DEFAULT_SETTINGS.theme && s.uiLang === DEFAULT_SETTINGS.uiLang && s.autoAdvance === DEFAULT_SETTINGS.autoAdvance
  && s.answerFx === DEFAULT_SETTINGS.answerFx && s.handMode === DEFAULT_SETTINGS.handMode;

// ---------------------------------------------------------------- actions

async function save(patch: Partial<Settings>): Promise<void> {
  pending += 1;
  savedShown = false;
  window.clearTimeout(savedTimer);
  let ok = false;
  try {
    await updateSettings(patch, redrawOnChange()); // at once (optimistic), and again when the server answers something else
    ok = true;
  } catch (e) {
    toast(t('act.settings.saveFailed', { reason: errorText(e) }), 6000);
  } finally {
    pending -= 1;
  }
  if (ok && patch.push !== undefined) {
    // The server's per-device "notifications" flag depends on the account switch: re-read the list; a switch turned on
    // re-confirms the subscription so this device does not stay at "not enabled yet"
    refreshDevices();
    if (patch.push) void reconfirmPush().then(refreshDevices, () => undefined);
  }
  if (ok && pending === 0) {
    savedShown = true;
    savedSection = sectionOf(patch);
    savedTimer = window.setTimeout(() => {
      savedShown = false;
      showStatus();
    }, SAVED_MS);
  }
  showStatus();
}

/** Enable on this device. WebKit grants the permission prompt only inside the tap, so `enablePush()` is the FIRST call here */
function enableHere(): void {
  if (enabling) return;
  const done = enablePush();
  enabling = true;
  render();
  done.then(refreshDevices, () => undefined);
  done.catch((e: unknown) => {
    toast(t('settings.notify.enableFailed', { reason: errorText(e) }), 6000);
  }).finally(() => {
    enabling = false;
    forceFocus = 'set-push-test';
    if (S.route.name === 'settings') render();
  });
}

async function testHere(): Promise<void> {
  if (testing) return;
  testing = true;
  render();
  try {
    const r = await sendTestPush();
    const sep = uiLang() === 'en' ? ' ' : '';
    const note = r.courier ? '' : sep + t(S.user?.role === 'admin' ? 'settings.notify.noCourier.admin' : 'settings.notify.noCourier.user');
    toast(t('settings.notify.testSent') + note, 6000);
  } catch (e) {
    toast(t('settings.notify.testFailed', { reason: errorText(e) }), 6000);
  } finally {
    testing = false;
    forceFocus = 'set-push-test';
    if (S.route.name === 'settings') render();
  }
}

/** Sign out (or stop) one of the person's own devices; the list is read again from the answer */
async function signOutOne(d: Device): Promise<void> {
  if (dev.busyId != null) return;
  const stop = d.state === 'expired';
  dev.busyId = d.id;
  render();
  try {
    dev.data = await signOutDevice(d.id);
    toast(t(stop ? 'devices.stop.done' : 'devices.signOut.done'));
  } catch (e) {
    toast(t('devices.signOut.failed', { reason: errorText(e) }), 6000);
    // The device may be gone already: read the list again
    dev.data = null;
    loadDevices();
  } finally {
    dev.busyId = null;
  }
  forceFocus = 'set-devlist';
  if (S.route.name === 'settings') render();
}

async function signOutOthers(): Promise<void> {
  if (dev.othersBusy || !dev.data) return;
  const yes = await ask({
    title: t('settings.devices.othersOut.confirmTitle'),
    body: t('settings.devices.othersOut.confirmBody'),
    ok: t('devices.signOut.ok'),
    cancel: t('common.cancel'),
    danger: true,
  });
  if (!yes || dev.othersBusy || !dev.data) return;
  const before = signOutTargets(dev.data.devices).length;
  dev.othersBusy = true;
  render();
  try {
    const r = await signOutOtherDevices();
    dev.data = r;
    toast(tn('settings.devices.othersOut.done', r.count ?? before));
  } catch (e) {
    toast(t('devices.signOut.failed', { reason: errorText(e) }), 6000);
    dev.data = null;
    loadDevices();
  } finally {
    dev.othersBusy = false;
  }
  forceFocus = 'set-devlist';
  if (S.route.name === 'settings') render();
}

async function reset(): Promise<void> {
  if (resetting) return;
  const yes = await ask({
    title: t('settings.reset.confirmTitle'),
    body: t('settings.reset.confirmBody', {
      theme: t(THEME_NAME[DEFAULT_SETTINGS.theme]),
      text: t(DEFAULT_SETTINGS.handMode ? 'settings.text.hand' : 'settings.text.normal'),
      lang: t(LANG_NATIVE[DEFAULT_SETTINGS.uiLang]),
      auto: t(DEFAULT_SETTINGS.autoAdvance ? 'settings.on' : 'settings.off'),
      fx: t(DEFAULT_SETTINGS.answerFx ? 'settings.on' : 'settings.off'),
    }),
    ok: t('settings.reset.ok'),
    cancel: t('common.cancel'),
  });
  if (!yes || resetting) return;
  resetting = true;
  render();
  let ok = false;
  try {
    await resetSettings(redrawInPlace);
    ok = true;
  } catch (e) {
    toast(t('settings.reset.failed', { reason: errorText(e) }), 6000);
  } finally {
    resetting = false;
  }
  // After a reset the button is disabled (everything is at its defaults): move the focus to the sentence that says so
  if (S.route.name === 'settings') forceFocus = ok ? 'set-reset-note' : 'set-reset';
  render();
  if (ok) toast(t('settings.reset.done'));
}

// ---------------------------------------------------------------- building blocks

/** A section heading with its "Saved" slot to the right (ST-4; `key` = the sections a setting can change) */
function sectionHead(id: string, title: string, key?: SavedSection): HTMLElement {
  let slot: HTMLElement | null = null;
  if (key) {
    slot = h('span', { class: 'saved-note', role: 'status', 'aria-live': 'polite' });
    sectionStatus[key] = slot;
  }
  return h('div', { class: 'set-sechead' }, h('h2', { id }, title), slot);
}

/** A section; `desc` null = no description line (ST-3: one that only repeats the heading goes) */
function section(id: string, title: string, desc: string | null, key: SavedSection | undefined, ...body: Child[]): HTMLElement {
  return h('section', { class: 'panel set-sec', 'aria-labelledby': id },
    sectionHead(id, title, key),
    desc ? h('p', { class: 'set-desc' }, desc) : null,
    body);
}

interface CardOptions {
  focus: string;
  pressed: boolean;
  isDefault: boolean;
  name: HTMLElement;
  /** A line under the name (theme cards); language cards have none */
  desc?: string;
  /** Theme cards: the preview drawn above (or, on narrow screens, beside) the name */
  preview?: HTMLElement;
  onPick: () => void;
}

/** One selectable card (a toggle button; exactly one card of a group is pressed) */
function card(o: CardOptions): HTMLElement {
  return h('button', {
    class: 'set-card' + (o.preview ? ' themed' : ''), type: 'button', 'aria-pressed': String(o.pressed), 'data-focus': o.focus, onclick: o.onPick,
  },
  o.preview ?? null,
  h('span', { class: 'set-card-name' },
    h('span', { class: 'set-radio', 'aria-hidden': 'true' }),
    o.name,
    o.isDefault ? h('span', { class: 'set-def' }, t('settings.default')) : null),
  o.desc ? h('span', { class: 'set-card-desc' }, o.desc) : null);
}

/** A small window mock-up of one theme, drawn with the colour tokens (see settings.css) */
function swatch(kind: 'light' | 'dark'): HTMLElement {
  return h('span', { class: `set-sw ${kind}` },
    h('span', { class: 'set-sw-side' }),
    h('span', { class: 'set-sw-main' }, h('i'), h('i'), h('i', { class: 'acc' })));
}

function preview(theme: Theme): HTMLElement {
  return h('span', { class: 'set-sw-frame' + (theme === 'system' ? ' pair' : ''), 'aria-hidden': 'true' },
    theme === 'system' ? [swatch('light'), swatch('dark')] : swatch(theme));
}

// ---------------------------------------------------------------- v3.1 sections

/** Notifications: the account switch (all devices), this device's state in words, Enable / Test, the sending-time note */
function notifySection(): HTMLElement | null {
  // v3.1: the administrator switched the notification feature off: the whole section is gone
  if (!pushFeatureOn()) return null;
  const v = pushView();
  // v3.1: required by the administrator: the account switch shows on and cannot be changed
  const locked = pushRequired();
  const on = S.settings.push || locked;
  // Until the first hello and subscription check are done the device cannot be judged (a set-up device would look "not enabled")
  const checking = !pushReady();
  const state = devicePushState(v.env, v.permission, v.subscribed, on, v.serverKey);
  const acts = checking ? { enable: 'disabled' as const, test: false } : notifyActions(state);
  const admin = S.user?.role === 'admin';
  const busy = enabling || v.busy;
  // The whole line about this device; one that cannot reach its push service says so instead of "not enabled yet"
  const deviceLine = !checking && state === 'off' && v.cannotSubscribe ? t('guide.notify.noService')
    : `${t('settings.notify.device')}${uiLang() === 'en' ? ' ' : ''}${checking ? t('settings.notify.state.checking') : t(`settings.notify.state.${state}`)}`;
  const off = acts.enable === 'disabled';
  const enable = acts.enable === 'hidden' ? null : h('button', {
    class: 'btn', type: 'button', 'data-focus': 'set-push-enable', id: 'set-push-enable',
    disabled: off,
    // While it works the button keeps the focus; enableHere() ignores a second press
    'aria-disabled': !off && busy ? 'true' : null,
    // The state text says why the button is off (owner: the two buttons show the reason and are disabled)
    'aria-describedby': off ? 'set-dev-state' : null,
    'aria-busy': busy || checking ? 'true' : null,
    onclick: () => { if (!busy) enableHere(); },
  }, t(busy ? 'settings.notify.enabling' : 'settings.notify.enable'));
  const test = acts.test ? h('button', {
    class: 'btn ghost', type: 'button', 'data-focus': 'set-push-test', id: 'set-push-test', 'aria-disabled': testing ? 'true' : null, 'aria-busy': testing ? 'true' : null,
    onclick: () => void testHere(),
  }, t('settings.notify.test')) : null;
  return section('set-notify', t('settings.notify'), null, 'notify',
    h('button', {
      class: 'set-switch', id: 'set-push', type: 'button', role: 'switch', 'aria-checked': String(on),
      'aria-labelledby': 'set-push-l', 'aria-describedby': locked ? 'set-push-d set-push-req' : 'set-push-d', 'data-focus': 'set-push',
      disabled: locked,
      onclick: () => void save({ push: !S.settings.push }),
    },
    h('span', { class: 'set-switch-text' },
      h('span', { class: 'set-switch-l', id: 'set-push-l' }, t('settings.notify.account.label')),
      h('span', { class: 'set-switch-d', id: 'set-push-d' }, t('settings.notify.account.desc')),
      locked ? h('span', { class: 'set-switch-d set-switch-req', id: 'set-push-req' }, t('settings.notify.required')) : null),
    h('span', { class: 'set-switch-ctl' },
      h('span', { class: 'set-track', 'aria-hidden': 'true' }, h('span', { class: 'set-knob' })),
      h('span', { class: 'set-switch-state', 'aria-hidden': 'true' }, t(on ? 'settings.on' : 'settings.off')))),
    h('p', { class: 'set-dev-state', id: 'set-dev-state' }, deviceLine),
    (devLive.textContent = deviceLine, devLive),
    enable || test ? h('div', { class: 'set-notify-acts' }, enable, test) : null,
    // The sending windows follow the Profile time zone: a link there instead of a page name to look for
    h('p', { class: 'set-note set-quiet' }, t('settings.notify.quiet'), ' ',
      h('a', { class: 'set-quiet-link', href: '#/profile', id: 'set-tz-link' }, t('settings.notify.tzLink'))),
    v.courier === false ? h('p', { class: 'set-note warn' }, t(admin ? 'settings.notify.noCourier.admin' : 'settings.notify.noCourier.user')) : null);
}

/** Install as an app (phones and tablets only): what the browser offers, plus the way back to the setup guide */
function installSection(): HTMLElement | null {
  const v = pushView();
  if (!v.env.mobile) return null;
  const view = installView(v.env, v.installPrompt, v.installed);
  const guide = h('button', {
    class: 'btn ghost', type: 'button', 'data-focus': 'set-install-guide', id: 'set-install-guide',
    onclick: () => {
      reopenGuide();
      navigate({ name: 'home' });
    },
  }, t('settings.install.guide'));
  let body: Child;
  switch (view) {
    case 'insecure':
      body = [
        h('button', { class: 'btn', type: 'button', id: 'set-install-btn', disabled: true, 'aria-describedby': 'set-install-note' }, t('settings.install.button')),
        h('p', { class: 'set-note', id: 'set-install-note' }, t('settings.install.insecure')),
      ];
      break;
    case 'done':
      body = h('p', { class: 'set-note' }, t('settings.install.done'));
      break;
    case 'prompt':
      body = h('button', {
        class: 'btn', type: 'button', id: 'set-install-btn', 'data-focus': 'set-install-btn',
        onclick: () => void promptInstall().then(() => render()),
      }, t('settings.install.button'));
      break;
    case 'android':
      body = h('p', { class: 'set-note' }, t('settings.install.android'));
      break;
    case 'ios':
      body = h('p', { class: 'set-note' }, t('settings.install.ios'));
      break;
    default:
      body = h('p', { class: 'set-note' }, t('settings.install.iosOther'));
  }
  return section('set-install', t('settings.install'), null, undefined,
    h('div', { class: 'set-install-body' }, body),
    h('div', { class: 'set-notify-acts' }, guide));
}

/** Signed-in devices: the person's own list and "Sign out all other devices" */
function devicesSection(): HTMLElement {
  if (!dev.data && !dev.loading && !dev.error) loadDevices();
  const data = dev.data;
  let body: Child;
  if (data) {
    const others = signOutTargets(data.devices).length > 0;
    body = [
      deviceList({ devices: data.devices, signinInfo: data.signinInfo, mode: 'self', busyId: dev.busyId, onSignOut: (d) => void signOutOne(d) }),
      others
        ? h('div', { class: 'set-notify-acts' }, h('button', {
          class: 'btn ghost danger', type: 'button', id: 'set-devices-out', 'data-focus': 'set-devices-out', disabled: dev.othersBusy,
          onclick: () => void signOutOthers(),
        }, t('settings.devices.othersOut')))
        : null,
    ];
  } else if (dev.error) {
    body = h('div', { class: 'err set-dev-err', role: 'alert' },
      h('p', null, t('settings.devices.loadFailed', { reason: dev.error })),
      h('button', {
        class: 'btn', type: 'button', 'data-focus': 'set-devices-retry',
        onclick: () => {
          dev.error = null;
          render();
        },
      }, t('common.retry')));
  } else {
    body = h('p', { class: 'set-note', role: 'status' }, t('common.loading'));
  }
  return section('set-devices', t('settings.devices'), t('settings.devices.desc'), undefined,
    h('div', { class: 'set-devlist', id: 'set-devlist', tabindex: '-1', 'data-focus': 'set-devlist', 'aria-busy': dev.loading ? 'true' : null }, body));
}

// ---------------------------------------------------------------- page

export function renderSettings(): HTMLElement {
  const want = forceFocus ?? focusedKey();
  forceFocus = null;
  const s = S.settings;

  // The heading status stays for screen readers only; the visible "Saved" is next to the section that changed (ST-4)
  statusEl = h('span', { class: 'set-status sr-only', role: 'status' }, statusText());
  sectionStatus = {};

  const pickTheme = (theme: Theme): void => {
    if (S.settings.theme !== theme) void save({ theme });
  };
  // ST-2: the segmented control (icon + short label) under PHONE, the preview cards otherwise (the stylesheet shows one)
  const themeSeg = h('div', { class: 'seg set-themeseg', role: 'group', 'aria-label': t('settings.theme.label') }, THEME_SEG.map((o) => h('button', {
    type: 'button', 'aria-pressed': String(s.theme === o.theme), 'data-focus': `set-themeseg-${o.theme}`, onclick: () => pickTheme(o.theme),
  }, miniIcon(o.icon, 'set-seg-ic'), h('span', null, t(o.name)))));
  // The cards carry a "Default" tag; the phone's segmented control says it in a quiet line under it
  const themeSegDef = h('p', { class: 'dim set-themeseg-def' }, t('settings.theme.defaultIs', { name: t(THEME_NAME[DEFAULT_SETTINGS.theme]) }));

  const appearance = section('set-appearance', t('settings.appearance'), null, 'appearance',
    themeSeg, themeSegDef,
    h('div', { class: 'set-cards set-themecards', role: 'group', 'aria-label': t('settings.theme.label') }, THEMES.map((theme) => card({
      focus: `set-theme-${theme}`,
      pressed: s.theme === theme,
      isDefault: theme === DEFAULT_SETTINGS.theme,
      preview: preview(theme),
      name: h('span', null, t(THEME_NAME[theme])),
      desc: t(THEME_DESC[theme]),
      onPick: () => pickTheme(theme),
    }))));

  const language = section('set-language', t('settings.language'), t('settings.language.desc'), 'language',
    h('h3', { class: 'set-sub', id: 'set-uilang-h' }, t('settings.uiLang.label')),
    h('div', { class: 'set-cards set-langs', role: 'group', 'aria-labelledby': 'set-uilang-h' }, UI_LANGS.map((code) => card({
      focus: `set-lang-${code}`,
      pressed: s.uiLang === code,
      isDefault: code === DEFAULT_SETTINGS.uiLang,
      name: h('span', { lang: localeTag(code) }, t(LANG_NATIVE[code])),
      onPick: () => {
        // (once more when its texts could not be loaded before)
        if (S.settings.uiLang !== code || uiLang() !== code) void save({ uiLang: code });
      },
    }))),
    // v2.6: the language questions start in (the exam page can switch it for one session only)
    h('h3', { class: 'set-sub', id: 'set-qlang-h' }, t('settings.qlang.label')),
    h('div', { class: 'set-cards set-langs set-qlangs', role: 'group', 'aria-labelledby': 'set-qlang-h' }, UI_LANGS.map((code) => card({
      focus: `set-qlang-${code}`,
      pressed: s.questionLang === code,
      isDefault: code === DEFAULT_SETTINGS.questionLang,
      name: h('span', { lang: localeTag(code) }, t(LANG_NATIVE[code])),
      onPick: () => {
        if (S.settings.questionLang !== code) void save({ questionLang: code satisfies QuestionLang });
      },
    }))));

  // v2.6 (owner): normal or hand-written text; hand-written is the default. The same switch as the top bar's "Aa"
  const textSec = section('set-text', t('settings.text'), t('settings.text.desc'), 'text',
    h('div', { class: 'set-cards set-langs set-texts', role: 'group', 'aria-labelledby': 'set-text' }, [false, true].map((isHand) => card({
      focus: `set-text-${isHand ? 'hand' : 'normal'}`,
      pressed: s.handMode === isHand,
      isDefault: isHand,
      name: h('span', null, t(isHand ? 'settings.text.hand' : 'settings.text.normal')),
      onPick: () => {
        if (S.settings.handMode !== isHand) void save({ handMode: isHand });
      },
    }))));

  const on = s.autoAdvance;
  const answering = h('section', { class: 'panel set-sec', 'aria-labelledby': 'set-answering' },
    sectionHead('set-answering', t('settings.answering'), 'answering'),
    h('button', {
      class: 'set-switch', type: 'button', role: 'switch', 'aria-checked': String(on),
      'aria-labelledby': 'set-auto-l', 'aria-describedby': 'set-auto-d', 'data-focus': 'set-auto',
      onclick: () => void save({ autoAdvance: !S.settings.autoAdvance }),
    },
    h('span', { class: 'set-switch-text' },
      h('span', { class: 'set-switch-l', id: 'set-auto-l' }, t('settings.auto.label')),
      h('span', { class: 'set-switch-d', id: 'set-auto-d' }, t('settings.auto.desc'))),
    h('span', { class: 'set-switch-ctl' },
      h('span', { class: 'set-track', 'aria-hidden': 'true' }, h('span', { class: 'set-knob' })),
      h('span', { class: 'set-switch-state', 'aria-hidden': 'true' }, t(on ? 'settings.on' : 'settings.off')))),
    h('p', { class: 'set-note' }, t('settings.auto.note', { label: t('quiz.auto.on') })),
    // v3.0: confetti / claw marks when a practice answer is checked
    h('button', {
      class: 'set-switch', type: 'button', role: 'switch', 'aria-checked': String(s.answerFx),
      'aria-labelledby': 'set-fx-l', 'aria-describedby': 'set-fx-d', 'data-focus': 'set-fx',
      onclick: () => void save({ answerFx: !S.settings.answerFx }),
    },
    h('span', { class: 'set-switch-text' },
      h('span', { class: 'set-switch-l', id: 'set-fx-l' }, t('settings.fx.label')),
      h('span', { class: 'set-switch-d', id: 'set-fx-d' }, t('settings.fx.desc'))),
    h('span', { class: 'set-switch-ctl' },
      h('span', { class: 'set-track', 'aria-hidden': 'true' }, h('span', { class: 'set-knob' })),
      h('span', { class: 'set-switch-state', 'aria-hidden': 'true' }, t(s.answerFx ? 'settings.on' : 'settings.off')))));

  const notify = notifySection();
  const install = installSection();
  const devices = devicesSection();

  const defaults = atDefaults(s);
  const resetSec = section('set-reset-h', t('settings.reset'), null, undefined,
    h('div', { class: 'set-reset' },
      h('button', {
        class: 'btn', type: 'button', 'data-focus': 'set-reset', disabled: defaults || resetting,
        'aria-describedby': defaults ? 'set-reset-note' : null,
        onclick: () => void reset(),
      }, t(resetting ? 'settings.reset.busy' : 'settings.reset.button')),
      defaults
        ? h('p', { class: 'set-note', id: 'set-reset-note', tabindex: '-1', 'data-focus': 'set-reset-note' }, t('settings.reset.already'))
        : null));

  const root = h('div', { class: 'page page-settings' },
    // ST-3: the page lead is an (i) tip next to the heading status
    pageHead(t('settings.title'), infoTip('set-lead-tip', t('settings.lead.tipBtn'), t('settings.lead')).el, statusEl),
    appearance,
    language,
    textSec,
    answering,
    notify,
    install,
    devices,
    resetSec);
  restoreFocus(root, want);
  showStatus();
  return root;
}

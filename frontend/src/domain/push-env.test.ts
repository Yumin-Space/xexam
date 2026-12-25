import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DENIED_STEPS, cannotSubscribe, deniedHelp, detectEnv, devicePushState, guideStep, guideStepNumber, installView, notifyActions, pushGate, pushNeedsDraw,
  type EnvInputs, type GateInputs, type GuideInputs, type PushEnv,
} from './push-env.ts';

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1';
const IPHONE_OLD = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1';
const IPHONE_164 = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.4 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1';
const IPHONE_FIREFOX = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/121.0 Mobile/15E148 Safari/605.1.15';
const IPHONE_EDGE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/120.0 Mobile/15E148 Safari/605.1.15';
const IPAD_MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15';
const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const ANDROID_FIREFOX = 'Mozilla/5.0 (Android 14; Mobile; rv:121.0) Gecko/121.0 Firefox/121.0';
const ANDROID_SAMSUNG = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36';
const ANDROID_EDGE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 EdgA/120.0.0.0';
const WIN_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const WIN_EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0';
const MAC_SAFARI = IPAD_MAC_UA;
const LINUX_FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0';

const inputs = (o: Partial<EnvInputs> = {}): EnvInputs => ({
  ua: ANDROID_CHROME, maxTouchPoints: 5, standalone: false, secure: true, sw: true, push: true, coarse: true, phoneWidth: true, ...o,
});
const envOf = (o: Partial<EnvInputs> = {}): PushEnv => detectEnv(inputs(o));

test('detectEnv: platforms', () => {
  assert.equal(envOf({ ua: IPHONE_SAFARI }).platform, 'ios');
  assert.equal(envOf({ ua: IPAD_UA }).platform, 'ios');
  assert.equal(envOf({ ua: ANDROID_CHROME }).platform, 'android');
  assert.equal(envOf({ ua: WIN_CHROME, maxTouchPoints: 0, coarse: false, phoneWidth: false }).platform, 'desktop');
  assert.equal(envOf({ ua: LINUX_FIREFOX, maxTouchPoints: 0, coarse: false, phoneWidth: false }).platform, 'desktop');
  assert.equal(envOf({ ua: 'SomeBot/1.0', maxTouchPoints: 0, coarse: false, phoneWidth: false }).platform, 'other');
});

test('detectEnv: iPadOS with a Mac user agent counts as ios only with a touch screen', () => {
  assert.equal(envOf({ ua: IPAD_MAC_UA, maxTouchPoints: 5 }).platform, 'ios');
  assert.equal(envOf({ ua: IPAD_MAC_UA, maxTouchPoints: 0, coarse: false, phoneWidth: false }).platform, 'desktop');
  assert.equal(envOf({ ua: IPAD_MAC_UA, maxTouchPoints: 1, coarse: false, phoneWidth: false }).platform, 'desktop');
  // the version is unknown there
  assert.equal(envOf({ ua: IPAD_MAC_UA, maxTouchPoints: 5 }).iosVersion, null);
});

test('detectEnv: iOS version', () => {
  assert.equal(envOf({ ua: IPHONE_SAFARI }).iosVersion, 17.2);
  assert.equal(envOf({ ua: IPHONE_OLD }).iosVersion, 16.3);
  assert.equal(envOf({ ua: IPHONE_164 }).iosVersion, 16.4);
  assert.equal(envOf({ ua: IPAD_UA }).iosVersion, 16.6);
  assert.equal(envOf({ ua: ANDROID_CHROME }).iosVersion, null);
});

test('detectEnv: browsers', () => {
  assert.equal(envOf({ ua: IPHONE_SAFARI }).browser, 'safari');
  assert.equal(envOf({ ua: IPHONE_CHROME }).browser, 'chrome');
  assert.equal(envOf({ ua: IPHONE_FIREFOX }).browser, 'firefox');
  assert.equal(envOf({ ua: IPHONE_EDGE }).browser, 'edge');
  assert.equal(envOf({ ua: ANDROID_CHROME }).browser, 'chrome');
  assert.equal(envOf({ ua: ANDROID_FIREFOX }).browser, 'firefox');
  assert.equal(envOf({ ua: ANDROID_SAMSUNG }).browser, 'samsung');
  assert.equal(envOf({ ua: ANDROID_EDGE }).browser, 'edge');
  assert.equal(envOf({ ua: WIN_EDGE }).browser, 'edge');
  assert.equal(envOf({ ua: WIN_CHROME }).browser, 'chrome');
  assert.equal(envOf({ ua: MAC_SAFARI }).browser, 'safari');
  assert.equal(envOf({ ua: 'curl/8' }).browser, 'other');
});

test('detectEnv: mobile = ios, android, or touch with a small screen', () => {
  assert.equal(envOf({ ua: IPHONE_SAFARI, coarse: false, phoneWidth: false }).mobile, true);
  assert.equal(envOf({ ua: ANDROID_CHROME, coarse: false, phoneWidth: false }).mobile, true);
  assert.equal(envOf({ ua: WIN_CHROME, coarse: true, phoneWidth: true }).mobile, true);
  assert.equal(envOf({ ua: WIN_CHROME, coarse: true, phoneWidth: false }).mobile, false);
  assert.equal(envOf({ ua: WIN_CHROME, coarse: false, phoneWidth: true }).mobile, false);
});

test('detectEnv: passes the flags through', () => {
  const e = envOf({ standalone: true, secure: false, sw: false, push: false });
  assert.deepEqual([e.standalone, e.secure, e.sw, e.push], [true, false, false, false]);
});

test('devicePushState: order of the checks', () => {
  const android = envOf();
  const iphone = envOf({ ua: IPHONE_SAFARI });
  const app = envOf({ ua: IPHONE_SAFARI, standalone: true });
  assert.equal(devicePushState(envOf({ secure: false }), 'default', false, true, true), 'insecure');
  // insecure beats everything, also an old iPhone
  assert.equal(devicePushState(envOf({ ua: IPHONE_OLD, secure: false }), 'default', false, true, true), 'insecure');
  assert.equal(devicePushState(envOf({ ua: IPHONE_OLD, standalone: true }), 'default', false, true, true), 'iosOld');
  assert.equal(devicePushState(iphone, 'default', false, true, true), 'needsInstall');
  // the iOS check wins over the feature check (headless Chrome with an iPhone UA has PushManager)
  assert.equal(devicePushState(envOf({ ua: IPHONE_SAFARI, sw: false, push: false }), 'default', false, true, true), 'needsInstall');
  assert.equal(devicePushState(envOf({ sw: false }), 'default', false, true, true), 'unsupported');
  assert.equal(devicePushState(envOf({ push: false }), 'default', false, true, true), 'unsupported');
  assert.equal(devicePushState(android, 'default', false, true, false), 'serverOff');
  assert.equal(devicePushState(android, 'default', false, false, true), 'accountOff');
  assert.equal(devicePushState(android, 'default', false, false, false), 'serverOff');
  assert.equal(devicePushState(android, 'denied', false, true, true), 'blocked');
  assert.equal(devicePushState(android, 'denied', true, true, true), 'blocked');
  assert.equal(devicePushState(android, 'granted', true, true, true), 'on');
  assert.equal(devicePushState(app, 'granted', true, true, true), 'on');
  assert.equal(devicePushState(android, 'granted', false, true, true), 'off');
  assert.equal(devicePushState(android, 'default', false, true, true), 'off');
  assert.equal(devicePushState(android, 'default', true, true, true), 'off');
  // a 16.4 phone is new enough
  assert.equal(devicePushState(envOf({ ua: IPHONE_164, standalone: true }), 'default', false, true, true), 'off');
});

test('notifyActions: every state', () => {
  assert.deepEqual(notifyActions('on'), { enable: 'hidden', test: true });
  assert.deepEqual(notifyActions('off'), { enable: 'enabled', test: false });
  for (const s of ['blocked', 'needsInstall', 'insecure', 'unsupported', 'iosOld', 'accountOff', 'serverOff'] as const) {
    assert.deepEqual(notifyActions(s), { enable: 'disabled', test: false }, s);
  }
});

test('installView: every branch', () => {
  assert.equal(installView(envOf({ secure: false }), true), 'insecure');
  assert.equal(installView(envOf({ secure: false, standalone: true }), false), 'insecure');
  assert.equal(installView(envOf({ standalone: true }), true), 'done');
  assert.equal(installView(envOf(), true), 'prompt');
  assert.equal(installView(envOf(), false), 'android');
  assert.equal(installView(envOf(), false, true), 'done');
  assert.equal(installView(envOf({ ua: IPHONE_SAFARI }), true), 'ios');
  assert.equal(installView(envOf({ ua: IPHONE_CHROME }), false), 'ios');
  assert.equal(installView(envOf({ ua: IPHONE_FIREFOX }), false), 'iosOther');
  assert.equal(installView(envOf({ ua: IPHONE_EDGE }), false), 'iosOther');
  assert.equal(installView(envOf({ ua: WIN_CHROME, coarse: false, phoneWidth: false }), true), 'other');
});

const guide = (env: PushEnv, o: Partial<GuideInputs> = {}): GuideInputs => ({
  env, permission: 'default', subscribed: false, accountOn: true, installPrompt: false, dismissed: false,
  skippedInstall: false, installed: false, serverKey: true, testConfirmed: false, fromSettings: false, inFlow: false, ...o,
});

test('guideStep rule 1: auto mode hides for dismissed, desktop and insecure; Settings ignores that', () => {
  const android = envOf();
  assert.equal(guideStep(guide(android, { dismissed: true })), 'hidden');
  const desktop = envOf({ ua: WIN_CHROME, coarse: false, phoneWidth: false, maxTouchPoints: 0 });
  assert.equal(guideStep(guide(desktop)), 'hidden');
  assert.equal(guideStep(guide(envOf({ secure: false }))), 'hidden');
  // from Settings the dismissed flag is ignored, the desktop gets the notification step, an insecure page says so
  assert.equal(guideStep(guide(android, { dismissed: true, fromSettings: true })), 'installAndroidManual');
  assert.equal(guideStep(guide(desktop, { fromSettings: true })), 'notify');
  assert.equal(guideStep(guide(envOf({ secure: false }), { fromSettings: true })), 'insecure');
});

test('guideStep rules 3-4: iOS', () => {
  assert.equal(guideStep(guide(envOf({ ua: IPHONE_OLD }), { fromSettings: true })), 'iosOld');
  // D17: the explanation shows only from Settings
  assert.equal(guideStep(guide(envOf({ ua: IPHONE_OLD }))), 'hidden');
  assert.equal(guideStep(guide(envOf({ ua: IPHONE_SAFARI }))), 'installIosSafari');
  assert.equal(guideStep(guide(envOf({ ua: IPHONE_CHROME }))), 'installIosChrome');
  assert.equal(guideStep(guide(envOf({ ua: IPHONE_FIREFOX }))), 'installIosOther');
  assert.equal(guideStep(guide(envOf({ ua: IPAD_MAC_UA }))), 'installIosSafari');
  // skippedInstall does not apply to iOS (notifications need the Home Screen app)
  assert.equal(guideStep(guide(envOf({ ua: IPHONE_SAFARI }), { skippedInstall: true })), 'installIosSafari');
  // opened as the Home Screen app: straight to the notification step
  assert.equal(guideStep(guide(envOf({ ua: IPHONE_SAFARI, standalone: true }))), 'notify');
});

test('guideStep rule 5: Android install, skippable', () => {
  assert.equal(guideStep(guide(envOf(), { installPrompt: true })), 'installAndroid');
  assert.equal(guideStep(guide(envOf())), 'installAndroidManual');
  assert.equal(guideStep(guide(envOf(), { skippedInstall: true })), 'notify');
  assert.equal(guideStep(guide(envOf({ standalone: true }))), 'notify');
  // installed from this browser: the browser tab moves on to the notification step
  assert.equal(guideStep(guide(envOf(), { installed: true })), 'notify');
  assert.equal(guideStep(guide(envOf(), { installed: true, installPrompt: true })), 'notify');
});

test('guideStep rules 6-7: features, account, permission', () => {
  const app = envOf({ standalone: true });
  assert.equal(guideStep(guide(envOf({ standalone: true, sw: false }))), 'hidden');
  assert.equal(guideStep(guide(envOf({ standalone: true, push: false }))), 'hidden');
  assert.equal(guideStep(guide(envOf({ standalone: true, sw: false }), { fromSettings: true })), 'unsupported');
  assert.equal(guideStep(guide(envOf({ standalone: true, push: false }), { fromSettings: true })), 'unsupported');
  // no push key on the server: an explanation, never the Enable step
  assert.equal(guideStep(guide(app, { serverKey: false })), 'serverOff');
  assert.equal(guideStep(guide(app, { accountOn: false })), 'notifyAccountOff');
  assert.equal(guideStep(guide(app, { permission: 'denied' })), 'notifyDenied');
  assert.equal(guideStep(guide(app, { permission: 'default' })), 'notify');
  assert.equal(guideStep(guide(app, { permission: 'granted', subscribed: false })), 'notify');
  assert.equal(guideStep(guide(app, { permission: 'default', subscribed: true })), 'notify');
  // the account switch is checked before the permission
  assert.equal(guideStep(guide(app, { accountOn: false, permission: 'denied' })), 'notifyAccountOff');
});

test('guideStep rules 8-9: set up devices, test, done', () => {
  const app = envOf({ standalone: true });
  const set = { permission: 'granted', subscribed: true } as const;
  // a device that is already set up never shows the card on a later load
  assert.equal(guideStep(guide(app, { ...set })), 'hidden');
  assert.equal(guideStep(guide(app, { ...set, testConfirmed: true })), 'hidden');
  // within the load that set it up the card moves on
  assert.equal(guideStep(guide(app, { ...set, inFlow: true })), 'test');
  assert.equal(guideStep(guide(app, { ...set, inFlow: true, testConfirmed: true })), 'done');
  // from Settings it always shows the last steps
  assert.equal(guideStep(guide(app, { ...set, fromSettings: true })), 'test');
  assert.equal(guideStep(guide(app, { ...set, fromSettings: true, testConfirmed: true })), 'done');
});

test('guideStepNumber', () => {
  for (const s of ['installAndroid', 'installAndroidManual', 'installIosSafari', 'installIosChrome', 'installIosOther'] as const) {
    assert.equal(guideStepNumber(s), 1, s);
  }
  for (const s of ['notify', 'notifyDenied', 'notifyAccountOff'] as const) assert.equal(guideStepNumber(s), 2, s);
  assert.equal(guideStepNumber('serverOff'), null);
  assert.equal(guideStepNumber('test'), 3);
  for (const s of ['hidden', 'done', 'insecure', 'unsupported', 'iosOld'] as const) assert.equal(guideStepNumber(s), null, s);
});

test('deniedHelp: where a refused device turns notifications back on (v3.1)', () => {
  assert.equal(deniedHelp(envOf({ ua: IPHONE_SAFARI, standalone: true })), 'ios');
  assert.equal(deniedHelp(envOf({ ua: IPAD_MAC_UA, maxTouchPoints: 5, standalone: true })), 'ios');
  assert.equal(deniedHelp(envOf({ ua: ANDROID_CHROME, standalone: true })), 'androidApp');
  assert.equal(deniedHelp(envOf({ ua: ANDROID_CHROME })), 'android');
  assert.equal(deniedHelp(envOf({ ua: WIN_CHROME, maxTouchPoints: 0, coarse: false, phoneWidth: false })), 'desktop');
  for (const n of Object.values(DENIED_STEPS)) assert.ok(n >= 4);
});

// ---------------------------------------------------------------- v3.1 the notification gate

const gate = (o: Partial<GateInputs> = {}, e: Partial<EnvInputs> = { standalone: true }): GateInputs => ({
  env: envOf(e), admin: false, enabled: true, required: false, permission: 'default', subscribed: false, accountOn: true, serverKey: true, chosen: false, ready: true, ...o,
});

test('pushGate: choice on an installed phone app that is not set up, required when switch 2 is on', () => {
  assert.equal(pushGate(gate()), 'choice');
  assert.equal(pushGate(gate({ required: true })), 'required');
  // refused once: still gated (the screen shows the per-device steps)
  assert.equal(pushGate(gate({ permission: 'denied' })), 'choice');
  assert.equal(pushGate(gate({ permission: 'denied', required: true })), 'required');
  // iPhone app
  assert.equal(pushGate(gate({}, { ua: IPHONE_SAFARI, standalone: true })), 'choice');
  assert.equal(pushGate(gate({ required: true }, { ua: IPHONE_164, standalone: true })), 'required');
});

test('pushGate: the choice never shows once the account setting is off; required ignores it', () => {
  assert.equal(pushGate(gate({ accountOn: false })), 'none');
  assert.equal(pushGate(gate({ accountOn: false, required: true })), 'required');
  // answered once on this browser: the choice is not asked again (even after the account setting is on again), required still gates
  assert.equal(pushGate(gate({ chosen: true })), 'none');
  assert.equal(pushGate(gate({ chosen: true, required: true })), 'required');
});

test('pushGate: a device that is set up is never gated', () => {
  assert.equal(pushGate(gate({ permission: 'granted', subscribed: true })), 'none');
  assert.equal(pushGate(gate({ permission: 'granted', subscribed: true, required: true })), 'none');
  // permission given but no subscription yet: still not set up
  assert.equal(pushGate(gate({ permission: 'granted', subscribed: false })), 'choice');
});

test('pushGate: administrators, the feature off, computers, phone browsers and the first check never gate', () => {
  assert.equal(pushGate(gate({ admin: true, required: true })), 'none');
  assert.equal(pushGate(gate({ enabled: false })), 'none');
  assert.equal(pushGate(gate({ enabled: false, required: true })), 'none');
  assert.equal(pushGate(gate({ ready: false, required: true })), 'none');
  assert.equal(pushGate(gate({ required: true }, { standalone: false })), 'none');
  assert.equal(pushGate(gate({ required: true }, { ua: IPHONE_SAFARI, standalone: false })), 'none');
  assert.equal(pushGate(gate({ required: true }, { ua: WIN_CHROME, standalone: true, coarse: false, phoneWidth: false, maxTouchPoints: 0 })), 'none');
});

test('pushGate: a device that cannot use notifications is never gated', () => {
  assert.equal(pushGate(gate({ required: true }, { standalone: true, secure: false })), 'none');
  assert.equal(pushGate(gate({ required: true }, { standalone: true, sw: false })), 'none');
  assert.equal(pushGate(gate({ required: true }, { standalone: true, push: false })), 'none');
  assert.equal(pushGate(gate({ required: true }, { ua: IPHONE_OLD, standalone: true })), 'none');
  assert.equal(pushGate(gate({ required: true, serverKey: false })), 'none');
});

test('guideStep: with the notification feature off only the install steps remain', () => {
  const base = (o: Partial<GuideInputs>, e: Partial<EnvInputs> = {}): GuideInputs => ({
    env: envOf(e), permission: 'default', subscribed: false, accountOn: true, installPrompt: false, dismissed: false, skippedInstall: false,
    installed: false, serverKey: true, testConfirmed: false, fromSettings: false, inFlow: false, ...o,
  });
  assert.equal(guideStep(base({ notifyOff: true }, { ua: IPHONE_SAFARI })), 'installIosSafari');
  assert.equal(guideStep(base({ notifyOff: true, installPrompt: true })), 'installAndroid');
  assert.equal(guideStep(base({ notifyOff: true }, { standalone: true })), 'hidden');
  assert.equal(guideStep(base({ notifyOff: true, fromSettings: true }, { standalone: true })), 'hidden');
  assert.equal(guideStep(base({ notifyOff: true, fromSettings: true }, { ua: IPHONE_OLD })), 'hidden');
  assert.equal(guideStep(base({}, { standalone: true })), 'notify');
});

test('pushGate: a device that allowed notifications but cannot subscribe is not held back', () => {
  assert.equal(pushGate(gate({ permission: 'granted', cannotSubscribe: true, required: true })), 'none');
  assert.equal(pushGate(gate({ permission: 'granted', cannotSubscribe: true })), 'none');
  // without the permission the person can still do something
  assert.equal(pushGate(gate({ permission: 'default', cannotSubscribe: true, required: true })), 'required');
  assert.equal(pushGate(gate({ permission: 'denied', cannotSubscribe: true, required: true })), 'required');
});

test('cannotSubscribe: a refusal that one tap may turn is not final, a refused tap is', () => {
  assert.equal(cannotSubscribe('AbortError', false), true);
  assert.equal(cannotSubscribe('', false), true, 'no answer');
  assert.equal(cannotSubscribe('NotAllowedError', false), false);
  assert.equal(cannotSubscribe('InvalidStateError', false), false);
  assert.equal(cannotSubscribe('NotAllowedError', true), true);
});

test('pushNeedsDraw: only what shows the notification state is drawn again', () => {
  const at = (g: 'none' | 'pending' | 'choice' | 'required', key = 'a'): { gate: typeof g; key: string } => ({ gate: g, key });
  // the waiting page and the gate always follow, on every page
  assert.equal(pushNeedsDraw(at('pending'), at('none'), 'records', false), true);
  assert.equal(pushNeedsDraw(at('pending'), at('none'), 'quiz', false), true);
  assert.equal(pushNeedsDraw(at('none'), at('required'), 'records', false), true);
  assert.equal(pushNeedsDraw(at('required'), at('required', 'b'), 'records', false), true, 'its button waits');
  // nothing changed
  assert.equal(pushNeedsDraw(at('none'), at('none'), 'home', true), false);
  // changed: Home, Settings, User management and the open menu show it, the other pages do not
  for (const [route, menu, want] of [['home', false, true], ['settings', false, true], ['users', false, true], ['records', false, false], ['records', true, true], ['ai', false, false]] as const) {
    assert.equal(pushNeedsDraw(at('none'), at('none', 'b'), route, menu), want, route);
  }
  // never under the hands in a quiz
  assert.equal(pushNeedsDraw(at('none'), at('required', 'b'), 'quiz', false), false);
});

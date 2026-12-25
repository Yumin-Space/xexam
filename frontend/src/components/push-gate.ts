// The notification gate (v3.1): a full-screen page that replaces the app on an installed phone / tablet app where the person
// has not decided about notifications yet ('choice'), or where the administrator requires them ('required'). Whether it shows
// is decided by domain/push-env.ts `pushGate` (state/push.ts `pushGateNow`); main.ts draws this instead of the shell and the
// page, so no page and no menu can be reached while it is up. When the device becomes set up the next render drops it.
import '../styles/push-gate.css';
import type { PushGate } from '../domain/push-env.ts';
import { errorText } from '../i18n/errors.ts';
import { t } from '../i18n/index.ts';
import { render, signOut } from '../state/actions.ts';
import { updateSettings } from '../state/preferences.ts';
import { enablePush, markGateChoice, pushGateNow, pushView } from '../state/push.ts';
import { h } from '../utils/dom.ts';
import { toast } from '../utils/toast.ts';
import { brand } from './common.ts';
import { deniedHelpBody } from './guide.ts';
import { miniIcon } from './mini-icons.ts';

/** What went wrong in the last tap (shown under the buttons until the next tap) */
let problem: string | null = null;
/** The kind drawn last: a change of kind moves focus to the title */
let shown: PushGate | null = null;
let leaving = false;

/** "Not now": the account setting goes off (everywhere), which ends the choice; the person can turn it on again in Settings */
function notNow(): void {
  if (leaving) return;
  leaving = true;
  problem = null;
  updateSettings({ push: false }, render).then(markGateChoice, (e: unknown) => toast(t('guide.gate.laterFailed', { reason: errorText(e) }), 6000)).finally(() => {
    leaving = false;
    render();
  });
}

export function pushGateView(kind: Exclude<PushGate, 'none'>): HTMLElement {
  const v = pushView();
  const denied = v.permission === 'denied';
  const required = kind === 'required';
  if (shown !== kind) queueMicrotask(() => document.getElementById('pg-title')?.focus({ preventScroll: true }));
  shown = kind;
  const allow = h('button', {
    class: 'btn primary pg-btn', type: 'button', id: 'pg-allow', disabled: v.busy, 'aria-busy': v.busy ? 'true' : null,
    onclick: () => {
      // The permission prompt must be the first call of the tap (state/push.ts), so nothing else runs before it
      const done = enablePush();
      problem = null;
      done.then((state) => {
        // Set up from the gate: the choice is made on this browser (a later lost subscription does not ask again)
        if (state === 'on') markGateChoice();
        render();
      }, (e: unknown) => {
        problem = t('guide.notify.failed', { reason: errorText(e) });
        // This device cannot get notifications at all: the app opens, and this says why there will be none
        if (pushGateNow() === 'none') {
          toast(problem, 6000);
          problem = null;
        }
        render();
      });
    },
  }, t(v.busy ? 'guide.notify.busy' : 'guide.gate.allow'));
  const later = required ? null : h('button', {
    class: 'btn pg-btn', type: 'button', id: 'pg-later', disabled: leaving, onclick: notNow,
  }, t('guide.gate.later'));
  return h('div', { class: 'solo pg', role: 'region', 'aria-labelledby': 'pg-title' },
    h('div', { class: 'solo-brand' }, brand()),
    h('section', { class: 'panel pg-card' },
      h('div', { class: 'pg-ico', 'aria-hidden': 'true' }, miniIcon('bell', 'pg-ico-svg')),
      h('h1', { class: 'pg-title', id: 'pg-title', tabindex: -1 }, t(required ? 'guide.gate.required.title' : 'guide.gate.choice.title')),
      h('p', { class: 'pg-text' }, t(required ? 'guide.gate.required.text' : 'guide.gate.choice.text')),
      // Refused once: the browser never asks again, so the steps for this kind of device (the same as the setup guide)
      denied ? h('div', { class: 'pg-denied' }, ...deniedHelpBody('guide.gate.back')) : null,
      h('div', { class: 'pg-acts' }, denied ? null : allow, later),
      problem ? h('p', { class: 'pg-err', role: 'alert' }, problem) : null),
    h('button', {
      class: 'pg-out', type: 'button', id: 'pg-out',
      onclick: () => {
        // Nothing of this person's gate stays for whoever signs in next
        problem = null;
        shown = null;
        void signOut();
      },
    }, t('guide.gate.signOut')));
}

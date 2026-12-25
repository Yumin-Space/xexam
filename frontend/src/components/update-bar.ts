// The quiet line above the page while a new version of the app waits for a reload (v3.8; decided by state/app-update.ts).
import { t } from '../i18n/index.ts';
import { closeUpdateOffer, updateOffered } from '../state/app-update.ts';
import { h } from '../utils/dom.ts';
import { miniIcon } from './mini-icons.ts';

export function updateBar(): HTMLElement | null {
  if (!updateOffered()) return null;
  return h('div', { class: 'upd-bar', role: 'status' },
    h('p', { class: 'upd-text' }, t('app.update.text')),
    h('button', { class: 'btn', type: 'button', id: 'upd-reload', onclick: () => window.location.reload() }, t('app.reload')),
    h('button', { class: 'icon-btn upd-close', type: 'button', id: 'upd-close', 'aria-label': t('app.update.close'), title: t('app.update.close'), onclick: closeUpdateOffer },
      miniIcon('x', 'upd-close-ic')));
}

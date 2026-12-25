// v3.9: the three opening notes under the message box of an empty AI chat: slips of paper with something worth asking. A tap puts
// the whole question into the box, where it can be read and changed; it is never sent by itself. pages/ai.ts keeps the element
// with the composer, so a redraw of the page neither rebuilds the notes nor plays their entrance again.
import { practiceNow, starterIds, type StarterId } from '../domain/chat-starters.ts';
import { t, uiLang, type MsgKey } from '../i18n/index.ts';
import type { RecordSummary } from '../types/api.ts';
import { h } from '../utils/dom.ts';

/** What a note says, and what it writes into the box */
const TEXTS: Record<StarterId, readonly [MsgKey, MsgKey]> = {
  plan: ['ai.start.plan', 'ai.start.plan.q'],
  firstWeek: ['ai.start.firstWeek', 'ai.start.firstWeek.q'],
  similar: ['ai.start.similar', 'ai.start.similar.q'],
  mnemonic: ['ai.start.mnemonic', 'ai.start.mnemonic.q'],
};

export interface ChatStarters {
  /** Hangs under the message box (styles/ai.css) */
  el: HTMLElement;
  /** `on`: the chat is empty and can be asked something; `written`: there is text in the box already (the notes step aside) */
  sync(on: boolean, written: boolean, records: readonly RecordSummary[] | null): void;
}

export function chatStarters(onPick: (text: string) => void): ChatStarters {
  const list = h('div', { class: 'ai-starts', role: 'group' });
  const el = h('div', { class: 'ai-starts-anchor', hidden: true }, list);
  let sig = '';
  return {
    el,
    sync(on, written, records) {
      el.hidden = !on;
      if (!on) return;
      el.classList.toggle('off', written);
      const now = practiceNow(records);
      const next = [uiLang(), now?.bank ?? '', now?.pct ?? ''].join('|');
      if (next === sig) return;
      const first = sig === '';
      sig = next;
      list.setAttribute('aria-label', t('ai.start.label'));
      list.replaceChildren(...starterIds(now).map((id) => {
        const [label, question] = TEXTS[id];
        const b = h('button', { class: 'ai-start', id: `ai-start-${id}`, type: 'button', onclick: () => onPick(t(question, { ...now })) }, h('span', null, t(label)));
        // The entrance is played once: the class goes when it is over, so an element put into the page again stands still
        if (first) {
          b.classList.add('in');
          b.addEventListener('animationend', () => b.classList.remove('in'), { once: true });
        }
        return b;
      }));
    },
  };
}

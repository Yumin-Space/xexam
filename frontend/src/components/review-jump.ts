// The floating question-number button of a long result or record (RC-9; v3.8: at every width, and on the result page too): it shows once
// the question strip has scrolled out above the screen and hides again near the top. It opens a small dialog with the strip (a tap on a
// number jumps to that card and closes it) and 回到顶部.
import '../styles/records.css';
import { t } from '../i18n/index.ts';
import { onRouteChange } from '../state/actions.ts';
import { dialogTitleId } from '../utils/dialog.ts';
import { h, scrollToY } from '../utils/dom.ts';
import { liftToastAbove } from '../utils/toast.ts';
import { miniIcon } from './mini-icons.ts';
import { stripKey, type ReviewParts, type ReviewRow } from './review.ts';

/** A result this short is scrolled through faster than any jump */
const MIN_ROWS = 6;

let jumpWatch: IntersectionObserver | null = null;
onRouteChange(() => {
  jumpWatch?.disconnect();
  jumpWatch = null;
});

/** null for a short list */
export function jumpButton(rows: readonly ReviewRow[], parts: ReviewParts): HTMLElement | null {
  jumpWatch?.disconnect();
  jumpWatch = null;
  if (rows.length < MIN_ROWS) return null;
  const fab = h('button', {
    class: 'rec-fab', type: 'button', 'aria-label': t('records.jump.title'), 'aria-haspopup': 'dialog',
    onclick: () => openJumpSheet(rows, parts),
  }, miniIcon('grid', 'rec-fab-ic'));
  if (typeof IntersectionObserver !== 'undefined') {
    // The button shows once the strip is above the screen, and hides while the page footer is on screen (it would cover the
    // disclaimer's last lines for good)
    let stripAbove = false;
    let footOn = false;
    const apply = (): void => { fab.classList.toggle('show', stripAbove && !footOn); };
    const watch = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.target === parts.strip) stripAbove = !e.isIntersecting && e.boundingClientRect.bottom < 0;
        else footOn = e.isIntersecting;
      }
      apply();
    });
    jumpWatch = watch;
    watch.observe(parts.strip);
    // The shell footer is outside this page and mounted after it is built: look it up on the next tick
    setTimeout(() => {
      const foot = document.querySelector('footer.foot');
      if (foot && jumpWatch === watch) watch.observe(foot);
    }, 0);
  }
  // Toasts sit above the button while it is on screen (a hidden button counts as not visible)
  liftToastAbove(fab);
  return fab;
}

function openJumpSheet(rows: readonly ReviewRow[], parts: ReviewParts): void {
  const titleId = dialogTitleId();
  const close = (): void => d.close();
  const keys = h('div', { class: 'strip', role: 'group', 'aria-label': t('result.strip.label') }, rows.map((r, i) => stripKey(r, i, () => {
    close();
    parts.jump(i);
  })));
  const d = h('dialog', { class: 'dlg rec-jump', 'aria-labelledby': titleId },
    h('h3', { id: titleId, tabindex: '-1' }, t('records.jump.title')),
    keys,
    h('div', { class: 'acts' },
      h('button', {
        class: 'btn', type: 'button',
        onclick: () => {
          close();
          scrollToY(0, true);
          // The button hides at the top: keep the focus on the page heading so the next Tab continues from there
          const head = document.querySelector<HTMLElement>('#main h1');
          if (head) { head.tabIndex = -1; head.focus({ preventScroll: true }); }
        },
      }, miniIcon('up', 'rec-up-ic'), t('common.toTop')),
      h('button', { class: 'btn', type: 'button', onclick: close }, t('common.close'))));
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
}

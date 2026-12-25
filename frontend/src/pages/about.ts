// About page: version, server, license, and what is new in each version (the changelog of the UI language, docs/<lang>/changelog.md).
// The changelog is a separate chunk per language (dynamic import), loaded only when this page is opened in that language.
// v1.0 (AB-1): the newest version shows its lead paragraph and its first three bullets, then "Show all (n)"; the earlier versions
// stay folded as before.
import '../styles/about.css';
import { pageHead } from '../components/common.ts';
import { foldEntry } from '../domain/about-fold.ts';
import { blocks, inlineTokens, type Block, type ChangelogEntry } from '../domain/changelog.ts';
import { t, uiLang } from '../i18n/index.ts';
import { onRouteChange, render } from '../state/actions.ts';
import { onClearUserData, S } from '../state/store.ts';
import { h } from '../utils/dom.ts';

type Lang = ReturnType<typeof uiLang>;

/** One chunk per language (literal imports, so the build splits them); only the one of the UI language is loaded */
const SOURCES: Record<Lang, () => Promise<{ default: ChangelogEntry[] }>> = {
  en: () => import('virtual:changelog/en'),
  zh: () => import('virtual:changelog/zh'),
  ja: () => import('virtual:changelog/ja'),
};
const data = new Map<Lang, ChangelogEntry[]>();
const loading = new Set<Lang>();
const failed = new Set<Lang>();

function load(lang: Lang): void {
  if (data.has(lang) || loading.has(lang) || failed.has(lang)) return;
  loading.add(lang);
  // An answer for a language that is no longer shown is kept for later and draws nothing
  const done = (): void => {
    loading.delete(lang);
    if (S.route.name === 'about' && uiLang() === lang) render();
  };
  SOURCES[lang]().then((m) => {
    data.set(lang, m.default);
    done();
  }, () => {
    failed.add(lang);
    done();
  });
}

// A failure stays on the page; opening the page again tries again
onRouteChange((from, to) => { if (to.name === 'about' && from.name !== 'about') failed.clear(); });

/** One line of Markdown as DOM: text, bold and emphasis (with links and code inside), inline code; links become text (they point into the repository, not the app). */
function inline(text: string): Array<Node | string> {
  return inlineTokens(text).map((tok) => {
    switch (tok.kind) {
      case 'bold':
        return h('strong', null, inline(tok.text));
      case 'em':
        return h('em', null, inline(tok.text));
      case 'code':
        return h('code', null, tok.text);
      case 'link':
        return /^https:\/\//.test(tok.href) ? h('a', { href: tok.href, target: '_blank', rel: 'noopener noreferrer' }, tok.text) : tok.text;
      default:
        return tok.text;
    }
  });
}

function blockEls(bs: readonly Block[]): HTMLElement[] {
  return bs.map((b) => b.kind === 'para'
    ? h('p', null, inline(b.text))
    : h('ul', null, b.items.map((it) => h('li', null, inline(it.text),
      it.children.length ? h('ul', null, it.children.map((c) => h('li', null, inline(c)))) : null))));
}

function entryBody(e: ChangelogEntry): HTMLElement {
  return h('div', { class: 'ab-body' }, blockEls(blocks(e.lines)));
}

/** The newest version is open in two steps (AB-1): the lead and three bullets, "Show all (n)" for the rest (kept across redraws) */
let showAllNewest = false;
/** The earlier versions that are open (kept across redraws: the menu, a language change) */
const openVersions = new Set<string>();
onClearUserData(() => {
  showAllNewest = false;
  openVersions.clear();
});

function newestBody(e: ChangelogEntry): HTMLElement {
  const all = blocks(e.lines);
  const f = foldEntry(all);
  const body = h('div', { class: 'ab-body', id: 'ab-newest' }, blockEls(f.folded && !showAllNewest ? f.shown : all));
  if (!f.folded) return body;
  const btn = h('button', {
    type: 'button', class: 'btn quiet ab-more', id: 'ab-more', 'aria-expanded': String(showAllNewest), 'aria-controls': 'ab-newest',
    onclick: () => {
      showAllNewest = !showAllNewest;
      body.replaceChildren(...blockEls(showAllNewest ? all : f.shown));
      btn.setAttribute('aria-expanded', String(showAllNewest));
      btn.textContent = t(showAllNewest ? 'common.collapse' : 'about.showAll', { n: f.total });
    },
  }, t(showAllNewest ? 'common.collapse' : 'about.showAll', { n: f.total }));
  return h('div', { class: 'ab-newest' }, body, btn);
}

/** "This version" only when the server really runs it (0.5 and 0.5.0 are the same version) */
const running = (e: ChangelogEntry): boolean => !!S.info.version && (S.info.version === e.version || S.info.version === e.version + '.0');

function versionHead(e: ChangelogEntry): Array<HTMLElement | string> {
  return [h('span', { class: 'ab-ver num' }, 'v' + e.version), e.date ? h('span', { class: 'ab-date num' }, e.date) : ''];
}

/** An earlier version: folded until it is opened */
function olderEntry(e: ChangelogEntry): HTMLElement {
  const el = h('details', {
    class: 'ab-entry', open: openVersions.has(e.version),
    ontoggle: () => {
      if (el.open) openVersions.add(e.version);
      else openVersions.delete(e.version);
    },
  },
  h('summary', null, versionHead(e), running(e) ? h('span', { class: 'ab-tag' }, t('about.current')) : null), entryBody(e));
  return el;
}

function news(): HTMLElement {
  const panel = h('section', { class: 'panel ab-news', 'aria-labelledby': 'ab-news-h' },
    h('h2', { id: 'ab-news-h' }, t('about.news')),
    h('p', { class: 'dim ab-lead' }, t('about.newsLead')));
  const lang = uiLang();
  const entries = data.get(lang);
  if (!entries) {
    load(lang);
    panel.append(failed.has(lang)
      ? h('div', { class: 'err', role: 'alert' }, h('p', null, t('about.failed')),
        h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', id: 'ab-reload', onclick: () => window.location.reload() }, t('app.reload'))))
      : h('p', { class: 'dim', role: 'status' }, t('about.loading')));
    return panel;
  }
  const [first, ...rest] = entries;
  if (!first) {
    panel.append(h('p', { class: 'empty' }, t('about.empty')));
    return panel;
  }
  // The newest version is open; the earlier ones are folded so the page stays short.
  panel.append(h('article', { class: 'ab-entry ab-first' },
    h('h3', null, versionHead(first), running(first) ? h('span', { class: 'ab-tag' }, t('about.current')) : null),
    newestBody(first)));
  if (rest.length) {
    panel.append(h('h3', { class: 'ab-older-h' }, t('about.older')),
      ...rest.map(olderEntry));
  }
  return panel;
}

export function renderAbout(): HTMLElement {
  const facts = h('dl', { class: 'ab-facts props' },
    h('dt', null, t('about.version')), h('dd', { class: 'num' }, S.info.version ? 'v' + S.info.version : '—'),
    S.info.arch ? [h('dt', null, t('about.server')), h('dd', { class: 'num' }, S.info.arch)] : null,
    h('dt', null, t('about.license')), h('dd', null, t('about.licenseValue')),
    // The OFL text of the blackboard-mode font ships with the frontend (public/fonts/Xiaolai-OFL.txt)
    h('dt', null, t('about.fontCredit')), h('dd', null, h('a', { class: 'ab-link', href: '/fonts/Xiaolai-OFL.txt', target: '_blank', rel: 'noopener noreferrer' }, t('about.fontValue'))));
  return h('div', { class: 'page page-about' },
    pageHead(t('about.title')),
    h('section', { class: 'panel ab-intro' }, h('p', null, t('about.lead')), facts),
    news());
}

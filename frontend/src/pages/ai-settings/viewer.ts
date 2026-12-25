// AI settings page, the read-only viewer of one user's chats and memories (every view is written to the activity log by the AI
// service). v1.3: the viewer shows the branch the user is viewing; a message with other versions (a regenerated answer, an edited
// question) has a small version switcher that loads the branch through that version ("at"), which only changes this view and
// never what the user sees. Administrators can see which connection answered a message. Deleting works as before.
import { fetchAiUser } from '../../api/ai.ts';
import { adminChat, clearAiData } from '../../api/ai-admin.ts';
import { markdownEl } from '../../components/ai-render.ts';
import { iconButton } from '../../components/icon-button.ts';
import { miniIcon } from '../../components/mini-icons.ts';
import { footerOf } from '../../domain/ai-chat.ts';
import { createLatest } from '../../domain/ai-reads.ts';
import { focusAfterClear } from '../../domain/ai-settings.ts';
import { aiCodeText, errorText } from '../../i18n/errors.ts';
import { t } from '../../i18n/index.ts';
import type { AiAdminUserDetail, AiAdminUserRow, AiChatDetail, AiMessage } from '../../types/api.ts';
import { ask, dialogTitleId } from '../../utils/dialog.ts';
import { h, type Child } from '../../utils/dom.ts';
import { matches, PHONE_MQ } from '../../utils/media.ts';
import { toast } from '../../utils/toast.ts';
import { chatTitleEl, chatTitleText, reasoningEl, userBody, whoLine } from '../ai.ts';
import { jobTime } from '../../domain/ai-settings.ts';
import { aiDown } from './status.ts';
import { num, when } from './state.ts';
import { registerBackLayer, syncBack } from '../../state/app-back.ts';

/** A message that has other versions (2 or more): previous / next, "Version 2 of 3"; only this view changes */
function versionSwitch(m: AiMessage, show: (at: number, dir: 'back' | 'fwd') => void): HTMLElement | null {
  const v = m.versions;
  if (!v || v.length < 2) return null;
  const i = v.indexOf(m.id);
  const prev = i > 0 ? v[i - 1] : undefined;
  const next = i >= 0 && i < v.length - 1 ? v[i + 1] : undefined;
  const btn = (label: string, to: number | undefined, icon: 'back' | 'fwd'): HTMLButtonElement => {
    const b = iconButton({ icon, label, onClick: () => to !== undefined && show(to, icon) });
    b.disabled = to === undefined;
    b.dataset.vsw = icon;
    return b;
  };
  return h('div', { class: 'ais-vsw', role: 'group', 'aria-label': t('ai.version.of', { n: i + 1, total: v.length }) },
    btn(t('ai.version.prev'), prev, 'back'),
    h('span', { class: 'ais-vsw-n' }, t('ai.version.of', { n: i + 1, total: v.length })),
    btn(t('ai.version.next'), next, 'fwd'));
}

/** The line above a message as AI Chat has it, but a question carries the user's name: "You" would be the administrator */
function viewerWho(m: AiMessage, userName: string): HTMLElement {
  const line = whoLine(m, 'api', jobTime);
  const mark = m.role === 'user' ? line.querySelector<HTMLElement>('.ai-who-mark') : null;
  if (mark) {
    mark.textContent = userName;
    mark.title = userName;
    mark.classList.add('vw-who');
  }
  return line;
}

function viewerMessage(m: AiMessage, userName: string, show: (at: number, dir: 'back' | 'fwd') => void, open: Map<number, boolean>): HTMLElement {
  const user = m.role === 'user';
  const f = footerOf(m);
  const foot = !f ? null
    : f.kind === 'writing' ? t('ai.writing')
      : f.kind === 'stopped' ? t('ai.status.stopped')
        : f.kind === 'error' ? t('ai.status.error', { reason: aiCodeText(f.code) })
          : f.kind === 'noAnswer' ? t('ai.status.noAnswer', { reason: aiCodeText(f.code) })
            : t('ai.status.truncated');
  return h('li', { class: 'ai-msg ' + (user ? 'user' : 'assistant') },
    viewerWho(m, userName),
    m.connection ? h('span', { class: 'tag k ais-vconn' }, m.connection) : null,
    versionSwitch(m, show),
    user ? null : reasoningEl(m, { idBase: 'ais-rs', userOpen: open.get(m.id), onToggle: (o) => open.set(m.id, o) }),
    ...(user ? userBody(m) : [markdownEl(m.content)]),
    foot ? h('p', { class: 'ai-foot' + (m.status === 'error' ? ' bad' : '') }, foot) : null);
}

/** One-pane layout (below 720 px): the chat pane hides the list, so the chat is its own level */
const ONE_PANE_MQ = '(max-width: 719.98px)';

/** What the edge swipe and the back core need from the open viewer (one at a time) */
export interface ViewerHandle {
  dialog: HTMLDialogElement;
  /** 'chat' only where the pane hides the list (one-pane, Chats tab, a chat open); else 'list' */
  level: () => 'list' | 'chat';
  /** Chat level to list level (no-op at list level) */
  backToList: () => void;
  /** The viewer's own menu is open: a swipe would only close the menu, so there is none */
  busy: () => boolean;
  /** The panes for the swipe (null while the detail is not drawn or no chat pane exists); `listScroll` = the list's saved scroll */
  panes: () => { body: HTMLElement; list: HTMLElement; chat: HTMLElement; listScroll: number } | null;
}

let current: ViewerHandle | null = null;

/** The open viewer, or null */
export function activeViewer(): ViewerHandle | null {
  return current;
}

// v3.3: the chat level of a one-pane viewer is a back-handled layer (back = chat list)
registerBackLayer({
  id: 'viewerChat',
  isOpen: () => current?.level() === 'chat',
  close: () => current?.backToList(),
});

/** Level changes, opening and closing reach the back core (Android depth, iOS swipe arming) */
function notifyViewer(): void {
  syncBack();
}

/** The read-only viewer of a user's chats and memories (every view is written to the System log by the AI service) */
export async function openViewer(u: AiAdminUserRow, onChanged: () => void): Promise<void> {
  const titleId = dialogTitleId();
  let detail: AiAdminUserDetail | null = null;
  let err: unknown = null;
  let vtab: 'chats' | 'memories' = 'chats';
  let chat: AiChatDetail | null = null;
  let chatId: number | null = null;
  let chatErr: unknown = null;
  // A late answer of a chat (or version) that is no longer the picked one is dropped: Delete acts on the picked one
  const chatReads = createLatest();
  let busy = false;
  // v1.3: the reader's own open / closed choice of each reasoning block
  const reasoningOpen = new Map<number, boolean>();
  // PHONE: a full-screen sheet with a back chevron, the title and ×; the delete buttons become a trash icon (the open chat)
  // and a "Clear…" menu (all chats, all memories). Wider screens keep the dialog with its buttons at the bottom.
  let menuOpen = false;
  const phoneMq = typeof window.matchMedia === 'function' ? window.matchMedia(PHONE_MQ) : null;
  const d = h('dialog', { class: 'dlg-viewer', 'aria-labelledby': titleId });
  const onePaneMq = typeof window.matchMedia === 'function' ? window.matchMedia(ONE_PANE_MQ) : null;
  // The list scroll position when a chat is opened, restored on the way back
  let listScroll = 0;
  const bodyEl = (): HTMLElement | null => d.querySelector<HTMLElement>('.vw-body');
  const twoPanes = (): boolean => onePaneMq?.matches !== true;
  const level = (): 'list' | 'chat' => (onePaneMq?.matches === true && vtab === 'chats' && chatId != null && detail != null ? 'chat' : 'list');

  const loadDetail = async (): Promise<void> => {
    try {
      detail = await fetchAiUser(u.id);
      err = null;
      if (chatId != null && !detail.chats.some((c) => c.id === chatId)) {
        chatReads.cancel();
        chatId = null;
        chat = null;
      }
    } catch (e) {
      if (aiDown(e)) {
        d.close();
        return;
      }
      err = e;
    }
    draw();
  };
  /** After a chat was opened: the back button where there is one, else the row of the list (both panes are visible) */
  const focusOpened = (id: number): void => {
    const back = document.getElementById('vw-back');
    (back?.getClientRects().length ? back : document.getElementById(`vw-c-${id}`))?.focus({ preventScroll: true });
  };
  const openChat = async (id: number): Promise<void> => {
    if (chatId == null) listScroll = bodyEl()?.scrollTop ?? 0;
    chatId = id;
    chat = null;
    chatErr = null;
    const newest = chatReads.begin();
    draw();
    focusOpened(id);
    try {
      const got = await adminChat(u.id, id);
      if (!newest()) return;
      chat = got;
    } catch (e) {
      if (!newest()) return;
      if (aiDown(e)) {
        d.close();
        return;
      }
      chatErr = e;
    }
    draw();
    focusOpened(id);
  };
  /** Shows the branch through another version of message `i`. The old one stays until the answer is there, then that message
   *  is at the same place on the screen again, so two versions can be compared */
  const openVersion = async (at: number, i: number, dir: 'back' | 'fwd'): Promise<void> => {
    const id = chatId;
    if (id == null) return;
    const li = (): HTMLElement | null => d.querySelector<HTMLElement>(`.ai-msgs > li:nth-child(${i + 1})`);
    const top = (): number => li()?.getBoundingClientRect().top ?? 0;
    const newest = chatReads.begin();
    d.querySelector('.ai-msgs')?.setAttribute('aria-busy', 'true');
    let was = 0;
    try {
      const got = await adminChat(u.id, id, at);
      if (!newest()) return;
      was = top();
      chat = got;
    } catch (e) {
      if (!newest()) return;
      if (aiDown(e)) {
        d.close();
        return;
      }
      chat = null;
      chatErr = e;
    }
    draw();
    const scroller = twoPanes() ? d.querySelector<HTMLElement>('.vw-chat') : bodyEl();
    if (chat && scroller) scroller.scrollTop += top() - was;
    const btn = li()?.querySelector<HTMLButtonElement>(`[data-vsw="${dir}"]:not(:disabled)`) ?? li()?.querySelector<HTMLButtonElement>('[data-vsw]:not(:disabled)');
    if (btn) btn.focus({ preventScroll: true });
    else focusOpened(id);
  };
  const clear = async (what: 'chat' | 'chats' | 'memories'): Promise<void> => {
    const dt = detail;
    if (!dt || busy) return;
    const picked = what === 'chat' ? dt.chats.find((c) => c.id === chatId) : undefined;
    const title = picked ? chatTitleText(picked) : what === 'chat' ? t('ai.new') : '';
    const body = what === 'chat'
      ? t('ai.set.user.clearChat.ask', { title, name: u.username })
      : what === 'chats'
        ? t('ai.set.user.clearChats.ask', { n: dt.chats.length, name: u.username })
        : t('ai.set.user.clearMemories.ask', { n: dt.memories.length, name: u.username });
    const heading = t(what === 'chat' ? 'ai.set.user.clearChat' : what === 'chats' ? 'ai.set.user.clearChats' : 'ai.set.user.clearMemories');
    if (!(await ask({ title: heading, body, ok: t('ai.set.user.clearOk'), danger: true }))) return;
    busy = true;
    draw();
    try {
      await clearAiData(what === 'chat' && chatId != null ? { userId: u.id, what: 'chat', chatId } : { userId: u.id, what: what === 'memories' ? 'memories' : 'chats' });
      toast(t('ai.set.user.cleared'));
      if (what !== 'memories') {
        chatReads.cancel();
        chatId = null;
        chat = null;
      }
    } catch (e) {
      if (aiDown(e)) {
        d.close();
        return;
      }
      toast(errorText(e), 6000);
    }
    busy = false;
    await loadDetail();
    // The button that had the focus is gone (the dialog was drawn again): keep it inside the dialog
    document.getElementById(focusAfterClear(what, detail?.chats.map((c) => c.id) ?? []))?.focus();
    onChanged();
  };

  const backToList = (): void => {
    const was = chatId;
    chatReads.cancel();
    chatId = null;
    chat = null;
    draw();
    const b = bodyEl();
    if (b) b.scrollTop = listScroll;
    if (was != null) document.getElementById(`vw-c-${was}`)?.focus({ preventScroll: true });
  };

  /** What the chat pane shows: a redraw of the same thing keeps its scroll position */
  const shown = (): string => `${vtab}|${chatId ?? ''}|${chat ? 'chat' : ''}`;
  let drawn = '';
  function draw(): void {
    const at = (sel: string): number => d.querySelector(sel)?.scrollTop ?? 0;
    const was = { body: at('.vw-body'), list: at('.vw-list'), chat: at('.vw-chat') };
    const same = drawn === shown();
    drawNow();
    drawn = shown();
    const back = (sel: string, y: number): void => {
      const el = d.querySelector(sel);
      if (el && y) el.scrollTop = y;
    };
    back('.vw-list', was.list);
    if (same) {
      back('.vw-body', was.body);
      back('.vw-chat', was.chat);
    }
    d.dataset.vwLevel = level();
    notifyViewer();
  }

  function drawNow(): void {
    const dt = detail;
    const phone = matches(PHONE_MQ);
    const closeBtn = iconButton({ icon: 'x', label: t('common.close'), onClick: () => d.close() });
    closeBtn.classList.add('vw-close');
    const openChat1 = phone && dt != null && vtab === 'chats' && chatId != null;
    let back: HTMLButtonElement | null = null;
    if (openChat1) {
      back = iconButton({ icon: 'back', label: t('ai.back'), onClick: backToList });
      back.id = 'vw-back';
    }
    const tools: Child[] = [];
    if (phone && dt && (dt.chats.length || dt.memories.length)) {
      if (openChat1) {
        const trash = iconButton({ icon: 'trash', tone: 'danger', label: t('ai.set.user.clearChat'), onClick: () => void clear('chat') });
        trash.disabled = busy;
        tools.push(trash);
      }
      const more = iconButton({ icon: 'more', label: t('ai.set.user.clearMenu'), onClick: () => {
        menuOpen = !menuOpen;
        draw();
        document.getElementById('vw-more')?.focus();
      } });
      more.id = 'vw-more';
      more.classList.add('vw-more');
      more.setAttribute('aria-haspopup', 'menu');
      more.setAttribute('aria-expanded', String(menuOpen));
      more.disabled = busy;
      tools.push(more);
    }
    const head = h('div', { class: 'vw-head' },
      back,
      h('h3', { id: titleId }, t('ai.set.user.title', { name: u.username })),
      phone ? null : h('span', { class: 'tag k' }, t('ai.set.user.readOnly')),
      ...tools,
      closeBtn);
    if (!dt) {
      d.replaceChildren(head, err
        ? h('div', { class: 'err', role: 'alert' }, h('p', null, t('ai.set.user.err', { reason: errorText(err) })))
        : h('p', { class: 'dim', role: 'status' }, t('common.loading')));
      return;
    }
    const tabBtn = (which: 'chats' | 'memories', label: string): HTMLElement => h('button', {
      type: 'button', id: `vw-tab-${which}`, 'aria-pressed': String(vtab === which),
      onclick: () => {
        vtab = which;
        draw();
        document.getElementById(`vw-tab-${which}`)?.focus();
      },
    }, label);
    // The "Clear…" menu (PHONE): the two bulk deletes, in red text; each still asks first
    const menu = phone && menuOpen
      ? h('div', { class: 'vw-menu', role: 'menu', 'aria-label': t('ai.set.user.clearMenu') },
        dt.chats.length ? h('button', { type: 'button', role: 'menuitem', class: 'vw-menu-i', onclick: () => {
          menuOpen = false;
          void clear('chats');
        } }, t('ai.set.user.clearChats')) : null,
        dt.memories.length ? h('button', { type: 'button', role: 'menuitem', class: 'vw-menu-i', onclick: () => {
          menuOpen = false;
          void clear('memories');
        } }, t('ai.set.user.clearMemories')) : null)
      : null;
    let body: Child;
    if (!dt.chats.length && !dt.memories.length) {
      body = h('p', { class: 'ais-note' }, t('ai.set.user.noData'));
    } else if (vtab === 'memories') {
      body = dt.memories.length
        ? h('ul', { class: 'vw-mems' }, dt.memories.map((m) => h('li', null,
          h('span', { class: 'ai-mem-src', role: 'img', 'aria-label': t(m.source === 'chat' ? 'ai.mem.source.chat' : 'ai.mem.source.manual') },
            miniIcon(m.source === 'chat' ? 'chat' : 'pencil', 'ai-mi')),
          h('span', null, m.content))))
        : h('p', { class: 'ais-note' }, t('ai.mem.empty'));
    } else {
      const list = h('ul', { class: 'vw-chats' }, dt.chats.map((c) => h('li', null, h('button', {
        type: 'button', class: 'ai-chat-open' + (c.id === chatId ? ' on' : ''), id: `vw-c-${c.id}`, 'aria-current': c.id === chatId ? 'true' : null,
        onclick: () => void openChat(c.id),
      }, chatTitleEl(c), h('span', { class: 'ai-chat-at' }, when(c.updatedAt))))));
      const pane = chatId == null
        ? h('p', { class: 'ais-note vw-pick' }, t('ai.set.user.pick'))
        : chatErr
          ? h('div', { class: 'err', role: 'alert' }, h('p', null, t('ai.set.user.err', { reason: errorText(chatErr) })))
          : !chat
            ? h('p', { class: 'dim', role: 'status' }, t('common.loading'))
            : h('div', null,
              chat.messages.some((m) => (m.versions?.length ?? 0) > 1) ? h('p', { class: 'ais-note ais-vnote' }, t('ai.set.viewer.branch')) : null,
              h('ol', { class: 'ai-msgs' }, chat.messages.map((m, i) => viewerMessage(m, u.username, (at, dir) => void openVersion(at, i, dir), reasoningOpen))));
      body = h('div', { class: 'vw-panes ' + (chatId == null ? 'on-list' : 'on-chat') },
        h('div', { class: 'vw-list' }, dt.chats.length ? list : h('p', { class: 'ais-note' }, t('ai.empty'))),
        h('div', { class: 'vw-chat' },
          // The back control is in the header on PHONE; below 720 px (not PHONE) it stays above the chat
          phone ? null : h('button', { class: 'btn quiet vw-back', id: 'vw-back', type: 'button', onclick: backToList }, miniIcon('back', 'ai-mi'), t('ai.back')),
          pane));
    }
    d.replaceChildren(head,
      ...(menu ? [menu] : []),
      h('div', { class: 'seg vw-tabs', role: 'group' },
        tabBtn('chats', `${t('ai.set.user.chats')} (${num(dt.chats.length)})`),
        tabBtn('memories', `${t('ai.set.user.memories')} (${num(dt.memories.length)})`)),
      // From 720 px up the list and the chat scroll on their own
      h('div', { class: 'vw-body' + (vtab === 'chats' && (dt.chats.length || dt.memories.length) ? ' vw-two' : '') }, body),
      // PHONE has no bottom row (the duplicate Close and the red buttons moved to the header)
      ...(phone ? [] : [h('div', { class: 'acts vw-acts' },
        vtab === 'chats' && chatId != null
          ? h('button', { class: 'btn danger', type: 'button', disabled: busy, onclick: () => void clear('chat') }, t('ai.set.user.clearChat'))
          : null,
        dt.chats.length ? h('button', { class: 'btn danger', type: 'button', disabled: busy, onclick: () => void clear('chats') }, t('ai.set.user.clearChats')) : null,
        dt.memories.length ? h('button', { class: 'btn danger', type: 'button', disabled: busy, onclick: () => void clear('memories') }, t('ai.set.user.clearMemories')) : null)]));
  }

  // A turn of the phone between portrait and landscape (or a resize across 600 px) draws the other layout
  const onMq = (): void => {
    menuOpen = false;
    draw();
  };
  phoneMq?.addEventListener('change', onMq);
  // the chat level depends on the one-pane width (720 px): a turn across it redraws, so back depth and swipe follow
  onePaneMq?.addEventListener('change', onMq);
  // A tap outside the menu closes it; so does Escape (before it closes the sheet)
  d.addEventListener('click', (e) => {
    if (menuOpen && !(e.target as Element | null)?.closest('.vw-menu, .vw-more')) {
      menuOpen = false;
      draw();
    }
  });
  d.addEventListener('cancel', (e) => {
    if (menuOpen) {
      e.preventDefault();
      menuOpen = false;
      draw();
      document.getElementById('vw-more')?.focus();
      return;
    }
    // Esc at chat level goes back to the chat list; the sheet stays
    if (level() === 'chat') {
      e.preventDefault();
      backToList();
    }
  });
  const handle: ViewerHandle = {
    dialog: d,
    level,
    backToList: () => {
      if (level() === 'chat') backToList();
    },
    busy: () => menuOpen,
    panes: () => {
      const body = bodyEl();
      const list = d.querySelector<HTMLElement>('.vw-list');
      const chatPane = d.querySelector<HTMLElement>('.vw-chat');
      return body && list && chatPane ? { body, list, chat: chatPane, listScroll } : null;
    },
  };
  current = handle;
  d.addEventListener('close', () => {
    if (current === handle) {
      current = null;
      notifyViewer();
    }
    phoneMq?.removeEventListener('change', onMq);
    onePaneMq?.removeEventListener('change', onMq);
    d.remove();
    document.getElementById(`ais-view-${u.id}`)?.focus();
  });
  draw();
  document.body.append(d);
  if (typeof d.showModal === 'function') d.showModal();
  else d.setAttribute('open', '');
  // the first draw ran before the dialog was open: arm the swipe / count the level now, not only after the detail loads
  notifyViewer();
  d.querySelector<HTMLElement>('.vw-close')?.focus();
  await loadDetail();
}

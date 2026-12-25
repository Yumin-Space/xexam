// Application state: one typed module-level object. Page-local UI state (filters, open panels, a pending upload preview)
// lives in module-level variables of the page file itself; only state shared between pages lives here.
import type {
  AiService, AttemptKind, AttemptRequest, AuthUser, Bank, BankCategory, BanksResponse, BankSummary, HistoryEntry, Info, Mode, Progress, Question, RecordDetail, RecordsResponse, RecordSummary, SavedRow, Settings, StudyDay,
} from '../types/api.ts';
import type { Away } from './saved-sync.ts';
import type { UnsavedState } from './unsaved.ts';
import { sheetKey, type Choice } from '../domain/choice.ts';
import { poolOf, type Answer } from '../domain/grading.ts';
import type { Lang } from '../domain/language.ts';
import type { Strikes } from '../domain/strike.ts';
import { type Route } from '../router.ts';
import { firstPaintSettings } from './settings-cache.ts';
import { resetAiStatus } from './ai.ts';
import { mayDownloadBanks, mayManageBanks, mayOpenBanks } from './bank-access.ts';

export type Phase = 'loading' | 'fatal' | 'ready';

/**
 * A page shown instead of the app: the sign-in page, or "choose a new password" (the default or initial password must be
 * replaced before anything else works), or (v2.6) "set a username" (an existing user without a display name). null = the app itself.
 */
export type AuthView = 'signin' | 'password' | 'name' | null;

/** Why the sign-in page is shown, when there is something to say about it */
export type AuthNote = 'signedOut' | 'expired' | null;

/** An exam or a practice in progress */
export interface Session {
  qs: Question[];
  answers: Record<string, Answer>;
  flags: Set<string>;
  idx: number;
  /** Seconds already used before the last save */
  base: number;
  /** Start time (milliseconds) of this page load */
  t0: number;
  mode: Mode;
  sheets: string[];
  /** v3.9: what was chosen for it: the next set comes from the same choice (a set of earlier questions has the one of the set before) */
  choice?: Choice | null;
  /** v0.6.5: an exam (feedback after submitting) or a practice (each question checked right away) */
  kind: AttemptKind;
  /** Practice: ids of the questions already checked (locked, feedback shown). Always empty in an exam. */
  checked: Set<string>;
  /** v0.9: the session key (32 lower-case hex) and the start time (unix seconds) that tie the session to its AI chat and record */
  key: string;
  startedAt: number;
  /** v1.1 (TL-2): the time limit of a timed exam in seconds (null = untimed, and always null for a practice) */
  limit: number | null;
  /** The 30-minute notice was shown (TL-4); saved with the session */
  warned: boolean;
  /** The time ran out (TL-5); saved with the session, so a reload can never continue answering */
  timeUp: boolean;
  /** v2.6: the language the questions are wanted in during this session (starts from the default setting; the quiz switch changes only this) */
  lang: Lang;
  /** v3.4: the user's crossed-out options per question (never an answer) */
  strikes: Strikes;
  /** v3.8: the clock stands still at `base` (the session goes on elsewhere or has ended there, the page is covered) */
  stopped?: boolean;
}

export interface ResultRow {
  q: Question;
  ans: Answer;
  correct: boolean;
  /** v1.1 (TL-7): an exam question that was not completed (no answer, not correct); never set for a practice */
  unanswered?: boolean;
}

export interface ResultState {
  results: ResultRow[];
  seconds: number;
  mode: Mode;
  /** v3.9: the choice of its session */
  choice?: Choice | null;
  prev: HistoryEntry | null;
  /** Id of the saved exam record (null if saving failed or it could not be identified) */
  recordId: number | null;
  /** Questions left out of the score because they no longer exist (their bank was deleted during the exam) */
  notCounted: number;
  /** Exam or practice: the result page names it, and "take it again" starts the same kind */
  kind: AttemptKind;
  /** v0.9: the session this result came from (AI hints and explanations of the result page belong to its chat) */
  key: string;
  startedAt: number;
  /** v1.1 (TL-7): the limit of a timed exam in seconds, null for an untimed exam and a practice */
  limit: number | null;
  /** v1.1: how the exam ended; null for a practice */
  ended: 'submit' | 'timeUp' | null;
  /** v1.3 (A1): set while the result is not saved (the request kept for the banner's retry); gone once it is saved and the "saved" line has shown */
  unsaved?: {
    body: AttemptRequest;
    state: UnsavedState;
    /** v3.8: when it was finished (ms) */
    finishedAt: number;
    /** v3.8: it is kept in unsent-results.ts and sent by itself (else the answers are still the saved, unfinished copy) */
    auto: boolean;
    /** v3.8: the time ran out while the server gave no answer: as in unsent-results.ts */
    ask?: boolean;
    rev?: number;
  };
}

export interface SetupConfig {
  mode: Mode;
  /** Selected sheets, as sheetKey(bankId, sheetName); null = not initialised yet */
  selected: Set<string> | null;
  /** Sheet keys seen last time (to auto-select sheets that appear later) */
  known: string[];
  count: number | null;
  shuffle: boolean;
}

export interface AppState {
  phase: Phase;
  /** The signed-in user (null before the sign-in is known and after signing out) */
  user: AuthUser | null;
  authView: AuthView;
  authNote: AuthNote;
  /**
   * The sign-in page: the username of an enabled administrator that still has the default password (GET /api/auth/state,
   * nobody signed in), else null
   */
  defaultAdmin: string | null;
  /** Why loading failed (an ApiError or anything else; shown with errorText) */
  fatal: unknown;
  route: Route;
  /** Whether the navigation menu (dropdown under the menu button) is open */
  navOpen: boolean;
  settings: Settings;
  info: Info;
  /** All active questions of all banks */
  bank: Bank | null;
  banks: BankSummary[];
  /** v3.1: bank categories in (sort, id) order */
  categories: BankCategory[];
  progress: Progress | null;
  /** Exam records, newest first (null until loaded) */
  records: RecordSummary[] | null;
  recordsRetention: number;
  /** v3.9: the study days as the server counts them; null: an older server, they are counted from the records (domain/week.ts) */
  days: StudyDay[] | null;
  /** Exam detail already fetched, by record id */
  recordCache: Map<number, RecordDetail>;
  cfg: SetupConfig;
  session: Session | null;
  /** v3.8: the open quiz goes on on another device / in another window, or has ended there: the quiz page is covered */
  away: Away | null;
  /** v3.8: the unfinished sessions of the account as the server last listed them (this browser's own copy is in localStorage) */
  unfinished: SavedRow[];
  result: ResultState | null;
  rvFilter: 'wrong' | 'open' | 'all';
  timer: number | null;
  /**
   * v1.1 (BT-2): the state of ai-service as the main service reports it (`GET /api/auth/state` `aiService`, administrators
   * only), null = not known or not an administrator; the admin badges take their reason from it
   */
  aiService: AiService | null;
}

export const S: AppState = {
  phase: 'loading',
  user: null,
  authView: null,
  authNote: null,
  defaultAdmin: null,
  fatal: null,
  route: { name: 'home' },
  navOpen: false,
  settings: firstPaintSettings(),
  info: { version: '', arch: '', canShutdown: false },
  bank: null,
  banks: [],
  categories: [],
  progress: null,
  records: null,
  recordsRetention: 500,
  days: null,
  recordCache: new Map(),
  cfg: { mode: 'all', selected: null, known: [], count: null, shuffle: false },
  session: null,
  away: null,
  unfinished: [],
  result: null,
  rvFilter: 'wrong',
  timer: null,
  aiService: null,
};

export { sheetKey };

export const questionSheetKey = (q: Pick<Question, 'bank' | 'sheet'>): string => sheetKey(q.bank, q.sheet);

/** The current scope the questions are drawn from */
export function pool(): Question[] {
  if (!S.bank || !S.cfg.selected) return [];
  return poolOf(S.bank.questions, S.cfg.selected, S.cfg.mode, S.progress, questionSheetKey);
}

/** Keys of every sheet that has usable questions, in bank order */
export function usableSheetKeys(): string[] {
  return S.banks.flatMap((b) => b.sheets.filter((s) => s.usable > 0).map((s) => sheetKey(b.id, s.name)));
}

/** The banks changed (after load, import or delete): keep the selection in sync - vanished sheets are removed. v2.4 (owner):
 *  nothing is ticked by default, neither on opening Home nor for a bank that appears later; the user ticks what to use. */
export function syncSelection(): void {
  const keys = usableSheetKeys();
  const c = S.cfg;
  if (!c.selected) {
    c.selected = new Set<string>();
  } else {
    for (const k of [...c.selected]) if (!keys.includes(k)) c.selected.delete(k);
  }
  c.known = keys;
}

/**
 * v3.8: ticks exactly the usable sheets of one bank for Exam & practice (mode "all questions"); false when the bank is not in the
 * list. Only for a button that names the bank: banks are never ticked by themselves.
 */
export function selectBank(id: number): boolean {
  const bank = S.banks.find((b) => b.id === id);
  if (!bank) return false;
  S.cfg.selected = new Set(bank.sheets.filter((s) => s.usable > 0).map((s) => sheetKey(bank.id, s.name)));
  S.cfg.mode = 'all';
  return true;
}

export function setBankData(bank: Bank, banks: BankSummary[], categories?: BankCategory[]): void {
  S.bank = bank;
  S.banks = banks;
  if (categories) S.categories = categories;
  syncSelection();
}

/** v3.5: the questions without those of a deleted bank, or of some deleted sheets of it */
export function withoutDeleted(bank: Bank, id: number, sheets?: readonly string[]): Bank {
  return { ...bank, questions: bank.questions.filter((q) => q.bank !== id || (sheets != null && !sheets.includes(q.sheet))) };
}

/** v3.4: takes the fresh bank list a category / import call answers with (the banks page and the category picker share it) */
export function applyBankList(r: BanksResponse): void {
  if (S.bank) setBankData(S.bank, r.banks, r.categories);
  else {
    S.banks = r.banks;
    S.categories = r.categories;
  }
}

export function bankById(id: number): BankSummary | undefined {
  return S.banks.find((b) => b.id === id);
}

/** Bank ids of a list of questions, in order of first appearance */
export function bankIdsOf(qs: readonly Pick<Question, 'bank'>[]): number[] {
  return [...new Set(qs.map((q) => q.bank))];
}

/** Whether the signed-in user is an administrator (manages every question bank and the users) */
export function isAdmin(): boolean {
  return S.user?.role === 'admin';
}

/**
 * Whether the signed-in user may open Question banks (v0.6.5): administrators, and plain users with the "bank manager"
 * permission (they import new banks and update or delete only their own). The server decides; this only hides links.
 */
export function canManageBanks(): boolean {
  return mayManageBanks(S.user);
}

/** v1.6: whether the signed-in user may download the banks they can see (administrators, or the "download banks" permission) */
export function canDownloadBanks(): boolean {
  return mayDownloadBanks(S.user);
}

/** v1.6: whether the signed-in user may open Question banks (manage or download) */
export function canOpenBanks(): boolean {
  return mayOpenBanks(S.user);
}

/** What GET /api/records, or a delete, has answered: the records and the study days always come and go together */
export function setRecords(r: RecordsResponse): void {
  S.records = r.records;
  S.recordsRetention = r.retention;
  S.days = r.days ?? null;
}

const clearHooks: Array<() => void> = [];

/**
 * v0.8: pages that keep a user's data in their own module state (AI Chat: the chats and a running stream; AI settings: typed
 * keys) register here, so signing out forgets it too.
 */
export function onClearUserData(fn: () => void): void {
  clearHooks.push(fn);
}

/** Forgets everything loaded for the signed-in user (signing out). Shared data (version) is kept. */
export function clearUserData(): void {
  // v0.8: the AI status goes back to "loading" for the next user; AI Chat stops its stream, AI settings forget typed keys
  resetAiStatus();
  for (const fn of clearHooks) fn();
  S.user = null;
  S.bank = null;
  S.banks = [];
  S.progress = null;
  S.records = null;
  S.days = null;
  S.recordCache.clear();
  S.cfg = { mode: 'all', selected: null, known: [], count: null, shuffle: false };
  S.session = null;
  S.away = null;
  S.unfinished = [];
  S.result = null;
  S.rvFilter = 'wrong';
  S.aiService = null;
  S.navOpen = false;
}

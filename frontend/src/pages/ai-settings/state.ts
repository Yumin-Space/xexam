// AI settings page: the state every section shares (one object, so the sections can live in their own files), a few helpers,
// and the hooks the entry file fills in (which breaks the import cycle between the entry and the sections). Typed keys live
// only in this state: they are forgotten after a successful save, when the page is left and on sign-out.
import type { UsagePeriod } from '../../api/ai-admin.ts';
import { jobTime, subOfHash, type SafetySub } from '../../domain/ai-settings.ts';
import { createTurns } from '../../domain/conn-turns.ts';
import { parsePeriod } from '../../domain/usage-bars.ts';
import type { ConnForm, LimitKey, LimitsForm, SettingsField, SvcCause } from '../../domain/ai-settings.ts';
import { ApiError } from '../../api/client.ts';
import { errorText } from '../../i18n/errors.ts';
import { localeTag, t } from '../../i18n/index.ts';
import { render } from '../../state/actions.ts';
import { S } from '../../state/store.ts';
import type {
  AiAdminUserRow, AiConnection, AiLimitsAnswer, AiModelList, AiService, AiSettings, AiSlot, AiUsage, GenAdminJob, ModelRef,
} from '../../types/api.ts';

const PERIOD_KEY = 'xexam.ais.usagePeriod';

/** v1.4: the remembered usage period (an unknown or missing value is 7 days) */
function readPeriod(): UsagePeriod {
  try {
    return parsePeriod(localStorage.getItem(PERIOD_KEY));
  } catch {
    return 7;
  }
}

export function writePeriod(p: UsagePeriod): void {
  try {
    localStorage.setItem(PERIOD_KEY, String(p));
  } catch {
    // not remembered
  }
}

const GROUPS_KEY = 'xexam.ais.connGroups';
const SUB_KEY = 'xexam.ais.safetySub';

/** v1.9: which of the two connection groups are open, kept for the browser session (both closed when nothing is stored) */
function readGroups(): { on: boolean; off: boolean } {
  try {
    const v: unknown = JSON.parse(sessionStorage.getItem(GROUPS_KEY) ?? 'null');
    if (typeof v === 'object' && v !== null) {
      const o = v as Record<string, unknown>;
      return { on: o.on === true, off: o.off === true };
    }
  } catch {
    // not remembered
  }
  return { on: false, off: false };
}

/** Opens or closes one connection group and remembers it for the browser session */
export function setGroupOpen(k: 'on' | 'off', open: boolean): void {
  A.connGroupOpen[k] = open;
  try {
    sessionStorage.setItem(GROUPS_KEY, JSON.stringify(A.connGroupOpen));
  } catch {
    // not remembered
  }
}

/** v1.9: the safety sub-tab last used in this browser session, or null */
export function readSafetySub(): SafetySub | null {
  try {
    return subOfHash(`?sub=${sessionStorage.getItem(SUB_KEY) ?? ''}`);
  } catch {
    return null;
  }
}

export function writeSafetySub(sub: SafetySub): void {
  try {
    sessionStorage.setItem(SUB_KEY, sub);
  } catch {
    // not remembered
  }
}

/** While the status panel is shown, the page checks again this often */
export const RECHECK_MS = 10_000;

/** A list of a tab is read again when the tab is chosen and the last read is older than this */
export const STALE_MS = 10_000;

/** One line of feedback under a control: green when it worked, red when it did not */
export interface Msg { ok: boolean; text: string }

export interface PageState {
  settings: AiSettings | null;
  loadError: unknown;
  loading: boolean;
  wanted: boolean;
  /** What the page shows: the settings (ai-service connected), the status panel, or nothing yet (the first check runs) */
  phase: 'checking' | 'settings' | 'panel';
  svc: AiService | null;
  cause: Exclude<SvcCause, 'connected'> | null;
  svcBusy: boolean;
  svcTimer: number | null;
  panelSince: number;
  failedAs: 'notRunning' | 'notConnected' | null;
  lastDownAt: number;
  /** ai-service says this account is not an administrator (demoted meanwhile): "Not allowed" */
  forbidden: boolean;

  // ---- connections: which card's form is open ('new', a connection id or none), and the save in progress
  open: 'new' | number | null;
  form: ConnForm | null;
  /** The saved connection as it was when its form opened (null: a new one); a save compares with it and sends its `rev` */
  formBase: AiConnection | null;
  fieldErr: Partial<Record<SettingsField, string>>;
  connBusy: boolean;
  connSecs: number;
  connTimer: number | null;
  connMsg: Msg | null;
  /** Retest per connection id: busy, or the last result line */
  retest: Record<number, { busy: boolean; msg: Msg | null }>;
  /** v1.9: the two groups of the connection list (enabled / not enabled), open or closed */
  connGroupOpen: { on: boolean; off: boolean };
  /** The connection whose on / off switch is being saved */
  connOnBusy: number | null;

  // ---- models and the AI+ switch
  models: AiModelList | null;
  modelsBusy: boolean;
  modelsError: string | null;
  /** The model chosen for the first AI+ switch-on (a `connectionId|model` key) */
  enableChoice: string;
  /** That model was picked by the administrator, not preselected by the page */
  enableByHand: boolean;
  enableBusy: boolean;
  enableMsg: Msg | null;
  slotBusy: Partial<Record<AiSlot, boolean>>;
  slotMsg: Partial<Record<AiSlot, Msg | null>>;
  /** The pick being tested per row (null = follow the default): the row shows it until the answer is in */
  picking: Partial<Record<AiSlot, ModelRef | null>>;
  /** The slot whose "type a model name" row is open */
  manualOpen: AiSlot | null;
  /** The users whose feature boxes or free mode are being saved */
  featBusy: Set<number>;

  // ---- users, usage, limits, AI banks
  users: AiAdminUserRow[] | null;
  usersError: unknown;
  /** The user whose AI+ feature is being paused or resumed (the buttons wait meanwhile) */
  fnBusy: number | null;
  usage: AiUsage | null;
  /** Usage period: days, or '12h' / 'today' */
  usageDays: UsagePeriod;
  usageError: unknown;
  retentionText: string;
  retentionError: string | null;
  retentionSaving: boolean;
  limits: AiLimitsAnswer | null;
  limitsForm: LimitsForm | null;
  limitsError: unknown;
  limitsFieldErr: { key: LimitKey; text: string } | null;
  limitsSaveError: string | null;
  limitsSaving: boolean;
  limitsTab: 'safety' | 'gen';
  genJobs: GenAdminJob[] | null;
  genJobsError: unknown;
  featErr: Map<number, string>;
  featSaved: string;
  shareBusy: boolean;
  /** When the lists of the tabs were last asked for (ms) */
  readAt: { users: number; usage: number; gen: number };
}

function fresh(): PageState {
  return {
    settings: null, loadError: null, loading: false, wanted: true, phase: 'checking', svc: null, cause: null, svcBusy: false,
    svcTimer: null, panelSince: 0, failedAs: null, lastDownAt: 0, forbidden: false,
    open: null, form: null, formBase: null, fieldErr: {}, connBusy: false, connSecs: 0, connTimer: null, connMsg: null, retest: {},
    connGroupOpen: readGroups(), connOnBusy: null,
    models: null, modelsBusy: false, modelsError: null, enableChoice: '', enableByHand: false, enableBusy: false, enableMsg: null,
    slotBusy: {}, slotMsg: {}, picking: {}, manualOpen: null, featBusy: new Set(),
    users: null, usersError: null, fnBusy: null, usage: null, usageDays: readPeriod(), usageError: null,
    retentionText: '', retentionError: null, retentionSaving: false,
    limits: null, limitsForm: null, limitsError: null, limitsFieldErr: null, limitsSaveError: null, limitsSaving: false, limitsTab: 'safety',
    genJobs: null, genJobsError: null, featErr: new Map(), featSaved: '', shareBusy: false,
    readAt: { users: 0, usage: 0, gen: 0 },
  };
}

/** The one state object of the page */
export const A: PageState = fresh();

/** The tests of one connection wait for each other (the service refuses a second one meanwhile) */
export const connTurns = createTurns();

/** Why a test failed; "busy" here means another test of the connection (another device), not an answer of AI Chat */
export const connErrorText = (e: unknown): string => (e instanceof ApiError && e.code === 'ai.busy' ? t('ai.set.testBusy') : errorText(e));

/** Forgets everything (sign-out, another account) */
export function resetState(): void {
  connTurns.clear();
  if (A.svcTimer != null) window.clearTimeout(A.svcTimer);
  if (A.connTimer != null) window.clearInterval(A.connTimer);
  Object.assign(A, fresh());
}

/** Filled in by the entry file: loads the settings, switches the tab, redraws the shell of the page */
export const hooks: { load: () => Promise<void>; selectTab: (k: 'feature' | 'users' | 'usage' | 'safety' | 'gen') => void } = {
  load: async () => {},
  selectTab: () => {},
};

export const onPage = (): boolean => S.route.name === 'aiSettings' && !S.authView && S.phase === 'ready';
/** Redraws the page when it is the one on screen */
export function redraw(): void {
  if (onPage()) render();
}

/** Whether a finished request may take the keyboard focus: nothing has it and no dialog is open */
export const focusFree = (): boolean => (!document.activeElement || document.activeElement === document.body) && !document.querySelector('dialog[open]');

/** Gives the focus back to a control that was disabled while its request ran. When the user went on to another field meanwhile
 *  it stays there, and the page never scrolls */
export function restoreFocus(id: string): void {
  if (focusFree()) document.getElementById(id)?.focus({ preventScroll: true });
}

export const num = (n: number): string => n.toLocaleString(localeTag());
export const when = (sec: number | null): string => (sec == null ? t('common.none') : jobTime(sec));

/** The comma of a list of names, per language */
export const listSep = (lang: string): string => (lang === 'en' ? ', ' : '、');

/** Takes saved settings into the page; the retention field follows unless it holds something typed */
export function adopt(s: AiSettings): void {
  const before = A.settings;
  A.settings = s;
  if (!A.retentionText || (before && A.retentionText === String(before.retentionDays))) A.retentionText = String(s.retentionDays);
}

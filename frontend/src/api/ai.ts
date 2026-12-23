// The AI service's routes (v0.8, /api/ai/*): AI Chat, AI Memory and the administrators' AI settings. Every request goes
// through Nginx (or the vite server), which checks the session with the main backend first; the AI service never sees the
// session cookie. Errors carry a stable `code` (ApiError.code) that the pages translate.
// Round 2: send / retry / suggest carry the reply language (the interface language of Settings, domain/ai-chat.ts builds the
// bodies), free mode is a state of the user that only administrators switch, and administrators suspend / resume a user's AI+
// function.
import { retryBody, suggestBody, type AiLang, type SendBody } from '../domain/ai-chat.ts';
import type { StudyAskBody, ReplyLang } from '../domain/ai-plus.ts';
import { parseSaved, type SavedPayload } from '../domain/ai-study.ts';
import { parseAssessLatest, type AssessLatest } from '../domain/dash-assess.ts';
import type { StudySavedQuery, StudyTransport } from '../domain/ai-spec.ts';
import type {
  AiAdminUserDetail, AiAdminUserRow, AiChatDetail, AiChatSummary, AiMemoriesAnswer, AiMemory, AiStatusJson, ModelRef,
} from '../types/api.ts';
import { getJson, postJson, postStream, type StreamOptions } from './client.ts';

/** A poll of a chat whose answer is written elsewhere gives up after this long (it is tried again 2 s later) */
const POLL_TIMEOUT_MS = 10_000;

// ---------------------------------------------------------------- every signed-in user

export const fetchAiStatus = (): Promise<AiStatusJson> => getJson<AiStatusJson>('/api/ai/status', { timeoutMs: 15_000 });

/** The user's chats, the most recently used first */
export const fetchChats = async (): Promise<AiChatSummary[]> => (await getJson<{ chats: AiChatSummary[] }>('/api/ai/chats')).chats;

export const fetchChat = (id: number, poll = false): Promise<AiChatDetail> =>
  getJson<AiChatDetail>(`/api/ai/chat?id=${id}`, poll ? { timeoutMs: POLL_TIMEOUT_MS } : {});

/**
 * Sends a message (chatId null: a new chat; the body from sendBody()); the answer streams in as events (start, thinking?,
 * delta…, done / stopped / error)
 */
export const sendMessage = (body: SendBody, opts: StreamOptions): Promise<void> => postStream('/api/ai/send', body, opts);

/** Writes the failed or stopped last answer of a chat again (streamed like a send; its start event has retry: true) */
export const retryAnswer = (chatId: number, lang: AiLang, opts: StreamOptions): Promise<void> =>
  postStream('/api/ai/retry', retryBody(chatId, lang), opts);

/** v1.3: the body of a regenerate / edit (the optional `model` is the administrators' pick for this one answer) */
export interface RegenerateBody { chatId: number; messageId: number; lang: AiLang; model?: ModelRef;
  /** v2.1, administrators: the thinking-strength level (null = clear; absent = keep) */
  effort?: string | null }
export interface EditBody extends RegenerateBody { text: string }

/** v1.3: a new version of an assistant message (streamed like a send; its start event has mode: 'regenerate') */
export const regenerate = (chatId: number, messageId: number, lang: AiLang, opts: StreamOptions, model?: ModelRef, effort?: string | null): Promise<void> =>
  postStream('/api/ai/regenerate', { chatId, messageId, lang, ...(model ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }, opts);

/** v1.3: a new version of a user message and its answer (a new branch; mode: 'edit') */
export const editMessage = (chatId: number, messageId: number, text: string, lang: AiLang, opts: StreamOptions, model?: ModelRef, effort?: string | null): Promise<void> =>
  postStream('/api/ai/edit', { chatId, messageId, text, lang, ...(model ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }, opts);

/** v1.3: shows another version (the branch that ends at `messageId`); no model call, no cap */
export const switchBranch = (chatId: number, messageId: number): Promise<AiChatDetail> =>
  postJson<AiChatDetail>('/api/ai/branch', { chatId, messageId });

/** v1.3, administrators: the model of one chat (null = the default); v2.1: `effort` (null = clear, absent = keep) */
export const setChatModel = (chatId: number, model: ModelRef | null, effort?: string | null): Promise<{ chat: AiChatSummary }> =>
  postJson<{ chat: AiChatSummary }>('/api/ai/chat/model', effort !== undefined ? { chatId, model, effort } : { chatId, model });

/**
 * Stops the running answer of a chat. Administrators may allow several running answers per user (safety limits), so the
 * chat is named when it is known; without it (a new chat whose start event has not arrived) every running answer of the
 * user stops.
 */
export const stopAnswer = (chatId: number | null = null): Promise<{ ok: boolean; stopped: boolean }> =>
  postJson('/api/ai/stop', chatId != null ? { chatId } : {});

/** Administrators: the free mode (a state of the user: every message in any chat, old or new, is answered in it) */
export const setFreeMode = (free: boolean): Promise<{ free: boolean }> => postJson<{ free: boolean }>('/api/ai/free', { free });

export const deleteChat = (id: number): Promise<{ deleted: number }> => postJson('/api/ai/chats/delete', { id });
export const deleteAllChats = (): Promise<{ deleted: number }> => postJson('/api/ai/chats/delete', { all: true });

export const fetchMemories = (): Promise<AiMemoriesAnswer> => getJson<AiMemoriesAnswer>('/api/ai/memories');

export const addMemory = async (content: string, source: AiMemory['source'] = 'manual'): Promise<AiMemory> =>
  (await postJson<{ memory: AiMemory }>('/api/ai/memories/add', { content, source })).memory;

export const updateMemory = async (id: number, content: string): Promise<AiMemory> =>
  (await postJson<{ memory: AiMemory }>('/api/ai/memories/update', { id, content })).memory;

export const deleteMemory = (id: number): Promise<{ deleted: number }> => postJson('/api/ai/memories/delete', { id });
export const deleteAllMemories = (): Promise<{ deleted: number }> => postJson('/api/ai/memories/delete', { all: true });

/**
 * A note the model proposes for a question that asked to remember something, written in `lang`; nothing is saved until the
 * user saves it
 */
export const suggestMemory = async (messageId: number, lang: AiLang): Promise<string> => {
  const r = await postJson<{ suggestion?: unknown }>('/api/ai/memories/suggest', suggestBody(messageId, lang));
  return typeof r.suggestion === 'string' ? r.suggestion : '';
};

// ---------------------------------------------------------------- v0.9: study answers (hint, explanation, summary)

/**
 * The saved hint / explanation of one question and place (exactly one of `key` / `record` in the query). Every value is a
 * character a browser never percent-encodes, so the query is built by hand.
 */
export const fetchStudySaved = async (q: StudySavedQuery): Promise<SavedPayload> => {
  const who = q.key !== undefined ? `key=${q.key}` : `record=${q.record}`;
  const json = await getJson<unknown>(`/api/ai/study/saved?mode=${q.mode}&${who}&source=${q.source}&question=${q.question}&kind=${q.kind}`);
  return parseSaved(json);
};

/** Asks for a hint / explanation; the answer streams in as events (start, delta…, done / stopped / error) */
export const askStudyStream = (body: StudyAskBody, opts: StreamOptions, fresh?: boolean): Promise<void> =>
  postStream('/api/ai/study/ask', fresh === true ? { ...body, fresh: true } : body, opts);

/** v1.3: asks again although a shared answer exists (it replaces what everybody sees; counts as a request) */
export const askStudy = (body: StudyAskBody, opts: StreamOptions, fresh?: boolean): Promise<void> => askStudyStream(body, opts, fresh);

/** The saved summary of a record (`at` = its time as 12 digits, YYYYMMDDHHMM) */
export const fetchSummarySaved = async (q: { record: number; at: string }): Promise<SavedPayload> =>
  parseSaved(await getJson<unknown>(`/api/ai/summary/saved?record=${q.record}&at=${q.at}`));

/** Asks for the summary of a record's wrong answers (streamed like a study answer) */
export const askSummaryStream = (body: { recordId: number; lang: ReplyLang }, opts: StreamOptions): Promise<void> =>
  postStream('/api/ai/summary/ask', body, opts);

/** v2.6: the viewer's latest saved study assessment and whether today's one is used (no AI+ needed to read it) */
export const fetchAssessLatest = async (): Promise<AssessLatest> => {
  const r = parseAssessLatest(await getJson<unknown>('/api/ai/assess/latest'));
  if (!r) throw new Error('unexpected assessment answer');
  return r;
};

/** v2.5: asks for the study assessment (streamed like a study answer) */
export const askAssess = (body: { lang: ReplyLang }, opts: StreamOptions): Promise<void> => postStream('/api/ai/assess/ask', body, opts);

/** What the study popover and the summary window use to talk to the AI service (domain/ai-spec.ts) */
export const studyTransport: StudyTransport = {
  savedStudy: fetchStudySaved,
  askStudy: (body, signal, on) => askStudyStream(body, { signal, onEvent: on }),
  savedSummary: fetchSummarySaved,
  askSummary: (body, signal, on) => askSummaryStream(body, { signal, onEvent: on }),
  // always with a chat id, never `{}`; the answer does not matter
  stopChat: async (chatId) => {
    await stopAnswer(chatId);
  },
};

// ---------------------------------------------------------------- administrators

/** Every administrator and every user with the AI+ service (suspended ones included), sorted by name */
export const fetchAiUsers = async (): Promise<AiAdminUserRow[]> => (await getJson<{ users: AiAdminUserRow[] }>('/api/ai/admin/users')).users;
/** Round 2: suspends a user's AI+ function (their running answer stops at once; written to the System log) */
export const suspendAiUser = async (userId: number): Promise<AiAdminUserRow> =>
  (await postJson<{ user: AiAdminUserRow }>('/api/ai/admin/suspend', { userId })).user;
/** Round 2: resumes a user's AI+ function (written to the System log) */
export const resumeAiUser = async (userId: number): Promise<AiAdminUserRow> =>
  (await postJson<{ user: AiAdminUserRow }>('/api/ai/admin/resume', { userId })).user;
/** A user's chats and memories (read only; every view is written to the System log) */
export const fetchAiUser = (id: number): Promise<AiAdminUserDetail> => getJson<AiAdminUserDetail>(`/api/ai/admin/user?id=${id}`);

/** v1.1 (A-OWNER-21): an administrator switches the AI Chat free mode of an account (v3.6: of any account); answers its row */
export const setAiAdminFree = async (userId: number, free: boolean): Promise<AiAdminUserRow> =>
  (await postJson<{ user: AiAdminUserRow }>('/api/ai/admin/free', { userId, free })).user;

/** v1.1 (API-A2): the six feature switches of a user (all six values every time); answers the user's row */
export const setAiUserFeatures = async (userId: number, features: Record<string, boolean>): Promise<AiAdminUserRow> =>
  (await postJson<{ user: AiAdminUserRow }>('/api/ai/admin/features', { userId, features })).user;

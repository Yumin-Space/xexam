import type { AttemptRequest, AttemptResponse, Progress, RecordDetail, RecordsDeleted, RecordsResponse } from '../types/api.ts';
import { READ_MS, SAVE_MS, getJson, postJson } from './client.ts';

export const fetchProgress = (): Promise<Progress> => getJson<Progress>('/api/progress', { timeoutMs: READ_MS });
/** Saves an exam; the answer is the new progress plus the ids of the results that were not counted (see AttemptResponse). `once`: not tried again */
export const submitAttempt = (a: AttemptRequest, once = false): Promise<AttemptResponse> =>
  postJson<AttemptResponse>('/api/attempt', a, { once, timeoutMs: once ? READ_MS : SAVE_MS });
/** Clears everything: all exam records and the per-question stats (wrong-answer notebook) */
export const resetProgress = (): Promise<Progress> => postJson<Progress>('/api/reset');

export const fetchRecords = (): Promise<RecordsResponse> => getJson<RecordsResponse>('/api/records', { timeoutMs: READ_MS });
export const fetchRecord = (id: number): Promise<RecordDetail> =>
  getJson<RecordDetail>(`/api/record?id=${encodeURIComponent(String(id))}`, { timeoutMs: READ_MS });
/** Delete one exam record (the per-question stats are kept) */
export const deleteRecord = (id: number): Promise<RecordsDeleted> => postJson<RecordsDeleted>('/api/records/delete', { id });
/** Delete every exam record up to the id `upTo` (one saved meanwhile stays); withStats also empties the per-question stats (wrong-answer notebook) */
export const deleteAllRecords = (withStats: boolean, upTo: number): Promise<RecordsDeleted> =>
  postJson<RecordsDeleted>('/api/records/delete', { all: true, withStats, upTo });

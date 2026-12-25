import type { Bank, BankDeleted, BanksResponse, BankSummary, Info } from '../types/api.ts';
import { downloadPath, type DownloadFormat, type DownloadLang } from '../domain/bank-download.ts';
import { READ_MS, getFile, getJson, postJson, type FileDownload } from './client.ts';

export const fetchInfo = (): Promise<Info> => getJson<Info>('/api/info', { timeoutMs: READ_MS });
/** All active questions of all banks (each question carries its `bank` id). Megabytes: a slow line may take its time once the answer has begun */
export const fetchBank = (): Promise<Bank> => getJson<Bank>('/api/bank', { headersMs: READ_MS, timeoutMs: 180_000 });
/** v3.1: the bank list together with the categories */
export const fetchBanksFull = (): Promise<BanksResponse> => getJson<BanksResponse>('/api/banks', { timeoutMs: READ_MS });
export const fetchBanks = async (): Promise<BankSummary[]> => (await fetchBanksFull()).banks;
/**
 * Delete a bank. withRecords also deletes its study data (stats, per-question detail, records that only contain this bank).
 * v3.5: `slim` leaves the questions out of the answer; the page reads them once after its last delete (refreshAfterDelete).
 */
export const deleteBank = (id: number, withRecords: boolean): Promise<BankDeleted> =>
  postJson<BankDeleted>('/api/banks/delete', { id, withRecords, slim: true });

/**
 * v1.1 (C-B1): delete some sheets of a bank (never all of them, never an AI bank's). The answer is the same as the bank delete's.
 * `withRecords` also deletes the study data of the deleted questions.
 */
export const deleteSheets = (id: number, sheets: readonly string[], withRecords: boolean): Promise<BankDeleted> =>
  postJson<BankDeleted>('/api/banks/sheets/delete', { id, sheets, withRecords, slim: true });

/** v1.6: one bank as .xlsx (import format) or .docx (for reading). v3.7: the page waits up to 10 minutes, a bank with pictures can be 80 MB. v1.9: `langs` = the ticked languages (missing = all three). */
export const downloadBank = (id: number, format: DownloadFormat, langs?: readonly DownloadLang[]): Promise<FileDownload> =>
  getFile(downloadPath(id, format, langs), { timeoutMs: 600_000 });

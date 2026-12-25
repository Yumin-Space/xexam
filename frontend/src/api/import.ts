import type { ImportConfirmed, ImportPreview, ImportRecord, ImportTarget } from '../types/api.ts';
import { getJson, postJson } from './client.ts';
import { newXhr, uploadRaw, type XhrLike } from './upload-xhr.ts';

/**
 * Upload a workbook for preview. `target` = 'new' creates a new bank on confirm; a bank id updates / replaces that bank.
 * `onProgress` gets the bytes sent; aborting `signal` rejects with an AbortError.
 */
export const uploadWorkbook = (
  file: File, target: ImportTarget, onProgress: (loaded: number, total: number) => void, signal: AbortSignal, make: () => XhrLike = newXhr,
): Promise<ImportPreview> =>
  uploadRaw<ImportPreview>({
    path: '/api/upload', file, headers: { 'X-Bank-Target': String(target) }, onProgress, signal, make,
    parse: (body) => {
      const pv = body as ImportPreview | null;
      return typeof pv?.token === 'string' && pv.token ? pv : null;
    },
  });
/**
 * v3.4: `categoryId` (administrators, new bank only) puts the new bank into that category; only a number is sent.
 * v3.8: `slim` leaves the question library out of the answer; the page reads it once afterwards.
 */
export const confirmImport = (token: string, categoryId: number | null = null): Promise<ImportConfirmed> =>
  postJson<ImportConfirmed>('/api/import/confirm', categoryId == null ? { token, slim: true } : { token, categoryId, slim: true });
/** v3.8: drops only the preview of this token, never a newer upload from another tab or device */
export const cancelImport = (token: string): Promise<{ ok: boolean }> => postJson<{ ok: boolean }>('/api/import/cancel', { token });
export const fetchImports = async (): Promise<ImportRecord[]> => (await getJson<{ imports: ImportRecord[] }>('/api/imports')).imports;
export const shutdownApp = (): Promise<{ ok: boolean }> => postJson<{ ok: boolean }>('/api/shutdown');

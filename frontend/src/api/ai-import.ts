// The AI file import routes (v1.1, IM-5, API-U6 / U7): the upload is a raw `application/octet-stream` body (like
// /api/upload), sent by api/upload-xhr.ts with its progress.
import { replyLang, type UiLangCode } from '../domain/ai-plus.ts';
import { genStatusOf, jobOf } from '../state/ai.ts';
import type { GenJob, GenStatus } from '../types/api.ts';
import { ApiError, postJson } from './client.ts';
import { newXhr, uploadRaw, type XhrLike } from './upload-xhr.ts';

export const UPLOAD_PATH = '/api/ai/import/upload';

export interface UploadAnswer {
  job: GenJob;
  gen: GenStatus;
}

/**
 * `POST /api/ai/import/upload`: the file bytes as the body, `X-Filename`, `X-Ui-Lang`; see uploadRaw() for progress, abort and
 * errors (nothing exists on the server after an abort).
 */
export function uploadImport(
  file: File, lang: UiLangCode, onProgress: (loaded: number, total: number) => void, signal: AbortSignal,
  make: () => XhrLike = newXhr,
): Promise<UploadAnswer> {
  return uploadRaw<UploadAnswer>({
    path: UPLOAD_PATH, file, headers: { 'X-Ui-Lang': replyLang(lang) }, onProgress, signal, make,
    parse: (body) => {
      const o = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
      const job = jobOf(o['job']);
      const gen = genStatusOf(o['gen']);
      return job && gen ? { job, gen } : null;
    },
  });
}

/** `POST /api/ai/import/confirm {id, name[, categoryId]}`: the job goes on writing under that bank name (API-U7, A-OWNER-57);
 *  v3.4: an administrator may add the category of the new bank (only a number is sent) */
export async function confirmImport(id: number, name: string, categoryId: number | null = null): Promise<UploadAnswer> {
  const body = await postJson<Record<string, unknown>>('/api/ai/import/confirm', categoryId == null ? { id, name } : { id, name, categoryId });
  const job = jobOf(body['job']);
  const gen = genStatusOf(body['gen']);
  if (!job || !gen) throw new ApiError('unexpected', 200);
  return { job, gen };
}

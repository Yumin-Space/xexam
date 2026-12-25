// A raw file upload with progress (XMLHttpRequest; fetch reports none). Used by the Excel upload and the AI file import. A
// refusal becomes exactly the ApiError the fetch client builds for the same answer.
import { ApiError, errorFromResponse, reportAuthError } from './client.ts';

/** The part of XMLHttpRequest the upload uses (so a test can pass a fake) */
export interface XhrLike {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: unknown): void;
  abort(): void;
  getResponseHeader(name: string): string | null;
  upload: { onprogress: ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  ontimeout: (() => void) | null;
  status: number;
  responseText: string;
}

export const newXhr = (): XhrLike => new XMLHttpRequest() as unknown as XhrLike;

export function abortError(): Error {
  return Object.assign(new Error('The request was aborted.'), { name: 'AbortError' });
}

export interface FileUpload<T> {
  path: string;
  file: File;
  /** Besides Content-Type and X-Filename */
  headers: Record<string, string>;
  /** The answer of a 2xx; null = not the expected shape */
  parse: (body: unknown) => T | null;
  /** The bytes sent so far */
  onProgress: (loaded: number, total: number) => void;
  signal: AbortSignal;
  make?: () => XhrLike;
}

/**
 * `POST path` with the file bytes as the body and `X-Filename: encodeURIComponent(name)`. Aborting `signal` aborts the request
 * and rejects with an AbortError. A non-2xx answer rejects with the ApiError of `errorFromResponse` (a 401 also runs the
 * sign-in handling); a lost connection is kind `network`.
 */
export function uploadRaw<T>(o: FileUpload<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (o.signal.aborted) {
      reject(abortError());
      return;
    }
    const xhr = (o.make ?? newXhr)();
    let done = false;
    const finish = (fn: () => void): void => {
      if (done) return;
      done = true;
      o.signal.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = (): void => {
      xhr.abort();
      finish(() => reject(abortError()));
    };
    o.signal.addEventListener('abort', onAbort);
    xhr.open('POST', o.path);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-Filename', encodeURIComponent(o.file.name));
    for (const [k, v] of Object.entries(o.headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e): void => {
      if (e.lengthComputable) o.onProgress(e.loaded, e.total);
    };
    xhr.onload = (): void => finish(() => {
      if (xhr.status >= 200 && xhr.status < 300) {
        let value: T | null = null;
        try {
          value = o.parse(JSON.parse(xhr.responseText));
        } catch {
          // no JSON: a sign-in page of a proxy, for example
        }
        if (value == null) reject(new ApiError('unexpected', xhr.status));
        else resolve(value);
        return;
      }
      const err = errorFromResponse(xhr.status, xhr.responseText, xhr.getResponseHeader('Retry-After'), o.path);
      reportAuthError(o.path, err);
      reject(err);
    });
    xhr.onerror = (): void => finish(() => reject(new ApiError('network')));
    xhr.ontimeout = (): void => finish(() => reject(new ApiError('network')));
    xhr.onabort = (): void => finish(() => reject(abortError()));
    xhr.send(o.file);
  });
}

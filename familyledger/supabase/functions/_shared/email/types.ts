export interface MailAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface MailMessage {
  id: string; // provider message id
  internetMessageId: string | null;
  from: string;
  subject: string;
  receivedAt: string; // ISO instant
  text: string; // plain-text body (HTML stripped)
  attachments: MailAttachment[];
}

export interface ListPage {
  ids: string[];
  nextPageToken: string | null;
  /** Cursor to persist once all pages are consumed (Gmail historyId / Graph deltaLink). */
  cursor: string | null;
}

export interface MailProvider {
  readonly name: 'gmail' | 'outlook' | 'simulated';
  list(opts: { cursor: string | null; since: string; pageToken: string | null }): Promise<ListPage>;
  get(id: string): Promise<MailMessage>;
  attachment(messageId: string, attachmentId: string): Promise<Uint8Array>;
}

export class ProviderAuthError extends Error {}
export class CursorExpiredError extends Error {}

/** fetch with retry on 429/5xx honoring Retry-After, exponential backoff with jitter. */
export async function fetchWithRetry(url: string, init: RequestInit, attempts = 5, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<Response> {
  let last: Response | null = null;
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(url, init);
    if (res.status === 401) throw new ProviderAuthError('Mailbox authorization expired');
    if (res.status !== 429 && res.status < 500) return res;
    last = res;
    await res.body?.cancel();
    const retryAfter = Number(res.headers.get('Retry-After'));
    const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(30_000, 500 * 2 ** i) + Math.random() * 250;
    await sleep(wait);
  }
  throw new Error(`Provider request failed after retries (status ${last?.status})`);
}

export function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
export function bytesToB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

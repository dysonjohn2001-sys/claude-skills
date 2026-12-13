import { financialSearchQuery, htmlToText } from '../core/index.ts';
import { b64urlToBytes, CursorExpiredError, fetchWithRetry, type MailMessage, type MailProvider, type ListPage } from './types.ts';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'openid', 'email'];

type Part = { mimeType?: string; filename?: string; body?: { data?: string; size?: number; attachmentId?: string }; parts?: Part[]; headers?: { name: string; value: string }[] };

export class GmailProvider implements MailProvider {
  readonly name = 'gmail' as const;
  constructor(private readonly accessToken: string) {}

  private async get_<T>(path: string): Promise<T> {
    const res = await fetchWithRetry(`${API}${path}`, { headers: { Authorization: `Bearer ${this.accessToken}` } });
    if (res.status === 404 && path.startsWith('/history')) throw new CursorExpiredError('Gmail history expired');
    if (!res.ok) throw new Error(`Gmail ${res.status}`);
    return (await res.json()) as T;
  }

  async list({ cursor, since, pageToken }: { cursor: string | null; since: string; pageToken: string | null }): Promise<ListPage> {
    if (cursor) {
      // Incremental: only messages added since the stored historyId.
      const q = new URLSearchParams({ startHistoryId: cursor, historyTypes: 'messageAdded', maxResults: '100' });
      if (pageToken) q.set('pageToken', pageToken);
      const r = await this.get_<{ history?: { messagesAdded?: { message: { id: string; labelIds?: string[] } }[] }[]; nextPageToken?: string; historyId: string }>(`/history?${q}`);
      const ids = (r.history ?? []).flatMap((h) => (h.messagesAdded ?? []).filter((m) => !m.message.labelIds?.includes('SPAM')).map((m) => m.message.id));
      return { ids: [...new Set(ids)], nextPageToken: r.nextPageToken ?? null, cursor: r.historyId };
    }
    const q = new URLSearchParams({ q: financialSearchQuery('gmail', since), maxResults: '100' });
    if (pageToken) q.set('pageToken', pageToken);
    const r = await this.get_<{ messages?: { id: string }[]; nextPageToken?: string }>(`/messages?${q}`);
    let newCursor: string | null = null;
    if (!r.nextPageToken) newCursor = (await this.get_<{ historyId: string }>('/profile')).historyId;
    return { ids: (r.messages ?? []).map((m) => m.id), nextPageToken: r.nextPageToken ?? null, cursor: newCursor };
  }

  async get(id: string): Promise<MailMessage> {
    const m = await this.get_<{ id: string; internalDate: string; payload: Part }>(`/messages/${encodeURIComponent(id)}?format=full`);
    const header = (n: string) => m.payload.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? '';
    let plain = '';
    let html = '';
    const attachments: MailMessage['attachments'] = [];
    const walk = (p: Part) => {
      if (p.filename && p.body?.attachmentId) {
        attachments.push({ id: p.body.attachmentId, filename: p.filename, mimeType: p.mimeType ?? 'application/octet-stream', size: p.body.size ?? 0 });
      } else if (p.mimeType === 'text/plain' && p.body?.data && !plain) plain = new TextDecoder().decode(b64urlToBytes(p.body.data));
      else if (p.mimeType === 'text/html' && p.body?.data && !html) html = new TextDecoder().decode(b64urlToBytes(p.body.data));
      p.parts?.forEach(walk);
    };
    walk(m.payload);
    return {
      id: m.id,
      internetMessageId: header('message-id') || null,
      from: header('from'),
      subject: header('subject'),
      receivedAt: new Date(Number(m.internalDate)).toISOString(),
      text: (plain || htmlToText(html)).slice(0, 50_000),
      attachments,
    };
  }

  async attachment(messageId: string, attachmentId: string): Promise<Uint8Array> {
    const r = await this.get_<{ data: string }>(`/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
    return b64urlToBytes(r.data);
  }
}

export async function refreshGoogleToken(refreshToken: string, clientId: string, clientSecret: string) {
  const res = await fetchWithRetry('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret }),
  });
  if (!res.ok) throw new Error(`Google token refresh failed (${res.status})`);
  return (await res.json()) as { access_token: string; expires_in: number };
}

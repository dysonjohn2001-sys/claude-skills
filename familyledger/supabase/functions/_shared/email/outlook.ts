import { htmlToText } from '../core/index.ts';
import { fetchWithRetry, CursorExpiredError, type ListPage, type MailMessage, type MailProvider } from './types.ts';

const GRAPH = 'https://graph.microsoft.com/v1.0';
export const OUTLOOK_SCOPES = ['offline_access', 'User.Read', 'Mail.Read'];

export class OutlookProvider implements MailProvider {
  readonly name = 'outlook' as const;
  constructor(private readonly accessToken: string) {}

  private async req<T>(url: string, extraHeaders: Record<string, string> = {}): Promise<T> {
    const res = await fetchWithRetry(url.startsWith('http') ? url : `${GRAPH}${url}`, { headers: { Authorization: `Bearer ${this.accessToken}`, ...extraHeaders } });
    if (res.status === 410) throw new CursorExpiredError('Graph delta token expired');
    if (!res.ok) throw new Error(`Graph ${res.status}`);
    return (await res.json()) as T;
  }

  async list({ cursor, since, pageToken }: { cursor: string | null; since: string; pageToken: string | null }): Promise<ListPage> {
    // Delta query: first call filters by date; later calls resume from the stored deltaLink.
    const only = (u: string) => {
      if (!u.startsWith(GRAPH)) throw new Error('Unexpected Graph link host');
      return u;
    };
    const url = pageToken
      ? only(pageToken)
      : cursor
        ? only(cursor)
        : `${GRAPH}/me/mailFolders/inbox/messages/delta?$select=id,subject,receivedDateTime&$filter=receivedDateTime+ge+${since}T00:00:00Z&$top=100`;
    const r = await this.req<{ value: { id: string; subject?: string; '@removed'?: unknown }[]; '@odata.nextLink'?: string; '@odata.deltaLink'?: string }>(url, { Prefer: 'odata.maxpagesize=100' });
    return {
      ids: r.value.filter((m) => !m['@removed']).map((m) => m.id),
      nextPageToken: r['@odata.nextLink'] ?? null,
      cursor: r['@odata.deltaLink'] ?? null,
    };
  }

  async get(id: string): Promise<MailMessage> {
    const m = await this.req<{ id: string; internetMessageId?: string; subject?: string; receivedDateTime: string; from?: { emailAddress?: { name?: string; address?: string } }; body?: { contentType: string; content: string }; hasAttachments?: boolean }>(
      `/me/messages/${encodeURIComponent(id)}?$select=id,internetMessageId,subject,receivedDateTime,from,body,hasAttachments`,
      { Prefer: 'outlook.body-content-type="text"' },
    );
    let attachments: MailMessage['attachments'] = [];
    if (m.hasAttachments) {
      const a = await this.req<{ value: { id: string; name: string; contentType: string; size: number; '@odata.type': string }[] }>(`/me/messages/${encodeURIComponent(id)}/attachments?$select=id,name,contentType,size`);
      attachments = a.value.filter((x) => x['@odata.type'] === '#microsoft.graph.fileAttachment').map((x) => ({ id: x.id, filename: x.name, mimeType: x.contentType, size: x.size }));
    }
    const body = m.body?.content ?? '';
    return {
      id: m.id,
      internetMessageId: m.internetMessageId ?? null,
      from: `${m.from?.emailAddress?.name ?? ''} <${m.from?.emailAddress?.address ?? ''}>`,
      subject: m.subject ?? '',
      receivedAt: m.receivedDateTime,
      text: (m.body?.contentType === 'html' ? htmlToText(body) : body).slice(0, 50_000),
      attachments,
    };
  }

  async attachment(messageId: string, attachmentId: string): Promise<Uint8Array> {
    const a = await this.req<{ contentBytes: string }>(`/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
    return Uint8Array.from(atob(a.contentBytes), (c) => c.charCodeAt(0));
  }
}

export async function refreshMicrosoftToken(refreshToken: string, clientId: string, clientSecret: string, tenant: string) {
  const res = await fetchWithRetry(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret, scope: OUTLOOK_SCOPES.join(' ') }),
  });
  if (!res.ok) throw new Error(`Microsoft token refresh failed (${res.status})`);
  return (await res.json()) as { access_token: string; expires_in: number; refresh_token?: string };
}

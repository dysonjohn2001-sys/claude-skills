import type { SupabaseClient } from '@supabase/supabase-js';
import { decrypt, encrypt } from '../crypto.ts';
import { env } from '../env.ts';
import { GmailProvider, refreshGoogleToken } from './gmail.ts';
import { OutlookProvider, refreshMicrosoftToken } from './outlook.ts';
import { SimulatedProvider } from './simulated.ts';
import { ProviderAuthError, type MailProvider } from './types.ts';

export interface ConnectionRow {
  id: string;
  household_id: string;
  member_id: string;
  user_id: string;
  provider: 'gmail' | 'outlook';
  status: string;
  import_from: string;
  last_synced_at: string | null;
  retention: 'keep_extracted' | 'delete_on_disconnect';
  default_visibility: 'private' | 'shared';
  is_simulated: boolean;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));

export async function storeTokens(admin: SupabaseClient, connectionId: string, t: { refresh?: string | null; access?: string | null; expiresIn?: number | null; cursor?: string | null; clearCursor?: boolean }) {
  const key = env.tokenKey();
  const { error } = await admin.rpc('svc_put_connection_secret', {
    p_connection: connectionId,
    p_refresh_hex: t.refresh ? hex(await encrypt(t.refresh, key)) : null,
    p_access_hex: t.access ? hex(await encrypt(t.access, key)) : null,
    p_expires: t.expiresIn ? new Date(Date.now() + (t.expiresIn - 60) * 1000).toISOString() : null,
    p_cursor: t.cursor ?? null,
    p_clear_cursor: t.clearCursor ?? false,
  });
  if (error) throw new Error(error.message);
}

export async function readSecret(admin: SupabaseClient, connectionId: string) {
  const { data, error } = await admin.rpc('svc_get_connection_secret', { p_connection: connectionId });
  if (error) throw new Error(error.message);
  const row = (data as { refresh_hex: string | null; access_hex: string | null; access_token_expires_at: string | null; sync_cursor: string | null }[])[0];
  if (!row) return null;
  const key = env.tokenKey();
  return {
    refresh: row.refresh_hex ? await decrypt(unhex(row.refresh_hex), key) : null,
    access: row.access_hex ? await decrypt(unhex(row.access_hex), key) : null,
    expiresAt: row.access_token_expires_at,
    cursor: row.sync_cursor,
  };
}

/** Build a provider for a connection, refreshing the access token when it has expired. */
export async function providerFor(admin: SupabaseClient, conn: ConnectionRow, today: string): Promise<{ provider: MailProvider; cursor: string | null }> {
  if (conn.is_simulated) {
    const s = await readSecret(admin, conn.id).catch(() => null);
    return { provider: new SimulatedProvider(today), cursor: s?.cursor ?? null };
  }
  const secret = await readSecret(admin, conn.id);
  if (!secret?.refresh) throw new ProviderAuthError('No stored authorization for this mailbox');
  let access = secret.access;
  if (!access || !secret.expiresAt || Date.parse(secret.expiresAt) <= Date.now()) {
    if (conn.provider === 'gmail') {
      const g = env.google();
      if (!g.clientId || !g.clientSecret) throw new Error('Google OAuth is not configured');
      const r = await refreshGoogleToken(secret.refresh, g.clientId, g.clientSecret).catch(() => {
        throw new ProviderAuthError('Google authorization was revoked or expired');
      });
      access = r.access_token;
      await storeTokens(admin, conn.id, { access, expiresIn: r.expires_in });
    } else {
      const m = env.microsoft();
      if (!m.clientId || !m.clientSecret) throw new Error('Microsoft OAuth is not configured');
      const r = await refreshMicrosoftToken(secret.refresh, m.clientId, m.clientSecret, m.tenant).catch(() => {
        throw new ProviderAuthError('Microsoft authorization was revoked or expired');
      });
      access = r.access_token;
      // Microsoft rotates refresh tokens; persist the new one.
      await storeTokens(admin, conn.id, { access, refresh: r.refresh_token ?? null, expiresIn: r.expires_in });
    }
  }
  return { provider: conn.provider === 'gmail' ? new GmailProvider(access) : new OutlookProvider(access), cursor: secret.cursor };
}

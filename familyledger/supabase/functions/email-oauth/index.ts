/**
 * Mailbox authorization. Each adult connects only their own mailbox, through the provider's consent screen
 * (we never see or store a password). Tokens are AES-GCM encrypted at rest and never returned to the app.
 *
 *   POST /email-oauth/start       { household_id, provider, import_from }        -> { auth_url } | { simulated, connection_id }
 *   GET  /email-oauth/callback    ?code&state  (browser redirect from Google/Microsoft) -> 302 familyledger://email-connected
 *   POST /email-oauth/disconnect  { connection_id, retention? }                  -> { ok }
 */
import { z } from 'zod';
import { adminClient, rateLimit, requireMember, requireUser } from '../_shared/auth.ts';
import { randomToken, sha256Hex } from '../_shared/crypto.ts';
import { env } from '../_shared/env.ts';
import { readSecret, storeTokens } from '../_shared/email/connections.ts';
import { GMAIL_SCOPES } from '../_shared/email/gmail.ts';
import { OUTLOOK_SCOPES } from '../_shared/email/outlook.ts';
import { handler, HttpError, json, readJson } from '../_shared/http.ts';

const StartBody = z.object({
  household_id: z.string().uuid(),
  provider: z.enum(['gmail', 'outlook']),
  import_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  default_visibility: z.enum(['private', 'shared']).default('private'),
  retention: z.enum(['keep_extracted', 'delete_on_disconnect']).default('keep_extracted'),
});
const DisconnectBody = z.object({ connection_id: z.string().uuid(), retention: z.enum(['keep_extracted', 'delete_on_disconnect']).optional() });

function b64url(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function configured(provider: 'gmail' | 'outlook'): boolean {
  const c = provider === 'gmail' ? env.google() : env.microsoft();
  return !!(c.clientId && c.clientSecret && Deno.env.get('OAUTH_REDIRECT_URL') && Deno.env.get('TOKEN_ENCRYPTION_KEY'));
}

async function start(req: Request) {
  const { user, db } = await requireUser(req);
  const body = StartBody.parse(await readJson(req));
  await requireMember(db, body.household_id, ['owner', 'admin', 'adult']);
  await rateLimit(`oauth-start:${user.id}`, 10, 3600);
  const admin = adminClient();
  const { data: member } = await admin.from('household_members').select('id').eq('household_id', body.household_id).eq('user_id', user.id).eq('status', 'active').single();
  if (!member) throw new HttpError(403, 'Not a member of this household', 'forbidden');
  const thirteenMonthsAgo = new Date(Date.now() - 400 * 86_400_000).toISOString().slice(0, 10);
  const importFrom = body.import_from < thirteenMonthsAgo ? thirteenMonthsAgo : body.import_from;

  if (!configured(body.provider)) {
    // Mock adapter: credentials for this provider are not configured on the server. Clearly labeled everywhere.
    const { data, error } = await admin
      .from('email_connections')
      .upsert(
        { household_id: body.household_id, member_id: member.id, user_id: user.id, provider: body.provider, email_address: `simulated-${body.provider}@example.invalid`, status: 'active', scopes: [], import_from: importFrom, is_simulated: true, default_visibility: body.default_visibility, retention: body.retention },
        { onConflict: 'user_id,provider,email_address' },
      )
      .select('id')
      .single();
    if (error) throw new Error(error.message);
    return json({ simulated: true, connection_id: data.id, message: `${body.provider === 'gmail' ? 'Gmail' : 'Outlook'} OAuth is not configured on the server, so a simulated mailbox was connected.` });
  }

  const state = randomToken(32);
  const verifier = randomToken(48);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const { error } = await admin.rpc('svc_save_oauth_state', { p_state_hash: await sha256Hex(state), p_user: user.id, p_household: body.household_id, p_provider: body.provider, p_verifier: verifier, p_import_from: importFrom, p_visibility: body.default_visibility, p_retention: body.retention });
  if (error) throw new Error(error.message);
  const redirect = env.oauthRedirect();
  let url: URL;
  if (body.provider === 'gmail') {
    url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: env.google().clientId!, redirect_uri: redirect, response_type: 'code', scope: GMAIL_SCOPES.join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state, code_challenge: challenge, code_challenge_method: 'S256' }).toString();
  } else {
    url = new URL(`https://login.microsoftonline.com/${env.microsoft().tenant}/oauth2/v2.0/authorize`);
    url.search = new URLSearchParams({ client_id: env.microsoft().clientId!, redirect_uri: redirect, response_type: 'code', response_mode: 'query', scope: OUTLOOK_SCOPES.join(' '), prompt: 'select_account', state, code_challenge: challenge, code_challenge_method: 'S256' }).toString();
  }
  return json({ auth_url: url.toString() });
}

function back(params: Record<string, string>) {
  const u = new URL(env.appRedirect());
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return new Response(null, { status: 302, headers: { Location: u.toString(), 'Cache-Control': 'no-store' } });
}

async function callback(req: Request) {
  const q = new URL(req.url).searchParams;
  const state = q.get('state');
  const code = q.get('code');
  if (q.get('error') || !state || !code) return back({ status: 'cancelled' });
  const admin = adminClient();
  const { data: rows, error } = await admin.rpc('svc_take_oauth_state', { p_state_hash: await sha256Hex(state) });
  const st = (rows as { user_id: string; household_id: string; provider: 'gmail' | 'outlook'; code_verifier: string; import_from: string; default_visibility: 'private' | 'shared'; retention: string }[] | null)?.[0];
  if (error || !st) return back({ status: 'error', reason: 'expired' });

  let tokenRes: Response;
  if (st.provider === 'gmail') {
    tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: env.oauthRedirect(), client_id: env.google().clientId!, client_secret: env.google().clientSecret!, code_verifier: st.code_verifier }),
    });
  } else {
    const m = env.microsoft();
    tokenRes = await fetch(`https://login.microsoftonline.com/${m.tenant}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: env.oauthRedirect(), client_id: m.clientId!, client_secret: m.clientSecret!, code_verifier: st.code_verifier, scope: OUTLOOK_SCOPES.join(' ') }),
    });
  }
  if (!tokenRes.ok) return back({ status: 'error', reason: 'token_exchange' });
  const tok = (await tokenRes.json()) as { access_token: string; refresh_token?: string; expires_in: number; scope?: string };
  if (!tok.refresh_token) return back({ status: 'error', reason: 'no_offline_access' });

  // Identify the mailbox the user actually authorized.
  let address: string | null = null;
  if (st.provider === 'gmail') {
    const r = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { Authorization: `Bearer ${tok.access_token}` } });
    if (r.ok) address = ((await r.json()) as { emailAddress?: string }).emailAddress ?? null;
  } else {
    const r = await fetch('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName', { headers: { Authorization: `Bearer ${tok.access_token}` } });
    if (r.ok) {
      const me = (await r.json()) as { mail?: string; userPrincipalName?: string };
      address = me.mail ?? me.userPrincipalName ?? null;
    }
  }
  if (!address) return back({ status: 'error', reason: 'profile' });

  const { data: member } = await admin.from('household_members').select('id').eq('household_id', st.household_id).eq('user_id', st.user_id).eq('status', 'active').single();
  if (!member) return back({ status: 'error', reason: 'membership' });
  const { data: conn, error: cErr } = await admin
    .from('email_connections')
    .upsert(
      { household_id: st.household_id, member_id: member.id, user_id: st.user_id, provider: st.provider, email_address: address.toLowerCase(), status: 'active', scopes: (tok.scope ?? (st.provider === 'gmail' ? GMAIL_SCOPES : OUTLOOK_SCOPES).join(' ')).split(' '), import_from: st.import_from, is_simulated: false, last_error: null, default_visibility: st.default_visibility, retention: st.retention },
      { onConflict: 'user_id,provider,email_address' },
    )
    .select('id')
    .single();
  if (cErr || !conn) return back({ status: 'error', reason: 'save' });
  await storeTokens(admin, conn.id, { refresh: tok.refresh_token, access: tok.access_token, expiresIn: tok.expires_in, clearCursor: true });
  return back({ status: 'ok', connection: conn.id });
}

async function disconnect(req: Request) {
  const { user, db } = await requireUser(req);
  const body = DisconnectBody.parse(await readJson(req));
  // RLS: only the mailbox owner can see their connection.
  const { data: conn } = await db.from('email_connections').select('id, provider, retention, is_simulated, user_id').eq('id', body.connection_id).maybeSingle();
  if (!conn || conn.user_id !== user.id) throw new HttpError(404, 'Connection not found', 'not_found');
  const admin = adminClient();
  const retention = body.retention ?? conn.retention;
  if (!conn.is_simulated) {
    const secret = await readSecret(admin, conn.id).catch(() => null);
    if (secret?.refresh && conn.provider === 'gmail') {
      // Best effort revoke at Google. Microsoft has no per-token revoke endpoint; users remove the app at account.microsoft.com.
      await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: secret.refresh }) }).catch(() => null);
    }
  }
  await admin.rpc('svc_delete_connection_secret', { p_connection: conn.id });
  let deletedDocuments = 0;
  if (retention === 'delete_on_disconnect') {
    // Removes everything extracted from this mailbox that has not become a financial record.
    // Expenses you already confirmed stay in the ledger (their source link is detached); open review items for them are closed.
    const { data: docs } = await admin.from('imported_documents').select('id').eq('connection_id', conn.id);
    const ids = (docs ?? []).map((d: { id: string }) => d.id);
    if (ids.length) {
      await admin.from('review_queue').delete().in('item_id', ids);
      const { count } = await admin.from('imported_documents').delete({ count: 'exact' }).eq('connection_id', conn.id);
      deletedDocuments = count ?? 0;
    }
  }
  await admin.from('email_connections').update({ status: 'disconnected', retention, last_error: null }).eq('id', conn.id);
  return json({ ok: true, retention, deleted_documents: deletedDocuments });
}

Deno.serve(
  handler(async (req) => {
    const path = new URL(req.url).pathname.replace(/^.*\/email-oauth/, '');
    if (req.method === 'POST' && path === '/start') return start(req);
    if (req.method === 'GET' && path === '/callback') return callback(req);
    if (req.method === 'POST' && path === '/disconnect') return disconnect(req);
    throw new HttpError(404, 'Not found', 'not_found');
  }),
);

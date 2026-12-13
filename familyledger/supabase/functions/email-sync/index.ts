/**
 * Incremental mailbox import.
 *   POST /email-sync { connection_id }       manual sync by the mailbox owner (rate limited)
 *   POST /email-sync  + x-cron-secret         scheduled sync of every active connection that is due
 * Each message is processed idempotently (unique per connection + provider message id), so retries and overlapping
 * runs never double count. The provider cursor only advances once the backlog is fully consumed.
 */
import { z } from 'zod';
import { adminClient, rateLimit, requireUser } from '../_shared/auth.ts';
import { isCron } from '../_shared/cron.ts';
import type { ConnectionRow } from '../_shared/email/connections.ts';
import { CONN_COLS, syncConnection } from '../_shared/email/sync.ts';
import { handler, HttpError, json, readJson } from '../_shared/http.ts';

Deno.serve(
  handler(async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
    const admin = adminClient();
    if (isCron(req)) {
      const due = new Date(Date.now() - 30 * 60_000).toISOString();
      const { data, error } = await admin.from('email_connections').select(CONN_COLS).eq('status', 'active').or(`last_synced_at.is.null,last_synced_at.lt.${due}`).order('last_synced_at', { ascending: true, nullsFirst: true }).limit(20);
      if (error) throw new Error(error.message);
      const results = [];
      for (const conn of (data ?? []) as ConnectionRow[]) results.push(await syncConnection(admin, conn, 'scheduled'));
      return json({ synced: results.length, results: results.map((r) => ({ connection_id: r.connection_id, error: 'error' in r ? r.error : undefined })) });
    }
    const { user, db } = await requireUser(req);
    const { connection_id } = z.object({ connection_id: z.string().uuid() }).parse(await readJson(req));
    const { data: conn } = await db.from('email_connections').select(CONN_COLS).eq('id', connection_id).maybeSingle();
    if (!conn || (conn as ConnectionRow).user_id !== user.id) throw new HttpError(404, 'Connection not found', 'not_found');
    if ((conn as ConnectionRow).status === 'disconnected') throw new HttpError(409, 'This mailbox is disconnected', 'disconnected');
    await rateLimit(`email-sync:${connection_id}`, 6, 3600);
    const result = await syncConnection(admin, conn as ConnectionRow, (conn as ConnectionRow).last_synced_at ? 'manual' : 'initial');
    return json(result, 'error' in result ? 502 : 200);
  }),
);

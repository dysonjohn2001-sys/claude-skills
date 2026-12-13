/** Sync one mailbox connection end-to-end. Shared by the email-sync function and integration tests. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { extractEmail } from '../ai.ts';
import { todayIn } from '../core/index.ts';
import { providerFor, storeTokens, type ConnectionRow } from './connections.ts';
import { syncMailbox, type Extractor, type ImportContext, type SyncResult } from './importer.ts';
import { SupabaseImportStore } from './store.ts';
import { CursorExpiredError, ProviderAuthError } from './types.ts';

export const CONN_COLS = 'id, household_id, member_id, user_id, provider, status, import_from, last_synced_at, retention, default_visibility, is_simulated';

async function buildContext(admin: SupabaseClient, conn: ConnectionRow): Promise<{ ctx: ImportContext; timezone: string }> {
  const [hh, cats, rules] = await Promise.all([
    admin.from('households').select('timezone').eq('id', conn.household_id).single(),
    admin.from('categories').select('id, key').eq('household_id', conn.household_id).eq('is_archived', false),
    admin.from('merchant_rules').select('id, match_type, pattern, field, category_id, for_member_id, priority').eq('household_id', conn.household_id),
  ]);
  if (hh.error) throw new Error(hh.error.message);
  const categoryIdByKey = new Map<string, string>();
  for (const c of (cats.data ?? []) as { id: string; key: string | null }[]) if (c.key) categoryIdByKey.set(c.key, c.id);
  return {
    timezone: hh.data.timezone,
    ctx: {
      householdId: conn.household_id,
      connectionId: conn.id,
      userId: conn.user_id,
      memberId: conn.member_id,
      timezone: hh.data.timezone,
      visibility: conn.default_visibility,
      categoryIdByKey,
      rules: ((rules.data ?? []) as any[]).map((r) => ({ id: r.id, matchType: r.match_type, pattern: r.pattern, field: r.field, categoryId: r.category_id, forMemberId: r.for_member_id, priority: r.priority })),
    },
  };
}

export async function syncConnection(admin: SupabaseClient, conn: ConnectionRow, trigger: 'manual' | 'scheduled' | 'initial', extract: Extractor = extractEmail) {
  const { data: job } = await admin.from('email_sync_jobs').insert({ connection_id: conn.id, household_id: conn.household_id, trigger, status: 'running', started_at: new Date().toISOString() }).select('id').single();
  const finish = (patch: Record<string, unknown>) => admin.from('email_sync_jobs').update({ finished_at: new Date().toISOString(), ...patch }).eq('id', job!.id);
  try {
    const { ctx, timezone } = await buildContext(admin, conn);
    const today = todayIn(timezone);
    const { provider, cursor } = await providerFor(admin, conn, today);
    const store = new SupabaseImportStore(admin, ctx);
    // Overlap the window by two days on incremental runs; idempotency makes re-reads harmless.
    const since = conn.last_synced_at ? new Date(Date.parse(conn.last_synced_at) - 2 * 86_400_000).toISOString().slice(0, 10) : conn.import_from;
    let result: SyncResult;
    try {
      result = await syncMailbox(provider, cursor, since < conn.import_from ? conn.import_from : since, ctx, store, extract);
    } catch (e) {
      if (!(e instanceof CursorExpiredError)) throw e;
      result = await syncMailbox(provider, null, since < conn.import_from ? conn.import_from : since, ctx, store, extract);
    }
    await storeTokens(admin, conn.id, { cursor: result.cursor });
    const created = (result.outcomes.expense_created ?? 0) + (result.outcomes.expense_needs_review ?? 0) + (result.outcomes.refund_created ?? 0);
    const imported = Object.entries(result.outcomes).filter(([k]) => k !== 'skipped_duplicate_message').reduce((s, [, v]) => s + v, 0);
    await admin.from('email_connections').update({ last_synced_at: new Date().toISOString(), last_error: null, status: 'active' }).eq('id', conn.id);
    await finish({ status: result.errors ? 'partial' : 'succeeded', messages_scanned: result.scanned, documents_imported: imported, transactions_created: created, error: result.errors ? `${result.errors} message(s) failed and will retry next sync` : null });
    const review = (result.outcomes.expense_needs_review ?? 0) + (result.outcomes.review ?? 0);
    if (review > 0) {
      await admin.from('notifications').insert({ household_id: conn.household_id, user_id: conn.user_id, type: 'review_needed', title: 'Email items need review', body: `${review} imported item${review === 1 ? '' : 's'} need a quick look before they count.`, data: { route: '/review' } });
    }
    return { connection_id: conn.id, simulated: conn.is_simulated, ...result };
  } catch (e) {
    const reauth = e instanceof ProviderAuthError;
    const message = reauth ? 'Please reconnect this mailbox' : 'Sync failed, will retry';
    await admin.from('email_connections').update({ last_error: message, status: reauth ? 'needs_reauth' : conn.status }).eq('id', conn.id);
    await finish({ status: 'failed', error: message });
    if (reauth) {
      await admin.from('notifications').insert({ household_id: conn.household_id, user_id: conn.user_id, type: 'email_reauth', title: 'Mailbox disconnected', body: 'Your email connection needs to be re-authorized to keep importing receipts.', data: { route: '/email-connections' } });
    }
    console.error(JSON.stringify({ level: 'warn', msg: 'sync failed', connection: conn.id, reauth }));
    return { connection_id: conn.id, error: message };
  }
}


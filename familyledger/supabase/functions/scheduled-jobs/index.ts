/**
 * Daily housekeeping, invoked by pg_cron through pg_net with the x-cron-secret header (see supabase/cron.sql):
 *   1. recurring charge detection + price increase alerts
 *   2. bill calendar: upcoming bills from recurring series, paid/missed status, due-soon reminders
 *   3. budget alerts at 50/75/90/100% and over budget (each threshold once per period)
 *   4. weekly (Mondays) and monthly (1st) summaries
 * Only SHARED transactions feed household-wide automation so nobody's private spending leaks into shared alerts.
 * Scheduled bills are never transactions: they never count toward spending.
 */
import { adminClient } from '../_shared/auth.ts';
import { isCron } from '../_shared/cron.ts';
import { handler, HttpError, json, redactLog } from '../_shared/http.ts';
import { runHousehold } from '../_shared/jobs.ts';

Deno.serve(
  handler(async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
    if (!isCron(req)) throw new HttpError(401, 'Scheduler secret required', 'unauthorized');
    const admin = adminClient();
    const body = (await req.json().catch(() => ({}))) as { household_id?: string };
    let q = admin.from('households').select('id').eq('is_demo', false);
    if (body.household_id) q = admin.from('households').select('id').eq('id', body.household_id);
    const { data: hhs, error } = await q;
    if (error) throw new Error(error.message);
    const results: Record<string, unknown> = {};
    for (const h of hhs ?? []) {
      try {
        results[h.id] = await runHousehold(admin, h.id);
      } catch (e) {
        console.error(JSON.stringify({ level: 'error', msg: 'household job failed', household: h.id, error: redactLog(String((e as Error).message)).slice(0, 200) }));
        results[h.id] = { error: 'failed' };
      }
    }
    return json({ households: Object.keys(results).length, results });
  }),
);

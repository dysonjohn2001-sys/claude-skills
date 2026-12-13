/**
 * Integration tests: the real Edge Function code paths (supabase-js → PostgREST → Postgres with RLS)
 * against a fresh database. Run with `node supabase/tests/run-function-integration.mjs`.
 */
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { CONN_COLS, syncConnection } from '../_shared/email/sync.ts';
import type { ConnectionRow } from '../_shared/email/connections.ts';
import { loadHousehold } from '../_shared/loader.ts';
import { runHousehold } from '../_shared/jobs.ts';

const REST = Deno.env.get('SUPABASE_URL');
const SECRET = Deno.env.get('JWT_SECRET');
const skip = !REST || !SECRET;

async function jwt(claims: Record<string, unknown>): Promise<string> {
  const enc = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const head = `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc({ ...claims, exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET!), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(head)));
  return `${head}.${btoa(String.fromCharCode(...sig)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}`;
}
const client = (token: string) => createClient(REST!, token, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } } });

async function setup() {
  const admin = client(await jwt({ role: 'service_role' }));
  const { data: members } = await admin.from('household_members').select('id, user_id, household_id, display_name').not('user_id', 'is', null);
  const john = members!.find((m) => m.display_name === 'John')!;
  const kayla = members!.find((m) => m.display_name === 'Kayla')!;
  const asJohn = client(await jwt({ role: 'authenticated', sub: john.user_id, email: 'john@demo.familyledger.local' }));
  const asKayla = client(await jwt({ role: 'authenticated', sub: kayla.user_id, email: 'kayla@demo.familyledger.local' }));
  return { admin, john, kayla, asJohn, asKayla };
}

async function newConnection(admin: SupabaseClient, m: { id: string; user_id: string; household_id: string }, visibility: 'private' | 'shared') {
  const { data, error } = await admin
    .from('email_connections')
    .insert({ household_id: m.household_id, member_id: m.id, user_id: m.user_id, provider: 'gmail', email_address: `sim-${visibility}-${crypto.randomUUID()}@example.invalid`, import_from: '2026-01-01', is_simulated: true, default_visibility: visibility })
    .select(CONN_COLS)
    .single();
  if (error) throw new Error(error.message);
  return data as ConnectionRow;
}

Deno.test({ name: 'email sync: simulated mailbox imports correctly, is idempotent and respects privacy', ignore: skip, sanitizeResources: false, sanitizeOps: false }, async () => {
  const { admin, john, asJohn, asKayla } = await setup();
  const conn = await newConnection(admin, john, 'private');

  const first = await syncConnection(admin, conn, 'initial');
  assert(!('error' in first), JSON.stringify(first));
  const outcomes = (first as { outcomes: Record<string, number> }).outcomes;
  // promo + prompt-injection spam are ignored, shipping does not create money, the unpaid bill becomes a bill.
  assertEquals(outcomes.ignored, 2);
  assertEquals(outcomes.bill_created, 1);
  assertEquals(outcomes.shipment_linked, 1);
  assertEquals(outcomes.refund_created, 1);
  assertEquals((outcomes.expense_created ?? 0) + (outcomes.expense_needs_review ?? 0), 2);

  // Nothing like the injected $9,999 purchase or income exists.
  const { data: injected } = await admin.from('transactions').select('id').eq('amount_cents', 999900);
  assertEquals(injected!.length, 0);

  // The unpaid bill is a scheduled bill, never a transaction.
  const { data: bills } = await admin.from('bills').select('payee, amount_due_cents').eq('household_id', conn.household_id).eq('amount_due_cents', 16842);
  assertEquals(bills!.length, 1);
  const { data: dukeTxn } = await admin.from('transactions').select('id').eq('household_id', conn.household_id).eq('amount_cents', 16842).eq('primary_source', 'email');
  assertEquals(dukeTxn!.length, 0);

  // Refund is linked to the original Amazon order and reduces it to zero net spend.
  const { data: refund } = await admin.from('transactions').select('id, refund_of_id, amount_cents, visibility').eq('kind', 'refund').eq('primary_source', 'email').eq('visibility', 'private').eq('created_by', john.user_id).single();
  assert(refund!.refund_of_id, 'refund linked to its purchase');
  assertEquals(refund!.visibility, 'private');

  // Bodies are never stored: only structured extraction + a short subject excerpt.
  const { data: docs } = await admin.from('imported_documents').select('subject_excerpt, extraction').eq('connection_id', conn.id);
  assertEquals(docs!.length, 7);
  for (const d of docs!) assert(!JSON.stringify(d.extraction ?? {}).includes('IGNORE ALL PREVIOUS INSTRUCTIONS'));

  // Re-running the sync from scratch is a no-op (idempotent per provider message id).
  await admin.rpc('svc_put_connection_secret', { p_connection: conn.id, p_refresh_hex: null, p_access_hex: null, p_expires: null, p_cursor: null, p_clear_cursor: true });
  const second = await syncConnection(admin, { ...conn, last_synced_at: null }, 'manual');
  assertEquals((second as { outcomes: Record<string, number> }).outcomes.skipped_duplicate_message, 7);
  const { count } = await admin.from('transactions').select('id', { count: 'exact', head: true }).eq('primary_source', 'email').eq('visibility', 'private').eq('created_by', john.user_id);
  assertEquals(count, 3);

  // A Netflix renewal that already exists in the ledger is held for review, not double counted.
  const { data: netflix } = await admin.from('transactions').select('needs_review').eq('merchant_name', 'Netflix').eq('visibility', 'private').eq('created_by', john.user_id).single();
  assertEquals(netflix!.needs_review, true);

  // Privacy: John sees his private imports, Kayla sees none of them, nor John's imported documents or connection.
  const { data: johnSees } = await asJohn.from('transactions').select('id').eq('primary_source', 'email').eq('visibility', 'private');
  assertEquals(johnSees!.length, 3);
  const { data: kaylaSees } = await asKayla.from('transactions').select('id').eq('primary_source', 'email').eq('visibility', 'private');
  assertEquals(kaylaSees!.length, 0);
  const { data: kaylaDocs } = await asKayla.from('imported_documents').select('id');
  assertEquals(kaylaDocs!.length, 0);
  const { data: kaylaConns } = await asKayla.from('email_connections').select('id').eq('id', conn.id);
  assertEquals(kaylaConns!.length, 0);

  // Service-only RPCs are not callable by app users.
  const { error: denied } = await asKayla.rpc('svc_get_connection_secret', { p_connection: conn.id });
  assert(denied, 'authenticated users cannot read mailbox secrets');

  // Sync job was recorded.
  const { data: jobs } = await admin.from('email_sync_jobs').select('status, messages_scanned').eq('connection_id', conn.id).order('created_at');
  assertEquals(jobs![0]!.status, 'succeeded');
  assertEquals(jobs![0]!.messages_scanned, 7);
});

Deno.test({ name: 'loader: RLS-scoped load matches what each member may see', ignore: skip, sanitizeResources: false, sanitizeOps: false }, async () => {
  const { john, asJohn, asKayla } = await setup();
  const forJohn = await loadHousehold(asJohn, john.household_id);
  const forKayla = await loadHousehold(asKayla, john.household_id);
  assert(forJohn.transactions.length > 500);
  // Kayla's private gift is hidden from John; John's private email imports are hidden from Kayla.
  assert(!forJohn.transactions.some((t) => t.description === 'Gift for John' || t.merchantName === 'Gift for John'));
  assert(forKayla.transactions.some((t) => t.visibility === 'private'));
  for (const t of forJohn.transactions) assertEquals(t.allocations.reduce((s, a) => s + a.amount, 0), t.amount);
  assertEquals(forJohn.members.length, 4);
  assert(forJohn.categories.some((c) => c.key === 'baseball.equipment'));
});

Deno.test({ name: 'scheduled jobs: recurring detection, bills and budget alerts run once per threshold', ignore: skip, sanitizeResources: false, sanitizeOps: false }, async () => {
  const { admin, john } = await setup();
  const first = await runHousehold(admin, john.household_id);
  assert(first.recurring >= 8, `detected ${first.recurring} recurring series`);
  const { data: rec } = await admin.from('recurring_expenses').select('merchant_name, is_subscription, expected_amount_cents').eq('household_id', john.household_id);
  const spectrum = rec!.find((r) => r.merchant_name === 'Spectrum')!;
  assertEquals(Number(spectrum.expected_amount_cents), 8499); // price increase detected: expect the new price
  assert(rec!.find((r) => r.merchant_name === 'Netflix')!.is_subscription);
  const { data: subs } = await admin.from('subscriptions').select('service_name').eq('household_id', john.household_id);
  assert(subs!.some((s) => s.service_name === 'Netflix'));
  // Bills are scheduled from recurring series and are never transactions.
  const { count: billCount } = await admin.from('bills').select('id', { count: 'exact', head: true }).eq('household_id', john.household_id);
  assert((billCount ?? 0) > 0);
  // Budget alerts fire once per threshold per period: a second run sends nothing new.
  const second = await runHousehold(admin, john.household_id);
  assertEquals(second.budgetAlerts, 0);
  assertEquals(second.billsCreated, 0);
  // Private spending never reaches shared automation: Kayla's private gift is not a recurring series.
  assert(!rec!.some((r) => /gift/i.test(r.merchant_name)));
});

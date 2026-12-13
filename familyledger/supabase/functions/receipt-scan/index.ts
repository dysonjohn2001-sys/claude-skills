/**
 * AI receipt scanning. The app uploads 1..10 images/PDF pages to the private `receipts` bucket at
 * {household_id}/{receipt_id}/{n}.{ext}, registers them in receipt_files, then calls:
 *   POST /receipt-scan { receipt_id }
 * We extract with Claude vision (or a labelled simulation), validate every amount in integer cents,
 * reconcile line items against the stated total, categorize (household rules → keywords → AI),
 * look for duplicates, and save a DRAFT. Nothing is counted until the user confirms in Receipt Review,
 * which calls create_transaction(payload with receipt_id).
 */
import { z } from 'zod';
import { aiConfigured, extractReceipt, type ReceiptInput } from '../_shared/ai.ts';
import { adminClient, rateLimit, requireMember, requireUser } from '../_shared/auth.ts';
import { allocateReceipt, categorize, findMatches, formatMoney, reconcileReceipt, redactSensitive, todayIn, type MerchantRule, type SourceRecord } from '../_shared/core/index.ts';
import { bytesToB64 } from '../_shared/email/types.ts';
import { handler, HttpError, json, readJson } from '../_shared/http.ts';

const MAX_FILES = 10;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 30 * 1024 * 1024;

Deno.serve(
  handler(async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
    const { user, db } = await requireUser(req);
    const { receipt_id } = z.object({ receipt_id: z.string().uuid() }).parse(await readJson(req));

    // RLS: the caller must be able to see the receipt; only the uploader may process it.
    const { data: receipt } = await db.from('receipts').select('id, household_id, uploaded_by, status, visibility').eq('id', receipt_id).maybeSingle();
    if (!receipt) throw new HttpError(404, 'Receipt not found', 'not_found');
    if (receipt.uploaded_by !== user.id) throw new HttpError(403, 'Only the person who scanned this receipt can process it', 'forbidden');
    await requireMember(db, receipt.household_id, ['owner', 'admin', 'adult']);
    if (receipt.status === 'confirmed') throw new HttpError(409, 'Receipt already saved', 'already_confirmed');
    await rateLimit(`receipt-scan:${user.id}`, 40, 3600);

    const { data: files } = await db.from('receipt_files').select('storage_path, mime_type, sha256, byte_size, page_number').eq('receipt_id', receipt_id).order('page_number');
    if (!files?.length) throw new HttpError(400, 'Upload at least one image or PDF first', 'no_files');
    if (files.length > MAX_FILES) throw new HttpError(400, `At most ${MAX_FILES} pages per receipt`, 'too_many_files');
    const total = files.reduce((s: number, f: { byte_size: number }) => s + f.byte_size, 0);
    if (total > MAX_TOTAL_BYTES) throw new HttpError(413, 'Receipt files are too large; try lower resolution photos', 'too_large');

    const admin = adminClient();
    await admin.from('receipts').update({ status: 'processing', error: null }).eq('id', receipt_id);
    const { data: job } = await admin.from('ai_processing_jobs').insert({ household_id: receipt.household_id, requested_by: user.id, job_type: 'receipt_extraction', status: 'running', target_id: receipt_id, is_simulated: !aiConfigured(), attempts: 1 }).select('id').single();

    try {
      // Download through the user's client so storage RLS also applies.
      const inputs: ReceiptInput[] = [];
      for (const f of files as { storage_path: string; mime_type: string; byte_size: number }[]) {
        if (f.byte_size > MAX_BYTES) throw new HttpError(413, 'A page is larger than 20 MB', 'too_large');
        if (f.mime_type === 'image/heic') throw new HttpError(415, 'HEIC images must be converted to JPEG before upload', 'unsupported');
        const { data, error } = await db.storage.from('receipts').download(f.storage_path);
        if (error || !data) throw new HttpError(404, 'A receipt page could not be read from storage', 'storage');
        inputs.push({ mimeType: f.mime_type, base64: bytesToB64(new Uint8Array(await data.arrayBuffer())) });
      }

      const [cats, rulesRes, hh] = await Promise.all([
        db.from('categories').select('id, key').eq('household_id', receipt.household_id).eq('is_archived', false),
        db.from('merchant_rules').select('id, match_type, pattern, field, category_id, for_member_id, priority').eq('household_id', receipt.household_id),
        db.from('households').select('timezone').eq('id', receipt.household_id).single(),
      ]);
      const idByKey = new Map<string, string>();
      for (const c of (cats.data ?? []) as { id: string; key: string | null }[]) if (c.key) idByKey.set(c.key, c.id);
      const rules: MerchantRule[] = ((rulesRes.data ?? []) as any[]).map((r) => ({ id: r.id, matchType: r.match_type, pattern: r.pattern, field: r.field, categoryId: r.category_id, forMemberId: r.for_member_id, priority: r.priority }));

      const { data: ex, meta } = await extractReceipt(inputs, [...idByKey.keys()]);

      // Quality checks the user will see in Receipt Review.
      const warnings: string[] = [];
      if (ex.total === null) warnings.push('Total not found — please enter it.');
      if (!ex.merchant_name) warnings.push('Merchant not found.');
      if (!ex.purchase_date) warnings.push('Date not found — defaulted to today.');
      if (ex.confidence < 0.6) warnings.push('The image was hard to read; double-check amounts.');
      const today = todayIn(hh.data?.timezone ?? 'America/New_York');
      if (ex.purchase_date && ex.purchase_date > today) warnings.push('The date is in the future.');

      const categoryFor = (description: string | null, suggestion: string | null | undefined) => {
        const r = categorize({ merchantName: ex.merchant_name, description, aiSuggestion: suggestion ? { categoryKey: suggestion, confidence: 0.7 } : null }, rules);
        if (!r.categoryKey) return { categoryId: null, source: r.source };
        return { categoryId: idByKey.get(r.categoryKey) ?? (rules.some((x) => x.categoryId === r.categoryKey) ? r.categoryKey : null), source: r.source, forMemberId: r.forMemberId ?? null };
      };
      const items = ex.line_items
        .filter((li) => li.amount !== null)
        .map((li, i) => {
          const c = categoryFor(li.description, li.suggested_category);
          return { id: String(i), description: redactSensitive(li.description), quantity: li.quantity, unit_price_cents: li.unit_price, amount_cents: li.amount!, discount_cents: li.discount ?? 0, category_id: c.categoryId, category_source: c.source, for_member_id: (c as { forMemberId?: string | null }).forMemberId ?? null };
        });
      const totalCents = ex.total ?? 0;
      const rec = items.length && totalCents > 0
        ? reconcileReceipt({ lineItems: items.map((li) => ({ id: li.id, amount: li.amount_cents, discount: li.discount_cents })), orderDiscount: ex.discount_total ?? 0, tax: ex.tax ?? 0, shipping: ex.shipping ?? 0, tip: ex.tip ?? 0, fees: ex.fees ?? 0, total: totalCents })
        : null;
      if (rec && !rec.ok) warnings.push(`Line items and charges add to ${formatMoney(rec.computedTotal)} but the receipt total is ${formatMoney(rec.statedTotal)}. Adjust an amount or accept the difference.`);
      const allocations = totalCents > 0
        ? allocateReceipt('draft', { lineItems: items.map((li) => ({ id: li.id, amount: li.amount_cents, discount: li.discount_cents, categoryId: li.category_id, forMemberId: li.for_member_id })), total: totalCents }).map((a) => ({ amount_cents: a.amount, category_id: a.categoryId, for_member_id: a.forMemberId, project_id: null }))
        : [];

      // Duplicate detection: identical file already uploaded, or matching evidence on an existing expense.
      const shas = (files as { sha256: string }[]).map((f) => f.sha256);
      const { data: sameFile } = await db.from('receipt_files').select('receipt_id').eq('household_id', receipt.household_id).in('sha256', shas).neq('receipt_id', receipt_id).limit(1);
      if (sameFile?.length) warnings.push('This exact image was already uploaded for another receipt.');
      const date = ex.purchase_date ?? today;
      const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
      const { data: srcRows } = await db
        .from('transaction_sources')
        .select('id, transaction_id, source_type, amount_cents, source_date, merchant_name, order_number, invoice_number, receipt_number, attachment_sha256, payment_last4, transactions!inner(deleted_at)')
        .eq('household_id', receipt.household_id)
        .gte('source_date', shift(date, -10))
        .lte('source_date', shift(date, 10))
        .is('transactions.deleted_at', null)
        .limit(500);
      const candidates: (SourceRecord & { transactionId: string })[] = ((srcRows ?? []) as any[]).map((s) => ({ id: s.id, transactionId: s.transaction_id, source: s.source_type, merchantName: s.merchant_name, amount: Number(s.amount_cents), date: s.source_date, orderNumber: s.order_number, invoiceNumber: s.invoice_number, receiptNumber: s.receipt_number, attachmentSha256: s.attachment_sha256, paymentLast4: s.payment_last4 }));
      const incoming: SourceRecord = { id: `receipt:${receipt_id}`, source: 'receipt_scan', merchantName: ex.merchant_name, amount: totalCents, date, receiptNumber: ex.receipt_number ?? null, orderNumber: ex.order_number ?? null, invoiceNumber: ex.invoice_number ?? null, attachmentSha256: shas[0] ?? null, paymentLast4: ex.card_last4 ?? null, itemDescriptions: items.map((i) => i.description) };
      const matches = totalCents > 0 ? findMatches(incoming, candidates).slice(0, 5).map((m) => ({ transaction_id: candidates.find((c) => c.id === m.candidateId)!.transactionId, decision: m.result.decision, score: m.result.score, reasons: m.result.reasons })) : [];
      if (matches.some((m) => m.decision === 'auto_link')) warnings.push('This looks like a purchase that is already recorded.');

      const draft = {
        merchant_name: ex.merchant_name,
        purchase_date: date,
        receipt_number: ex.receipt_number ?? null,
        order_number: ex.order_number ?? null,
        card_last4: ex.card_last4 ?? null,
        payment_method: ex.payment_method ?? null,
        subtotal_cents: ex.subtotal,
        discount_cents: ex.discount_total,
        tax_cents: ex.tax,
        shipping_cents: ex.shipping,
        tip_cents: ex.tip,
        fees_cents: ex.fees,
        total_cents: ex.total,
        line_items: items,
        allocations,
        confidence: ex.confidence,
        simulated: meta.simulated,
        notes: ex.notes ?? null,
      };
      const reconciliation = rec ? { ok: rec.ok, difference_cents: rec.difference, items_subtotal_cents: rec.itemsSubtotal, computed_total_cents: rec.computedTotal } : { ok: items.length === 0, difference_cents: null };
      await admin.from('receipts').update({ status: 'needs_review', merchant_name: ex.merchant_name, purchase_date: date, total_cents: ex.total, extraction: draft, reconciliation: { ...reconciliation, warnings, matches } }).eq('id', receipt_id);
      await admin.from('ai_processing_jobs').update({ status: 'succeeded', model: meta.model, input_tokens: meta.inputTokens ?? null, output_tokens: meta.outputTokens ?? null, finished_at: new Date().toISOString() }).eq('id', job!.id);
      return json({ receipt_id, draft, reconciliation, warnings, matches });
    } catch (e) {
      const message = e instanceof HttpError ? e.message : 'We could not read this receipt. Try a clearer photo or enter it manually.';
      await admin.from('receipts').update({ status: 'failed', error: message }).eq('id', receipt_id);
      await admin.from('ai_processing_jobs').update({ status: 'failed', error: message, finished_at: new Date().toISOString() }).eq('id', job!.id);
      throw e instanceof HttpError ? e : new HttpError(502, message, 'extraction_failed');
    }
  }),
);

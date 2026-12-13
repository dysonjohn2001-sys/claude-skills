/**
 * Account data rights.
 *   POST /account/export   -> JSON export of the caller's data (RLS-scoped)
 *   POST /account/delete   { confirm: "DELETE" } -> removes the caller's account and private data
 * Owners of households with other adults must transfer ownership first (enforced in prepare_account_deletion).
 */
import { z } from 'zod';
import { adminClient, rateLimit, requireUser } from '../_shared/auth.ts';
import { handler, HttpError, json, readJson } from '../_shared/http.ts';

Deno.serve(
  handler(async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
    const path = new URL(req.url).pathname.replace(/^.*\/account/, '');
    const { user, db } = await requireUser(req);
    if (path === '/export') {
      await rateLimit(`export:${user.id}`, 10, 3600);
      const { data, error } = await db.rpc('export_my_data');
      if (error) throw new Error(error.message);
      return json(data);
    }
    if (path === '/delete') {
      z.object({ confirm: z.literal('DELETE') }).parse(await readJson(req));
      await rateLimit(`delete:${user.id}`, 3, 3600);
      const admin = adminClient();
      // Collect storage paths of receipts this user uploaded before rows disappear.
      const { data: files } = await admin.from('receipt_files').select('storage_path, receipts!inner(uploaded_by)').eq('receipts.uploaded_by', user.id);
      const { error } = await db.rpc('prepare_account_deletion');
      if (error) throw new HttpError(409, error.message, 'cannot_delete');
      const paths = (files ?? []).map((f: { storage_path: string }) => f.storage_path);
      for (let i = 0; i < paths.length; i += 100) await admin.storage.from('receipts').remove(paths.slice(i, i + 100));
      const { error: delErr } = await admin.auth.admin.deleteUser(user.id);
      if (delErr) throw new Error(delErr.message);
      return json({ deleted: true });
    }
    throw new HttpError(404, 'Not found', 'not_found');
  }),
);

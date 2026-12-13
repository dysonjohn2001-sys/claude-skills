/**
 * Ledger AI. POST { household_id, question, history? }
 * Answers come from deterministic, validated report tools run on data loaded through the caller's RLS
 * context — so private transactions of other members are never visible to the model or the answer.
 * The assistant is read-only: it never edits data; suggested changes are shown to the user to confirm in the app.
 */
import { z } from 'zod';
import { askLedger } from '../_shared/ai.ts';
import { adminClient, rateLimit, requireMember, requireUser } from '../_shared/auth.ts';
import { todayIn } from '../_shared/core/index.ts';
import { handler, HttpError, json, readJson } from '../_shared/http.ts';
import { loadHousehold } from '../_shared/loader.ts';

const Body = z.object({
  household_id: z.string().uuid(),
  question: z.string().trim().min(2).max(500),
  history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) })).max(20).default([]),
});

Deno.serve(
  handler(async (req) => {
    if (req.method !== 'POST') throw new HttpError(405, 'Method not allowed');
    const { user, db } = await requireUser(req);
    const body = Body.parse(await readJson(req, 100_000));
    await requireMember(db, body.household_id, ['owner', 'admin', 'adult']);
    await rateLimit(`ledger-ai:${user.id}`, 60, 3600);
    const data = await loadHousehold(db, body.household_id);
    const today = todayIn(data.household.timezone);
    const answer = await askLedger(body.question, body.history, { transactions: data.transactions, categories: data.categories, members: data.members, projects: data.projects, today });
    await adminClient().from('ai_processing_jobs').insert({ household_id: body.household_id, requested_by: user.id, job_type: 'assistant', status: 'succeeded', model: answer.meta.model, input_tokens: answer.meta.inputTokens ?? null, output_tokens: answer.meta.outputTokens ?? null, is_simulated: answer.meta.simulated, attempts: 1, finished_at: new Date().toISOString() });
    return json({ answer: answer.answer, results: answer.results, simulated: answer.meta.simulated });
  }),
);

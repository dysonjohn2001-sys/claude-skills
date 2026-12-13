import type { SupabaseClient } from '@supabase/supabase-js';
import type { Budget, Category, Member, MerchantRule, Project, Transaction } from './core/index.ts';

/** Load household data through a client. With a user client every row is filtered by RLS (private expenses stay private). */
export async function loadHousehold(db: SupabaseClient, householdId: string, opts: { from?: string; to?: string } = {}) {
  const hh = await db.from('households').select('id, name, timezone, currency, is_demo').eq('id', householdId).single();
  if (hh.error) throw new Error(hh.error.message);
  const [cats, members, projects, projectMembers, budgets, rules] = await Promise.all([
    db.from('categories').select('id, key, name, parent_id, icon, color, classification').eq('household_id', householdId).eq('is_archived', false),
    db.from('household_members').select('id, display_name, role, color, user_id').eq('household_id', householdId).eq('status', 'active'),
    db.from('projects').select('id, name, start_date, end_date, budget_cents, notes').eq('household_id', householdId),
    db.from('project_members').select('project_id, member_id'),
    db.from('budgets').select('id, name, amount_cents, period, category_id, member_id, project_id, rollover, alert_thresholds').eq('household_id', householdId).eq('is_active', true).eq('is_template', false),
    db.from('merchant_rules').select('id, match_type, pattern, field, category_id, for_member_id, priority').eq('household_id', householdId),
  ]);
  for (const r of [cats, members, projects, projectMembers, budgets, rules]) if (r.error) throw new Error(r.error.message);

  const transactions: Transaction[] = [];
  const pageSize = 1000;
  for (let page = 0; ; page++) {
    let q = db
      .from('transactions')
      .select('id, household_id, kind, status, amount_cents, currency, txn_date, merchant_name, description, paid_by_member_id, visibility, payment_account_type, payment_last4, refund_of_id, primary_source, needs_review, is_demo, transaction_allocations(id, amount_cents, category_id, for_member_id, project_id, is_reimbursable, is_business)')
      .eq('household_id', householdId)
      .is('deleted_at', null)
      .order('txn_date', { ascending: true })
      .order('id')
      .range(page * pageSize, page * pageSize + pageSize - 1);
    if (opts.from) q = q.gte('txn_date', opts.from);
    if (opts.to) q = q.lte('txn_date', opts.to);
    const r = await q;
    if (r.error) throw new Error(r.error.message);
    for (const t of r.data as any[]) {
      transactions.push({
        id: t.id,
        householdId: t.household_id,
        kind: t.kind,
        status: t.status,
        amount: Number(t.amount_cents),
        currency: t.currency,
        date: t.txn_date,
        merchantName: t.merchant_name,
        description: t.description,
        paidByMemberId: t.paid_by_member_id,
        visibility: t.visibility,
        paymentAccountType: t.payment_account_type,
        paymentLast4: t.payment_last4,
        refundOfId: t.refund_of_id,
        source: t.primary_source,
        needsReview: t.needs_review,
        isDemo: t.is_demo,
        allocations: (t.transaction_allocations ?? []).map((a: any) => ({
          id: a.id,
          transactionId: t.id,
          amount: Number(a.amount_cents),
          categoryId: a.category_id,
          forMemberId: a.for_member_id,
          projectId: a.project_id,
          isReimbursable: a.is_reimbursable,
          isBusiness: a.is_business,
        })),
      });
    }
    if (r.data.length < pageSize) break;
  }

  const categories: (Category & { key: string | null })[] = (cats.data as any[]).map((c) => ({ id: c.id, key: c.key, name: c.name, parentId: c.parent_id, icon: c.icon, color: c.color, classification: c.classification }));
  const memberList: (Member & { userId: string | null })[] = (members.data as any[]).map((m) => ({ id: m.id, displayName: m.display_name, role: m.role, color: m.color, userId: m.user_id }));
  const projectIds = new Set((projects.data as any[]).map((p) => p.id));
  const projectList: Project[] = (projects.data as any[]).map((p) => ({
    id: p.id,
    name: p.name,
    startDate: p.start_date,
    endDate: p.end_date,
    budget: p.budget_cents === null ? null : Number(p.budget_cents),
    notes: p.notes,
    memberIds: (projectMembers.data as any[]).filter((x) => x.project_id === p.id && projectIds.has(p.id)).map((x) => x.member_id),
  }));
  const budgetList: Budget[] = (budgets.data as any[]).map((b) => ({ id: b.id, name: b.name, amount: Number(b.amount_cents), period: b.period, categoryId: b.category_id, memberId: b.member_id, projectId: b.project_id, rollover: b.rollover, alertThresholds: (b.alert_thresholds ?? []).map(Number) }));
  const ruleList: MerchantRule[] = (rules.data as any[]).map((r) => ({ id: r.id, matchType: r.match_type, pattern: r.pattern, field: r.field, categoryId: r.category_id, forMemberId: r.for_member_id, priority: r.priority }));
  return { household: hh.data as { id: string; name: string; timezone: string; currency: string; is_demo: boolean }, transactions, categories, members: memberList, projects: projectList, budgets: budgetList, rules: ruleList };
}

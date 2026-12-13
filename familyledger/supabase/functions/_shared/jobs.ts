/** Daily household automation; see scheduled-jobs/index.ts. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays, budgetProgress, detectRecurring, formatMoney, monthPeriod, normalizeMerchant, resolvePeriod, Reporter, todayIn, type Charge } from './core/index.ts';
import { loadHousehold } from './loader.ts';
import { householdAdults, notify } from './notify.ts';

const OVER = 1.01; // marker stored in budget_periods.alerts_sent for "over budget"

export async function runHousehold(admin: SupabaseClient, householdId: string) {
  const data = await loadHousehold(admin, householdId);
  const today = todayIn(data.household.timezone);
  const shared = data.transactions.filter((t) => t.visibility === 'shared');
  const adults = await householdAdults(admin, householdId);
  const stats = { recurring: 0, priceIncreases: 0, billsCreated: 0, billsPaid: 0, billsMissed: 0, reminders: 0, budgetAlerts: 0 };

  // 1. Recurring detection over the last 400 days of shared, posted purchases.
  const since = addDays(today, -400);
  const charges: Charge[] = shared
    .filter((t) => t.kind === 'purchase' && t.status === 'posted' && t.merchantName && t.date >= since)
    .map((t) => ({ id: t.id, merchantName: t.merchantName!, amount: t.amount, date: t.date, paymentLast4: t.paymentLast4 }));
  const series = detectRecurring(charges, today);
  const { data: existing } = await admin.from('recurring_expenses').select('id, merchant_key, frequency, status, last_amount_cents, is_subscription').eq('household_id', householdId);
  const SUBSCRIPTION_HINT = /netflix|spotify|hulu|disney|apple|google|youtube|amazon prime|icloud|xbox|playstation|peacock|max|paramount|audible|adobe|microsoft|dropbox|gym|planet fitness/i;
  for (const s of series) {
    const prev = (existing ?? []).find((e: any) => e.merchant_key === s.merchantKey && e.frequency === s.frequency) as any;
    if (prev?.status === 'dismissed' || prev?.status === 'ended') continue;
    const row = {
      household_id: householdId,
      merchant_name: s.merchantName,
      merchant_key: s.merchantKey,
      frequency: s.frequency,
      expected_amount_cents: s.expectedAmount,
      last_amount_cents: s.lastAmount,
      previous_amount_cents: s.previousAmount,
      last_date: s.lastDate,
      next_expected_date: s.nextExpectedDate,
      is_subscription: prev?.is_subscription ?? (SUBSCRIPTION_HINT.test(s.merchantName) && (s.amountStable || !!s.priceIncrease)),
      status: prev?.status ?? 'predicted',
      confidence: Math.round(s.confidence * 1000) / 1000,
    };
    const { data: up } = await admin.from('recurring_expenses').upsert(row, { onConflict: 'household_id,merchant_key,frequency' }).select('id').single();
    stats.recurring++;
    if (s.priceIncrease && prev && Number(prev.last_amount_cents) !== s.lastAmount) {
      stats.priceIncreases++;
      await notify(admin, adults, { householdId, type: 'price_increase', title: `${s.merchantName} went up`, body: `${formatMoney(s.priceIncrease.from)} → ${formatMoney(s.priceIncrease.to)} (+${(s.priceIncrease.pct * 100).toFixed(0)}%), about ${formatMoney((s.priceIncrease.to - s.priceIncrease.from) * (s.annualizedCost / Math.max(1, s.lastAmount)))} more a year.`, data: { route: '/recurring', recurring_id: up?.id } });
    }
    if (row.is_subscription && up) {
      await admin.from('subscriptions').upsert({ household_id: householdId, recurring_expense_id: up.id, service_name: s.merchantName, frequency: s.frequency, amount_cents: s.lastAmount, next_renewal_date: s.nextExpectedDate }, { onConflict: 'recurring_expense_id' });
    }
  }

  // 2. Bills: schedule the next 35 days from confirmed/predicted recurring series.
  const { data: recurring } = await admin.from('recurring_expenses').select('id, merchant_name, expected_amount_cents, next_expected_date, status').eq('household_id', householdId).in('status', ['predicted', 'confirmed']);
  const { data: bills } = await admin.from('bills').select('id, recurring_expense_id, payee, amount_due_cents, due_date, status').eq('household_id', householdId).gte('due_date', addDays(today, -40));
  for (const r of (recurring ?? []) as any[]) {
    if (!r.next_expected_date || r.next_expected_date > addDays(today, 35)) continue;
    if ((bills ?? []).some((b: any) => b.recurring_expense_id === r.id && b.due_date === r.next_expected_date)) continue;
    await admin.from('bills').insert({ household_id: householdId, recurring_expense_id: r.id, payee: r.merchant_name, amount_due_cents: r.expected_amount_cents, due_date: r.next_expected_date });
    stats.billsCreated++;
  }
  for (const b of (bills ?? []) as any[]) {
    if (b.status !== 'upcoming') continue;
    // Paid when a shared posted purchase from the same payee lands near the due date with a similar amount.
    const key = normalizeMerchant(b.payee);
    const paid = shared.find((t) => t.kind === 'purchase' && t.status === 'posted' && t.merchantName && normalizeMerchant(t.merchantName) === key && t.date >= addDays(b.due_date, -10) && t.date <= addDays(b.due_date, 7) && Math.abs(t.amount - Number(b.amount_due_cents)) <= Math.max(500, Number(b.amount_due_cents) * 0.25));
    if (paid) {
      await admin.from('bills').update({ status: 'paid', paid_transaction_id: paid.id }).eq('id', b.id);
      stats.billsPaid++;
    } else if (b.due_date < addDays(today, -3)) {
      await admin.from('bills').update({ status: 'missed' }).eq('id', b.id);
      stats.billsMissed++;
      await notify(admin, adults, { householdId, type: 'bill_missed', title: `${b.payee} may be unpaid`, body: `${formatMoney(Number(b.amount_due_cents))} was due ${b.due_date} and no payment was found.`, data: { route: '/bills', bill_id: b.id } });
    } else if (b.due_date === addDays(today, 3) || b.due_date === today) {
      stats.reminders++;
      await notify(admin, adults, { householdId, type: 'bill_due', title: b.due_date === today ? `${b.payee} is due today` : `${b.payee} is due in 3 days`, body: `${formatMoney(Number(b.amount_due_cents))} scheduled for ${b.due_date}. Scheduled bills are not counted as spending until paid.`, data: { route: '/bills', bill_id: b.id } });
    }
  }

  // 3. Budget alerts.
  const reporter = new Reporter(shared, data.categories, data.members);
  for (const b of data.budgets) {
    if (b.period !== 'monthly' && b.period !== 'annual') continue;
    const period = b.period === 'monthly' ? monthPeriod(today) : { start: `${today.slice(0, 4)}-01-01`, end: `${today.slice(0, 4)}-12-31` };
    const spent = reporter.expensesFor(period, { categoryIds: b.categoryId ? [b.categoryId] : undefined, memberIds: b.memberId ? [b.memberId] : undefined, projectId: b.projectId ?? undefined });
    const { data: bp } = await admin.from('budget_periods').upsert({ budget_id: b.id, household_id: householdId, period_start: period.start, period_end: period.end, amount_cents: b.amount }, { onConflict: 'budget_id,period_start', ignoreDuplicates: false }).select('id, alerts_sent, rollover_in_cents').single();
    const p = budgetProgress({ amount: b.amount, spent, period, today, rolloverIn: Number(bp?.rollover_in_cents ?? 0), thresholds: b.alertThresholds?.length ? b.alertThresholds : undefined });
    const sent = new Set(((bp?.alerts_sent ?? []) as (string | number)[]).map(Number));
    const crossed = p.crossedThresholds.map((t) => (t === Infinity ? OVER : t)).filter((t) => !sent.has(t));
    if (!crossed.length) continue;
    const top = Math.max(...crossed);
    const title = top === OVER ? `Over budget: ${b.name}` : `${b.name}: ${Math.round(top * 100)}% used`;
    const body = top === OVER
      ? `${formatMoney(p.spent)} spent of ${formatMoney(p.budgeted)} — ${formatMoney(-p.remaining)} over.`
      : `${formatMoney(p.remaining)} left for ${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'} (${formatMoney(p.dailyAllowable)}/day). Projected ${formatMoney(p.projectedSpend)}.`;
    await notify(admin, adults, { householdId, type: 'budget_alert', title, body, data: { route: '/budgets', budget_id: b.id } });
    await admin.from('budget_periods').update({ alerts_sent: [...sent, ...crossed] }).eq('id', bp!.id);
    stats.budgetAlerts++;
  }

  // 4. Summaries.
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  if (dow === 1) {
    const s = reporter.summary({ start: addDays(today, -7), end: addDays(today, -1) });
    await notify(admin, adults, { householdId, type: 'weekly_summary', title: 'Your week in review', body: `Spent ${formatMoney(s.expenses)}${s.byCategory[0] ? `, most on ${s.byCategory[0].label}` : ''}.`, data: { route: '/reports' } });
  }
  if (today.endsWith('-01')) {
    const s = reporter.summary(resolvePeriod('last_month', today));
    await notify(admin, adults, { householdId, type: 'monthly_summary', title: 'Last month at a glance', body: `Income ${formatMoney(s.income)}, spending ${formatMoney(s.expenses)}, net ${formatMoney(s.netCashFlow)}.`, data: { route: '/reports' } });
  }
  return stats;
}


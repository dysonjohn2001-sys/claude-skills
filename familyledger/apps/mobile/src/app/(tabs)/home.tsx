import { addMonths, budgetProgress, daysBetween, formatMoney, monthKey, monthRange, startOfMonth, type DateRange } from '@familyledger/core';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, View } from 'react-native';
import { useApp } from '@/state/app';
import { useLedger } from '@/data/selectors';
import { usePeriod } from '@/state/period';
import { useTheme } from '@/theme/ThemeContext';
import { space } from '@/theme/tokens';
import { Donut, MonthlyBars, TrendLine } from '@/ui/charts';
import { PeriodBar, TxnRow, pctText } from '@/ui/finance';
import { Badge, Banner, Card, ErrorState, Grid, HeroCard, IconButton, LoadingState, Money, ProgressBar, Row, Screen, SectionHeader, Stat, Text, useLayout } from '@/ui/primitives';

export default function Home() {
  const { ledger, isLoading, error, refetch, isRefetching } = useLedger();
  if (error) return <Screen><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen><LoadingState label="Loading your household…" /></Screen>;
  return <Dashboard ledger={ledger} refreshing={isRefetching} onRefresh={refetch} />;
}

function Dashboard({ ledger, refreshing, onRefresh }: { ledger: NonNullable<ReturnType<typeof useLedger>['ledger']>; refreshing: boolean; onRefresh: () => void }) {
  const { snap, reporter } = ledger;
  const { mode } = useApp();
  const router = useRouter();
  const t = useTheme();
  const { width, wide, contentWidth } = useLayout();
  const period = usePeriod(snap.today);
  const { range, partial, comparison } = period;
  const chartWidth = (wide ? contentWidth / 2 : width) - space.lg * 4;

  const s = useMemo(() => reporter.summary(range, {}, snap.today), [reporter, range, snap.today]);
  const mom = useMemo(() => reporter.monthOverMonth(range, snap.today), [reporter, range, snap.today]);
  const upcoming = snap.bills.filter((b) => b.status === 'upcoming' && b.dueDate > snap.today && b.dueDate <= range.end).reduce((a, b) => a + b.amountDue, 0);
  const proj = partial ? reporter.projection(range, snap.today, upcoming) : null;

  // 6-month trend ending at the period's end month.
  const months = useMemo(() => {
    const endMonth = startOfMonth(range.end > snap.today ? snap.today : range.end);
    const r: DateRange = { start: addMonths(endMonth, -5), end: monthRange(monthKey(endMonth)).end };
    return reporter.monthlySeries(r);
  }, [reporter, range.end, snap.today]);

  const cumulative = useMemo(() => {
    const cur = reporter.dailySeries({ start: comparison.current.start, end: comparison.current.end });
    const prev = reporter.dailySeries({ start: comparison.previous.start, end: comparison.previous.end });
    return { cur: cumulativeSeries(cur.map((d) => d.expenses)), prev: cumulativeSeries(prev.map((d) => d.expenses)) };
  }, [reporter, comparison]);

  const categories = s.byCategory.filter((c) => c.amount > 0).slice(0, 7);
  const catTotal = categories.reduce((a, c) => a + c.amount, 0);

  const monthlyBudgets = snap.budgets.filter((b) => b.period === 'monthly').slice(0, 4).map((b) => {
    const mr = monthRange(monthKey(snap.today));
    const spent = reporter.expensesFor(mr, { categoryIds: b.categoryId ? [b.categoryId] : undefined, memberIds: b.memberId ? [b.memberId] : undefined, projectId: b.projectId ?? undefined });
    return { b, p: budgetProgress({ amount: b.amount, spent, period: mr, today: snap.today }) };
  });

  const unread = snap.notifications.filter((n) => !n.read).length;
  const openTxns = (params: Record<string, string>) => router.push({ pathname: '/(tabs)/transactions', params: { start: range.start, end: range.end, ...params } });
  const nextBills = snap.bills.filter((b) => b.status === 'upcoming' && b.dueDate >= snap.today).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 3);
  const unusual = reporter.unusual(range).slice(0, 3);

  return (
    <Screen refreshing={refreshing} onRefresh={onRefresh}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Text variant="caption" muted>{snap.household.name}</Text>
          <Text variant="title">Hi, {snap.me.displayName.split(' ')[0]}</Text>
        </View>
        {mode === 'demo' ? <Badge label="DEMO DATA" tone="warning" icon="flask" /> : null}
        <IconButton icon={unread ? 'notifications' : 'notifications-outline'} label={`Notifications, ${unread} unread`} onPress={() => router.push('/notifications')} />
        <IconButton icon="sparkles-outline" label="Ask Ledger AI" onPress={() => router.push('/assistant')} />
      </Row>

      <PeriodBar today={snap.today} />

      {snap.review.length ? (
        <Banner tone="info" icon="alert-circle" title={`${snap.review.length} item${snap.review.length === 1 ? '' : 's'} need your review`} message="Possible duplicates, refunds and imports we weren't sure about." action="Review" onAction={() => router.push('/review')} />
      ) : null}

      <HeroCard>
        <Text variant="caption" color="#C7D2FE">Spending · {period.label}{partial ? ' (to date)' : ''}</Text>
        <Money cents={s.expenses} variant="display" color="#FFFFFF" />
        <Row gap={space.sm} style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Text variant="caption" color="#C7D2FE">
            {mom.pct === null ? 'No comparison data' : `${pctText(mom.pct)} vs ${partial ? 'same point last period' : 'previous period'} (${formatMoney(mom.previous)})`}
          </Text>
        </Row>
        {proj ? (
          <Text variant="caption" color="#A7F3D0" accessibilityLabel={`Projection, an estimate: about ${formatMoney(proj.projectedExpenses)} by period end`}>
            Projection (estimate): ≈ {formatMoney(proj.projectedExpenses)} by {range.end.slice(5).replace('-', '/')} · includes {formatMoney(upcoming)} in scheduled bills
          </Text>
        ) : null}
      </HeroCard>

      <Grid min={150}>
        <Card onPress={() => openTxns({ kind: 'income' })} accessibilityLabel={`Income ${formatMoney(s.income)}`}><Stat label="Income" cents={s.income} tone="positive" /></Card>
        <Card accessibilityLabel={`Net cash flow ${formatMoney(s.netCashFlow)}`}><Stat label="Net cash flow" cents={s.netCashFlow} tone={s.netCashFlow >= 0 ? 'positive' : 'negative'} sub={s.savingsRate === null ? undefined : `Savings rate ${Math.round(s.savingsRate * 100)}%`} /></Card>
        <Card><Stat label="Avg daily spend" cents={s.averageDailySpend} /></Card>
        <Card onPress={() => router.push('/bills')} accessibilityLabel={`Upcoming bills this period ${formatMoney(upcoming)}, scheduled not spent`}><Stat label="Upcoming bills" cents={upcoming} sub="Scheduled · not yet spent" /></Card>
        <Card><Stat label="Cash outflow" cents={s.cashOutflow} sub="Incl. savings & card payments" /></Card>
        <Card><Stat label="Saved & invested" cents={s.savingsContributions} /></Card>
      </Grid>
      {s.privateContributed > 0 ? (
        <Text variant="caption" muted>Includes {formatMoney(s.privateContributed)} of private spending shared as totals only.</Text>
      ) : null}

      <Grid min={340}>
        <Card>
          <SectionHeader title="Where it went" action="All" onAction={() => openTxns({})} />
          {categories.length ? (
            <Donut
              slices={categories.map((c, i) => ({ label: c.label, value: c.amount, color: ledger.category(c.key)?.color ?? t.chart[i % t.chart.length], onPress: c.key === 'private' ? undefined : () => openTxns({ category: c.key }) }))}
              centerLabel="Spent"
              centerValue={formatMoney(catTotal, { compact: true })}
            />
          ) : (
            <Text muted>No spending in this period yet.</Text>
          )}
        </Card>
        <Card>
          <SectionHeader title="Spending pace" />
          <Text variant="caption" muted>Cumulative spend vs {partial ? 'the same days last period' : 'previous period'} (dashed)</Text>
          <TrendLine current={cumulative.cur} previous={cumulative.prev} width={chartWidth} />
        </Card>
      </Grid>

      <Card>
        <SectionHeader title="Last 6 months" />
        <MonthlyBars
          width={wide ? contentWidth - space.lg * 4 : chartWidth}
          data={months.map((m) => {
            const current = m.month === monthKey(snap.today);
            const r = monthRange(m.month);
            return {
              label: new Date(`${m.month}-15T12:00:00`).toLocaleString('en-US', { month: 'short' }),
              value: m.expenses,
              secondary: m.income,
              estimate: false,
              onPress: () => router.push({ pathname: '/(tabs)/transactions', params: { start: r.start, end: current ? snap.today : r.end } }),
            };
          })}
        />
        <Row gap={space.lg}>
          <Legend color={t.accent} label="Spending" />
          <Legend color={t.chart[1]} label="Income" />
        </Row>
      </Card>

      <Grid min={340}>
        <Card>
          <SectionHeader title="Budgets this month" action="Manage" onAction={() => router.push('/(tabs)/budgets')} />
          {monthlyBudgets.length ? (
            monthlyBudgets.map(({ b, p }) => {
              const tone = p.status === 'over' ? t.danger : p.status === 'at_risk' ? t.warning : p.status === 'caution' ? t.warning : t.success;
              return (
                <View key={b.id} style={{ gap: 4 }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Text variant="label">{b.name}</Text>
                    <Text variant="caption" muted>{formatMoney(p.spent)} of {formatMoney(p.budgeted)}</Text>
                  </Row>
                  <ProgressBar value={p.utilization} color={tone} accessibilityLabel={`${b.name}: ${Math.round(p.utilization * 100)}% used, ${p.statusLabel}`} />
                  <Text variant="caption" color={tone}>{p.status === 'over' ? '⚠︎ ' : p.status === 'on_track' ? '✓ ' : '! '}{p.statusLabel}</Text>
                </View>
              );
            })
          ) : (
            <Text muted>No budgets yet. Set one up to get alerts at 50, 75, 90 and 100%.</Text>
          )}
        </Card>
        <Card>
          <SectionHeader title="Who spent" />
          {s.byMember.filter((m) => m.amount > 0).map((m) => (
            <Pressable key={m.key} accessibilityRole="button" disabled={m.key === 'private'} accessibilityLabel={`${m.label}, ${formatMoney(m.amount)}`} onPress={() => router.push({ pathname: '/members/[id]', params: { id: m.key } })} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 }}>
              <Row gap={space.sm} style={{ alignItems: 'center' }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: ledger.member(m.key)?.color ?? t.textFaint }} />
                <Text variant="label">{m.label}</Text>
              </Row>
              <Money cents={m.amount} />
            </Pressable>
          ))}
          {!s.byMember.some((m) => m.amount > 0) ? <Text muted>No spending yet.</Text> : null}
        </Card>
      </Grid>

      <Grid min={340}>
        <Card>
          <SectionHeader title="Coming up" action="Calendar" onAction={() => router.push('/bills')} />
          {nextBills.length ? nextBills.map((b) => (
            <Row key={b.id} style={{ justifyContent: 'space-between' }}>
              <View>
                <Text variant="label">{b.payee}</Text>
                <Text variant="caption" muted>Due {b.dueDate} · in {daysBetween(snap.today, b.dueDate)} days</Text>
              </View>
              <Money cents={b.amountDue} estimate />
            </Row>
          )) : <Text muted>No upcoming bills detected.</Text>}
        </Card>
        <Card>
          <SectionHeader title="Worth a look" />
          {unusual.length ? unusual.map((u) => (
            <TxnRow key={u.transaction.id} txn={u.transaction} ledger={ledger} />
          )) : <Text muted>Nothing unusual this period.</Text>}
        </Card>
      </Grid>

      <Card>
        <SectionHeader title="Largest transactions" action="See all" onAction={() => openTxns({})} />
        {s.largest.length ? s.largest.slice(0, 5).map((tx) => <TxnRow key={tx.id} txn={tx} ledger={ledger} />) : <Text muted>No transactions in this period.</Text>}
        <Text variant="caption" faint>
          {s.transactionCount} transactions{s.pendingCount ? ` · ${s.pendingCount} pending (not counted until posted)` : ''}. Transfers, card payments and savings are excluded from spending.
        </Text>
      </Card>
    </Screen>
  );
}

const cumulativeSeries = (xs: number[]) => {
  let acc = 0;
  return xs.map((x) => (acc += x));
};

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <Row gap={6} style={{ alignItems: 'center' }}>
      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} />
      <Text variant="caption" muted>{label}</Text>
    </Row>
  );
}

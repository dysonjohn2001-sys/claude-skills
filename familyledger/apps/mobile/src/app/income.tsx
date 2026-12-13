import { addMonths, formatMoney, monthKey, monthRange, startOfMonth } from '@familyledger/core';
import { Stack, useRouter } from 'expo-router';
import { useMemo } from 'react';
import { useLedger } from '@/data/selectors';
import { usePeriod } from '@/state/period';
import { useTheme } from '@/theme/ThemeContext';
import { space } from '@/theme/tokens';
import { MonthlyBars } from '@/ui/charts';
import { PeriodBar, TxnRow } from '@/ui/finance';
import { Button, Card, EmptyState, ErrorState, Grid, LoadingState, Money, Row, Screen, SectionHeader, Stat, Text, useLayout } from '@/ui/primitives';

export default function Income() {
  const router = useRouter();
  const t = useTheme();
  const { width, contentWidth } = useLayout();
  const { ledger, isLoading, error, refetch } = useLedger();
  const today = ledger?.snap.today ?? '2000-01-01';
  const { range, label } = usePeriod(today);
  const data = useMemo(() => {
    if (!ledger) return null;
    const txns = ledger.snap.transactions.filter((x) => (x.kind === 'income' || x.kind === 'interest' || x.kind === 'reimbursement') && x.status === 'posted' && x.date >= range.start && x.date <= range.end).sort((a, b) => b.date.localeCompare(a.date));
    const bySource = new Map<string, number>();
    for (const x of txns) bySource.set(x.merchantName ?? x.description ?? 'Other', (bySource.get(x.merchantName ?? x.description ?? 'Other') ?? 0) + x.amount);
    const s = ledger.reporter.summary(range, {}, today);
    const end = startOfMonth(today);
    const months = ledger.reporter.monthlySeries({ start: addMonths(end, -11), end: monthRange(monthKey(end)).end });
    return { txns, bySource: [...bySource.entries()].sort((a, b) => b[1] - a[1]), s, months };
  }, [ledger, range, today]);
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger || !data) return <Screen edges={[]}><LoadingState /></Screen>;
  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: 'Income' }} />
      <PeriodBar today={today} />
      <Grid min={150}>
        <Card><Stat label={`Income · ${label}`} cents={data.s.income} tone="positive" /></Card>
        <Card><Stat label="Spending" cents={data.s.expenses} /></Card>
        <Card><Stat label="Left over" cents={data.s.netCashFlow} tone={data.s.netCashFlow >= 0 ? 'positive' : 'negative'} sub={data.s.savingsRate === null ? undefined : `Savings rate ${Math.round(data.s.savingsRate * 100)}%`} /></Card>
      </Grid>
      <Card>
        <SectionHeader title="12 months" />
        <MonthlyBars width={Math.min(width, contentWidth) - space.lg * 4} data={data.months.map((m) => ({ label: new Date(`${m.month}-15T12:00:00`).toLocaleString('en-US', { month: 'narrow' }), value: m.income, secondary: m.expenses }))} />
        <Text variant="caption" muted>Green: income · second bar: spending</Text>
      </Card>
      <Card>
        <SectionHeader title="By source" />
        {data.bySource.length ? data.bySource.map(([k, v]) => (
          <Row key={k} style={{ justifyContent: 'space-between' }}><Text>{k}</Text><Money cents={v} color={t.success} /></Row>
        )) : <Text muted>No income recorded in this period.</Text>}
      </Card>
      <Card>
        <SectionHeader title="Deposits" />
        {data.txns.length ? data.txns.map((x) => <TxnRow key={x.id} txn={x} ledger={ledger} />) : <EmptyState icon="cash-outline" title="No income yet" message="Add paychecks and other income to see your savings rate." />}
        {ledger.canWrite ? <Button small kind="secondary" icon="add" title="Add income" onPress={() => router.push('/transaction/new')} /> : null}
        <Text variant="caption" faint>Total: {formatMoney(data.txns.reduce((a, x) => a + x.amount, 0))}. Transfers between your own accounts are not income.</Text>
      </Card>
    </Screen>
  );
}

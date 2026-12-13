import { formatMoney, parseMoney, type Budget, type BudgetProgress } from '@familyledger/core';
import { progressFor } from '@/lib/budgets';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { useLedger } from '@/data/selectors';
import { confirm, errorText, notify } from '@/lib/confirm';
import { useLedgerMutation } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { space } from '@/theme/tokens';
import { CategoryPicker, Sheet } from '@/ui/finance';
import { Badge, Button, Card, Chip, EmptyState, ErrorState, Field, Grid, HeroCard, Ionicons, LoadingState, Money, ProgressBar, Row, Screen, Segmented, Text, type IconName } from '@/ui/primitives';

type Form = { id?: string; name: string; amount: string; period: Budget['period']; categoryId: string | null; memberId: string | null; projectId: string | null; rollover: boolean };
const blank: Form = { name: '', amount: '', period: 'monthly', categoryId: null, memberId: null, projectId: null, rollover: false };

const STATUS_ICON: Record<BudgetProgress['status'], IconName> = { on_track: 'checkmark-circle', caution: 'alert-circle', at_risk: 'warning', over: 'close-circle' };

export default function Budgets() {
  const { ledger, isLoading, error, refetch, isRefetching } = useLedger();
  const t = useTheme();
  const router = useRouter();
  const [form, setForm] = useState<Form | null>(null);
  const [pickCat, setPickCat] = useState(false);
  const save = useLedgerMutation((repo, b: Partial<Budget> & { name: string; amount: number; period: Budget['period'] }) => repo.saveBudget(b));
  const del = useLedgerMutation((repo, id: string) => repo.deleteBudget(id));
  if (error) return <Screen><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen><LoadingState /></Screen>;
  const { snap } = ledger;
  const rows = snap.budgets.map((b) => ({ b, ...progressFor(ledger, b) })).sort((x, y) => y.p.utilization - x.p.utilization);
  const monthly = rows.filter((r) => r.b.period === 'monthly');
  const totalBudget = monthly.reduce((a, r) => a + r.p.budgeted, 0);
  const totalSpent = monthly.reduce((a, r) => a + r.p.spent, 0);
  const tone = (s: BudgetProgress['status']) => (s === 'over' ? t.danger : s === 'on_track' ? t.success : t.warning);

  const submit = async () => {
    if (!form) return;
    let amount: number;
    try {
      amount = parseMoney(form.amount);
    } catch {
      return notify('Enter an amount', 'Budget amount must be a number.');
    }
    if (!form.name.trim() || amount <= 0) return notify('Missing details', 'Give the budget a name and an amount above $0.');
    try {
      await save.mutateAsync({ id: form.id, name: form.name.trim(), amount, period: form.period, categoryId: form.categoryId, memberId: form.memberId, projectId: form.projectId, rollover: form.rollover });
      setForm(null);
    } catch (e) {
      notify('Couldn’t save budget', errorText(e));
    }
  };

  return (
    <Screen refreshing={isRefetching} onRefresh={refetch}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="title">Budgets</Text>
        {ledger.canWrite ? <Button small icon="add" title="New budget" onPress={() => setForm({ ...blank })} /> : null}
      </Row>
      {monthly.length ? (
        <HeroCard>
          <Text variant="caption" color="#C7D2FE">This month · all monthly budgets</Text>
          <Row style={{ alignItems: 'baseline' }} gap={space.sm}>
            <Money cents={totalSpent} variant="display" color="#fff" />
            <Text color="#C7D2FE">of {formatMoney(totalBudget)}</Text>
          </Row>
          <ProgressBar value={totalBudget ? totalSpent / totalBudget : 0} color={totalSpent > totalBudget ? '#F87171' : '#34D399'} accessibilityLabel={`${Math.round((totalSpent / Math.max(1, totalBudget)) * 100)}% of monthly budgets used`} />
          <Text variant="caption" color="#C7D2FE">{formatMoney(Math.max(0, totalBudget - totalSpent))} left · {monthly[0]!.p.daysLeft} days to go</Text>
        </HeroCard>
      ) : null}

      {rows.length === 0 ? (
        <EmptyState icon="pie-chart-outline" title="No budgets yet" message="Create a budget for a category, a family member, or the whole household. You’ll get alerts at 50%, 75%, 90% and 100%." action={ledger.canWrite ? 'Create a budget' : undefined} onAction={() => setForm({ ...blank })} />
      ) : (
        <Grid min={320}>
          {rows.map(({ b, p, rolloverIn, range }) => (
            <Card key={b.id} onPress={() => router.push({ pathname: '/(tabs)/transactions', params: { ...(b.categoryId ? { category: b.categoryId } : {}), ...(b.memberId ? { member: b.memberId } : {}), ...(b.projectId ? { project: b.projectId } : {}), start: range.start, end: range.end } })} accessibilityLabel={`${b.name} budget: ${formatMoney(p.spent)} of ${formatMoney(p.budgeted)}, ${p.statusLabel}`}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Text variant="label">{b.name}</Text>
                  <Text variant="caption" muted>
                    {[b.categoryId ? ledger.categoryName(b.categoryId) : 'All spending', b.memberId && ledger.member(b.memberId)?.displayName, b.period === 'annual' ? 'Yearly' : 'Monthly'].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Row gap={4} style={{ alignItems: 'center' }}>
                  <Ionicons name={STATUS_ICON[p.status]} size={18} color={tone(p.status)} />
                  <Text variant="caption" color={tone(p.status)}>{p.statusLabel}</Text>
                </Row>
              </Row>
              <ProgressBar value={p.utilization} color={tone(p.status)} accessibilityLabel={`${Math.round(p.utilization * 100)}% used`} />
              <Row style={{ justifyContent: 'space-between' }}>
                <Text variant="caption">{formatMoney(p.spent)} of {formatMoney(p.budgeted)} ({Number.isFinite(p.utilization) ? Math.round(p.utilization * 100) : 100}%)</Text>
                <Text variant="caption" color={p.remaining < 0 ? t.danger : t.textMuted}>{p.remaining < 0 ? `${formatMoney(-p.remaining)} over` : `${formatMoney(p.remaining)} left`}</Text>
              </Row>
              <Row wrap gap={6}>
                {p.daysLeft > 0 && p.remaining > 0 ? <Badge label={`${formatMoney(p.dailyAllowable)}/day for ${p.daysLeft} days`} icon="today-outline" /> : null}
                {p.daysLeft > 0 ? <Badge label={`Projection ≈ ${formatMoney(p.projectedSpend)}`} tone={p.projectedOver ? 'warning' : 'neutral'} icon="trending-up-outline" /> : null}
                {rolloverIn ? <Badge label={`${rolloverIn > 0 ? '+' : ''}${formatMoney(rolloverIn)} rolled over`} tone="info" icon="refresh" /> : null}
              </Row>
              {ledger.canWrite ? (
                <Row>
                  <Button small kind="ghost" title="Edit" onPress={() => setForm({ id: b.id, name: b.name, amount: (b.amount / 100).toFixed(2), period: b.period, categoryId: b.categoryId ?? null, memberId: b.memberId ?? null, projectId: b.projectId ?? null, rollover: !!b.rollover })} />
                  <Button small kind="ghost" title="Delete" onPress={async () => {
                    if (await confirm('Delete budget?', `Remove “${b.name}”? Your transactions are not affected.`, 'Delete', true)) del.mutateAsync(b.id).catch((e) => notify('Couldn’t delete', errorText(e)));
                  }} />
                </Row>
              ) : null}
            </Card>
          ))}
        </Grid>
      )}
      <Text variant="caption" faint>Projections are estimates based on your pace so far this period. Alerts are sent at 50%, 75%, 90%, 100% and when you go over.</Text>

      <Sheet visible={!!form} onClose={() => setForm(null)} title={form?.id ? 'Edit budget' : 'New budget'}>
        {form ? (
          <>
            <Field label="Name" value={form.name} onChangeText={(name) => setForm({ ...form, name })} placeholder="e.g. Groceries" />
            <Field label="Amount" value={form.amount} onChangeText={(amount) => setForm({ ...form, amount })} keyboardType="decimal-pad" placeholder="0.00" />
            <Segmented options={[{ value: 'monthly', label: 'Monthly' }, { value: 'annual', label: 'Yearly' }]} value={form.period} onChange={(period) => setForm({ ...form, period })} />
            <Chip label={form.categoryId ? ledger.categoryName(form.categoryId) : 'All categories'} icon="pricetag-outline" selected={!!form.categoryId} onPress={() => setPickCat(true)} />
            {form.categoryId ? <Button small kind="ghost" title="Use all categories" onPress={() => setForm({ ...form, categoryId: null })} /> : null}
            <Text variant="label">Family member</Text>
            <Row wrap gap={6}>
              <Chip label="Everyone" selected={!form.memberId} onPress={() => setForm({ ...form, memberId: null })} />
              {snap.members.map((m) => <Chip key={m.id} label={m.displayName} selected={form.memberId === m.id} onPress={() => setForm({ ...form, memberId: m.id })} />)}
            </Row>
            {snap.projects.length ? (
              <>
                <Text variant="label">Project</Text>
                <Row wrap gap={6}>
                  <Chip label="None" selected={!form.projectId} onPress={() => setForm({ ...form, projectId: null })} />
                  {snap.projects.map((p) => <Chip key={p.id} label={p.name} selected={form.projectId === p.id} onPress={() => setForm({ ...form, projectId: p.id })} />)}
                </Row>
              </>
            ) : null}
            {form.period === 'monthly' ? (
              <Row style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={{ flex: 1 }}>Carry unused money into next month</Text>
                <Switch value={form.rollover} onValueChange={(rollover) => setForm({ ...form, rollover })} accessibilityLabel="Rollover" />
              </Row>
            ) : null}
            <Button title="Save budget" kind="accent" loading={save.isPending} onPress={submit} />
          </>
        ) : null}
      </Sheet>
      <CategoryPicker visible={pickCat} onClose={() => setPickCat(false)} categories={snap.categories} selected={form?.categoryId} onPick={(c) => form && setForm({ ...form, categoryId: c })} />
    </Screen>
  );
}

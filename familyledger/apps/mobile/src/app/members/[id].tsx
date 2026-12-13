import { formatMoney, monthKey } from '@familyledger/core';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { useLedger } from '@/data/selectors';
import { confirm, errorText, notify } from '@/lib/confirm';
import { useLedgerMutation } from '@/state/app';
import { usePeriod } from '@/state/period';
import { useTheme } from '@/theme/ThemeContext';
import { space } from '@/theme/tokens';
import { Donut } from '@/ui/charts';
import { PeriodBar, pctText, Sheet, TxnRow } from '@/ui/finance';
import { Badge, Button, Card, ErrorState, Field, Grid, LoadingState, Row, Screen, SectionHeader, Segmented, Stat, Text } from '@/ui/primitives';

/** Family-member dashboard: spending paid by OR made for this person (e.g. everything for Jaden incl. baseball). */
export default function MemberDashboard() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const t = useTheme();
  const { ledger, isLoading, error, refetch } = useLedger();
  const today = ledger?.snap.today ?? '2000-01-01';
  const period = usePeriod(today);
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState<'adult' | 'admin'>('adult');
  const update = useLedgerMutation((repo, a: { name: string; role?: 'adult' | 'admin' }) => repo.updateMember(id, { displayName: a.name, role: a.role }));
  const remove = useLedgerMutation((repo, mid: string) => repo.removeMember(mid));
  const transfer = useLedgerMutation((repo, mid: string) => repo.transferOwnership(mid));
  const data = useMemo(() => {
    if (!ledger) return null;
    const f = { memberIds: [id] };
    const s = ledger.reporter.summary(period.range, f, today);
    const cmp = ledger.reporter.monthOverMonth(period.range, today, f);
    const yoy = ledger.reporter.yearOverYear(period.range, today, f);
    return { s, cmp, yoy };
  }, [ledger, id, period.range, today]);
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger || !data) return <Screen edges={[]}><LoadingState /></Screen>;
  const m = ledger.member(id);
  if (!m) return <Screen edges={[]}><ErrorState error={new Error('Member not found.')} /></Screen>;
  const { s, cmp, yoy } = data;
  const cats = s.byCategory.filter((c) => c.amount > 0).slice(0, 7);
  const canEditMember = ledger.canManage && m.role !== 'owner';

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: m.displayName }} />
      <Row wrap gap={6}>
        <Badge label={m.role === 'dependent' ? 'Child profile' : m.role} icon="person-outline" />
        {m.id === ledger.snap.me.memberId ? <Badge label="You" tone="accent" /> : null}
      </Row>
      <PeriodBar today={today} />
      <Text variant="caption" muted>Includes purchases {m.displayName} paid for and anything bought for {m.displayName} by others.{m.id !== ledger.snap.me.memberId ? ' Their private items are never shown here.' : ''}</Text>
      <Grid min={150}>
        <Card><Stat label="Spending" cents={s.expenses} sub={`${pctText(cmp.pct)} vs ${cmp.partial ? 'same point last period' : 'last period'}`} /></Card>
        <Card><Stat label="Same period last year" cents={yoy.previous} sub={yoy.pct === null ? undefined : `${pctText(yoy.pct)} year over year`} /></Card>
        <Card><Stat label="Avg per day" cents={s.averageDailySpend} /></Card>
      </Grid>
      <Card>
        <SectionHeader title="By category" action="Transactions" onAction={() => router.push({ pathname: '/(tabs)/transactions', params: { member: id, start: period.range.start, end: period.range.end } })} />
        {cats.length ? <Donut slices={cats.map((c, i) => ({ label: c.label, value: c.amount, color: ledger.category(c.key)?.color ?? t.chart[i % t.chart.length]!, onPress: () => router.push({ pathname: '/(tabs)/transactions', params: { member: id, category: c.key, start: period.range.start, end: period.range.end } }) }))} centerLabel={monthKey(today) === monthKey(period.range.start) ? 'This month' : 'Period'} centerValue={formatMoney(s.expenses, { compact: true })} /> : <Text muted>No spending in this period.</Text>}
      </Card>
      <Card>
        <SectionHeader title="Largest" />
        {s.largest.length ? s.largest.slice(0, 6).map((x) => <TxnRow key={x.id} txn={x} ledger={ledger} />) : <Text muted>Nothing yet.</Text>}
      </Card>
      {canEditMember ? (
        <Row wrap gap={space.sm}>
          <Button kind="secondary" title="Edit member" onPress={() => { setName(m.displayName); setRole(m.role === 'admin' ? 'admin' : 'adult'); setEdit(true); }} />
          <Button kind="danger" title={m.role === 'dependent' ? 'Remove profile' : 'Remove from household'} onPress={async () => {
            if (!(await confirm(`Remove ${m.displayName}?`, m.role === 'dependent' ? 'Past spending stays but is no longer linked to this profile.' : 'They lose access immediately. Their private data in this household is deleted.', 'Remove', true))) return;
            try {
              await remove.mutateAsync(m.id);
              router.back();
            } catch (e) {
              notify('Couldn’t remove', errorText(e));
            }
          }} />
        </Row>
      ) : null}
      {ledger.snap.me.role === 'owner' && m.role !== 'owner' && m.role !== 'dependent' && m.userId ? (
        <Button kind="secondary" icon="key-outline" title={`Make ${m.displayName} the owner`} loading={transfer.isPending} onPress={async () => {
          if (await confirm('Transfer ownership?', `${m.displayName} becomes the owner and you become an admin.`, 'Transfer')) transfer.mutateAsync(m.id).catch((e) => notify('Couldn’t transfer', errorText(e)));
        }} />
      ) : null}
      <Sheet visible={edit} onClose={() => setEdit(false)} title="Edit member">
        <Field label="Display name" value={name} onChangeText={setName} />
        {m.role !== 'dependent' ? <Segmented options={[{ value: 'adult', label: 'Adult' }, { value: 'admin', label: 'Admin' }]} value={role} onChange={setRole} /> : null}
        <Button title="Save" kind="accent" loading={update.isPending} onPress={async () => {
          if (!name.trim()) return notify('Name required');
          try {
            await update.mutateAsync({ name: name.trim(), role: m.role === 'dependent' ? undefined : role });
            setEdit(false);
          } catch (e) {
            notify('Couldn’t save', errorText(e));
          }
        }} />
      </Sheet>
    </Screen>
  );
}

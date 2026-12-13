import { addMonths, dayOfWeek, daysInMonth, formatMonthLabel, monthKey, startOfMonth, toISODate } from '@familyledger/core';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useLedger } from '@/data/selectors';
import type { BillRow } from '@/data/types';
import { errorText, notify } from '@/lib/confirm';
import { useLedgerMutation } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { radius } from '@/theme/tokens';
import { Badge, Button, Card, EmptyState, ErrorState, IconButton, LoadingState, Money, Row, Screen, SectionHeader, Text } from '@/ui/primitives';

const STATUS: Record<BillRow['status'], { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral'; icon: 'checkmark-circle' | 'time-outline' | 'alert-circle' | 'close-circle-outline' }> = {
  paid: { label: 'Paid', tone: 'success', icon: 'checkmark-circle' },
  upcoming: { label: 'Upcoming', tone: 'neutral', icon: 'time-outline' },
  missed: { label: 'Not seen yet', tone: 'danger', icon: 'alert-circle' },
  canceled: { label: 'Skipped', tone: 'neutral', icon: 'close-circle-outline' },
};

/** Bill calendar. Scheduled bills are reminders only — they are never counted as transactions. */
export default function Bills() {
  const router = useRouter();
  const t = useTheme();
  const { ledger, isLoading, error, refetch, isRefetching } = useLedger();
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const setStatus = useLedgerMutation((repo, a: { id: string; status: BillRow['status'] }) => repo.setBillStatus(a.id, a.status));
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const { today, bills } = ledger.snap;
  const first = addMonths(startOfMonth(today), offset);
  const key = monthKey(first);
  const y = Number(first.slice(0, 4));
  const m = Number(first.slice(5, 7));
  const len = daysInMonth(y, m);
  const lead = dayOfWeek(first); // 0 = Sunday
  const monthBills = bills.filter((b) => monthKey(b.dueDate) === key).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const byDay = new Map<string, BillRow[]>();
  for (const b of monthBills) byDay.set(b.dueDate, [...(byDay.get(b.dueDate) ?? []), b]);
  const list = selected ? monthBills.filter((b) => b.dueDate === selected) : monthBills;
  const due = monthBills.filter((b) => b.status === 'upcoming' && b.dueDate >= today).reduce((a, b) => a + b.amountDue, 0);
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: len }, (_, i) => toISODate(y, m, i + 1))];
  while (cells.length % 7) cells.push(null);

  return (
    <Screen edges={[]} refreshing={isRefetching} onRefresh={refetch}>
      <Stack.Screen options={{ title: 'Bill calendar' }} />
      <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <IconButton icon="chevron-back" label="Previous month" onPress={() => { setOffset(offset - 1); setSelected(null); }} />
        <Text variant="heading">{formatMonthLabel(key)}</Text>
        <IconButton icon="chevron-forward" label="Next month" onPress={() => { setOffset(offset + 1); setSelected(null); }} />
      </Row>
      <Card style={{ gap: 4 }}>
        <Row gap={0}>
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <Text key={i} variant="caption" faint style={{ flex: 1, textAlign: 'center' }}>{d}</Text>)}
        </Row>
        {Array.from({ length: cells.length / 7 }, (_, w) => (
          <Row key={w} gap={0}>
            {cells.slice(w * 7, w * 7 + 7).map((d, i) => {
              const items = d ? byDay.get(d) ?? [] : [];
              const isToday = d === today;
              const sel = !!d && d === selected;
              return (
                <Pressable
                  key={i}
                  disabled={!d}
                  onPress={() => setSelected(sel ? null : d)}
                  accessibilityRole="button"
                  accessibilityLabel={d ? `${d}${items.length ? `, ${items.length} bill${items.length > 1 ? 's' : ''}: ${items.map((b) => b.payee).join(', ')}` : ''}` : undefined}
                  style={{ flex: 1, aspectRatio: 1, margin: 1, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: sel ? t.accentSoft : 'transparent', borderWidth: isToday ? 1.5 : 0, borderColor: t.accent }}
                >
                  {d ? <Text variant="caption" color={items.length ? t.text : t.textMuted}>{Number(d.slice(8))}</Text> : null}
                  {items.length ? (
                    <Row gap={2}>
                      {items.slice(0, 3).map((b) => <View key={b.id} style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: b.status === 'paid' ? t.success : b.status === 'missed' ? t.danger : t.warning }} />)}
                    </Row>
                  ) : null}
                </Pressable>
              );
            })}
          </Row>
        ))}
        <Text variant="caption" faint>● green paid · amber upcoming · red not seen yet</Text>
      </Card>
      <Card>
        <SectionHeader title={selected ? `Due ${selected}` : `${monthBills.length} bills this month`} action={selected ? 'Show all' : undefined} onAction={() => setSelected(null)} />
        {due ? <Text variant="caption" muted>Still to pay this month: ≈ <Text variant="caption">{(due / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}</Text> (estimate, not yet spent)</Text> : null}
        {list.length === 0 ? <EmptyState icon="calendar-clear-outline" title="No bills" message="Bills appear once a recurring payment is detected or confirmed." action="Recurring payments" onAction={() => router.push('/recurring')} /> : null}
        {list.map((b) => {
          const st = STATUS[b.status];
          return (
            <View key={b.id} style={{ gap: 6, paddingVertical: 6, borderBottomWidth: 1, borderColor: t.border }}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Text variant="label">{b.payee}</Text>
                  <Text variant="caption" muted>Due {b.dueDate}</Text>
                </View>
                <Money cents={b.amountDue} estimate={b.status !== 'paid'} />
              </Row>
              <Row wrap gap={6} style={{ alignItems: 'center' }}>
                <Badge label={st.label} tone={st.tone} icon={st.icon} />
                {b.paidTransactionId ? <Button small kind="ghost" title="View payment" onPress={() => router.push({ pathname: '/transaction/[id]', params: { id: b.paidTransactionId! } })} /> : null}
                {ledger.canWrite && b.status !== 'paid' && !b.paidTransactionId ? <Button small kind="ghost" title="Skip this one" onPress={() => setStatus.mutateAsync({ id: b.id, status: 'canceled' }).catch((e) => notify('Couldn’t update', errorText(e)))} /> : null}
                {ledger.canWrite && b.status === 'canceled' ? <Button small kind="ghost" title="Undo skip" onPress={() => setStatus.mutateAsync({ id: b.id, status: 'upcoming' }).catch((e) => notify('Couldn’t update', errorText(e)))} /> : null}
              </Row>
            </View>
          );
        })}
      </Card>
    </Screen>
  );
}

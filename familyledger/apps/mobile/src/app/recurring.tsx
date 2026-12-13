import { formatMoney } from '@familyledger/core';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useLedger } from '@/data/selectors';
import type { RecurringRow } from '@/data/types';
import { errorText, notify } from '@/lib/confirm';
import { FREQ_LABEL } from '@/lib/labels';
import { useLedgerMutation } from '@/state/app';
import { Badge, Button, Card, Chip, EmptyState, ErrorState, LoadingState, Money, Row, Screen, Text } from '@/ui/primitives';


export default function Recurring() {
  const router = useRouter();
  const { ledger, isLoading, error, refetch, isRefetching } = useLedger();
  const [show, setShow] = useState<'active' | 'dismissed'>('active');
  const set = useLedgerMutation((repo, a: { id: string; status: RecurringRow['status']; sub?: boolean }) => repo.setRecurringStatus(a.id, a.status, a.sub));
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const rows = ledger.snap.recurring.filter((r) => (show === 'active' ? r.status === 'predicted' || r.status === 'confirmed' : r.status === 'dismissed' || r.status === 'ended')).sort((a, b) => b.annualizedCost - a.annualizedCost);
  const annual = ledger.snap.recurring.filter((r) => r.status === 'confirmed' || r.status === 'predicted').reduce((a, r) => a + r.annualizedCost, 0);
  const act = (p: Promise<unknown>) => p.catch((e) => notify('Couldn’t update', errorText(e)));
  return (
    <Screen edges={[]} refreshing={isRefetching} onRefresh={refetch}>
      <Stack.Screen options={{ title: 'Recurring payments' }} />
      <Card>
        <Text variant="caption" muted>Estimated yearly cost of active recurring payments</Text>
        <Money cents={annual} variant="title" estimate />
        <Text variant="caption" faint>Detected from repeated charges. Predictions are estimates and are never counted as spending until they’re actually charged.</Text>
      </Card>
      <Row>
        <Chip label="Active" selected={show === 'active'} onPress={() => setShow('active')} />
        <Chip label="Dismissed & ended" selected={show === 'dismissed'} onPress={() => setShow('dismissed')} />
      </Row>
      {rows.length === 0 ? <EmptyState icon="repeat-outline" title="Nothing here" message="We need at least three similar charges to detect a recurring payment." /> : null}
      {rows.map((r) => (
        <Card key={r.id} onPress={() => router.push({ pathname: '/(tabs)/transactions', params: { merchant: r.merchantName, start: `${Number(ledger.snap.today.slice(0, 4)) - 1}${ledger.snap.today.slice(4)}`, end: ledger.snap.today } })} accessibilityLabel={`${r.merchantName}, ${FREQ_LABEL[r.frequency]}, about ${formatMoney(r.expectedAmount)}`}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="label">{r.merchantName}</Text>
              <Text variant="caption" muted>{FREQ_LABEL[r.frequency]} · last {r.lastDate} · next ≈ {r.nextExpectedDate}</Text>
            </View>
            <Money cents={r.expectedAmount} estimate />
          </Row>
          <Row wrap gap={6}>
            <Badge label={r.status === 'confirmed' ? 'Confirmed' : r.status === 'predicted' ? 'Detected' : r.status === 'ended' ? 'Ended' : 'Dismissed'} tone={r.status === 'confirmed' ? 'success' : 'neutral'} icon={r.status === 'confirmed' ? 'checkmark-circle' : 'help-circle-outline'} />
            {r.isSubscription ? <Badge label="Subscription" tone="accent" icon="play-circle-outline" /> : null}
            {r.priceIncreasePct && r.priceIncreasePct > 0 ? <Badge label={`Price up ${Math.round(r.priceIncreasePct * 100)}% (was ${formatMoney(r.previousAmount ?? 0)})`} tone="warning" icon="trending-up" /> : null}
            <Badge label={`≈ ${formatMoney(r.annualizedCost)}/yr`} />
          </Row>
          {ledger.canWrite ? (
            <Row wrap>
              {r.status !== 'confirmed' ? <Button small kind="secondary" icon="checkmark" title="Confirm" onPress={() => act(set.mutateAsync({ id: r.id, status: 'confirmed' }))} /> : null}
              <Button small kind="ghost" title={r.isSubscription ? 'Not a subscription' : 'Mark as subscription'} onPress={() => act(set.mutateAsync({ id: r.id, status: r.status, sub: !r.isSubscription }))} />
              {show === 'active' ? (
                <>
                  <Button small kind="ghost" title="Ended" onPress={() => act(set.mutateAsync({ id: r.id, status: 'ended' }))} />
                  <Button small kind="ghost" title="Not recurring" onPress={() => act(set.mutateAsync({ id: r.id, status: 'dismissed' }))} />
                </>
              ) : (
                <Button small kind="ghost" title="Restore" onPress={() => act(set.mutateAsync({ id: r.id, status: 'predicted' }))} />
              )}
            </Row>
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}

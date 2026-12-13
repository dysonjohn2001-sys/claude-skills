import { formatMoney } from '@familyledger/core';
import { Stack, useRouter } from 'expo-router';
import { View } from 'react-native';
import { useLedger } from '@/data/selectors';
import { Badge, Banner, Card, EmptyState, ErrorState, HeroCard, ListRow, LoadingState, Money, Row, Screen, Text } from '@/ui/primitives';
import { FREQ_LABEL } from '@/lib/labels';

export default function Subscriptions() {
  const router = useRouter();
  const { ledger, isLoading, error, refetch, isRefetching } = useLedger();
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const subs = ledger.snap.recurring.filter((r) => r.isSubscription && (r.status === 'confirmed' || r.status === 'predicted')).sort((a, b) => b.annualizedCost - a.annualizedCost);
  const yearly = subs.reduce((a, s) => a + s.annualizedCost, 0);
  const increases = subs.filter((s) => (s.priceIncreasePct ?? 0) > 0);
  // Same-category streaming/music overlap is a common source of waste.
  const byCategory = new Map<string, string[]>();
  for (const s of subs) {
    const t = ledger.snap.transactions.find((x) => x.merchantName === s.merchantName);
    const root = ledger.rootOf(t?.allocations[0]?.categoryId)?.name ?? 'Other';
    byCategory.set(root, [...(byCategory.get(root) ?? []), s.merchantName]);
  }
  const overlaps = [...byCategory.entries()].filter(([k, v]) => v.length >= 3 && k !== 'Other');
  return (
    <Screen edges={[]} refreshing={isRefetching} onRefresh={refetch}>
      <Stack.Screen options={{ title: 'Subscriptions' }} />
      <HeroCard>
        <Text variant="caption" color="#C7D2FE">{subs.length} subscriptions · estimated</Text>
        <Money cents={yearly} variant="display" color="#fff" estimate />
        <Text variant="caption" color="#C7D2FE">per year · ≈ {formatMoney(Math.round(yearly / 12))} a month</Text>
      </HeroCard>
      {increases.length ? <Banner tone="warning" icon="trending-up" title={`${increases.length} price increase${increases.length > 1 ? 's' : ''}`} message={increases.map((s) => `${s.merchantName}: ${formatMoney(s.previousAmount ?? 0)} → ${formatMoney(s.lastAmount)}`).join('\n')} /> : null}
      {overlaps.map(([k, v]) => <Banner key={k} tone="info" icon="layers-outline" title={`${v.length} ${k} subscriptions`} message={`${v.join(', ')}. Worth checking whether you use them all.`} />)}
      {subs.length === 0 ? <EmptyState icon="play-circle-outline" title="No subscriptions found" message="Mark recurring payments as subscriptions from the Recurring screen." action="Open recurring" onAction={() => router.push('/recurring')} /> : null}
      <Card style={{ gap: 0 }}>
        {subs.map((s) => (
          <ListRow key={s.id} title={s.merchantName} subtitle={`${FREQ_LABEL[s.frequency]} · next ≈ ${s.nextExpectedDate}`} right={<View style={{ alignItems: 'flex-end' }}><Money cents={s.expectedAmount} estimate /><Text variant="caption" faint>{formatMoney(s.annualizedCost)}/yr</Text></View>} onPress={() => router.push('/recurring')} />
        ))}
      </Card>
      <Row><Badge label="Estimates based on your recent charges" icon="information-circle-outline" /></Row>
    </Screen>
  );
}

import { formatMoney } from '@familyledger/core';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { Image, View } from 'react-native';
import { useLedger } from '@/data/selectors';
import type { ReceiptRow } from '@/data/types';
import { useTheme } from '@/theme/ThemeContext';
import { radius } from '@/theme/tokens';
import { Badge, Button, Card, Chip, EmptyState, ErrorState, Field, Ionicons, LoadingState, Row, Screen, Text } from '@/ui/primitives';

const STATUS: Record<ReceiptRow['status'], { label: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }> = {
  uploaded: { label: 'Uploaded', tone: 'neutral' },
  processing: { label: 'Reading…', tone: 'info' },
  needs_review: { label: 'Needs review', tone: 'warning' },
  confirmed: { label: 'Saved', tone: 'success' },
  failed: { label: 'Couldn’t read', tone: 'danger' },
};

export default function ReceiptLibrary() {
  const router = useRouter();
  const t = useTheme();
  const { ledger, isLoading, error, refetch, isRefetching } = useLedger();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'review'>('all');
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const rows = ledger.snap.receipts
    .filter((r) => filter === 'all' || r.status === 'needs_review' || r.status === 'failed')
    .filter((r) => !q || (r.merchantName ?? '').toLowerCase().includes(q.toLowerCase()) || (r.total !== null && (r.total / 100).toFixed(2).includes(q)));
  return (
    <Screen edges={[]} refreshing={isRefetching} onRefresh={refetch}>
      <Stack.Screen options={{ title: 'Receipt library' }} />
      <Field label="Search" value={q} onChangeText={setQ} placeholder="Store or amount" autoCapitalize="none" />
      <Row>
        <Chip label="All" selected={filter === 'all'} onPress={() => setFilter('all')} />
        <Chip label="To review" selected={filter === 'review'} onPress={() => setFilter('review')} />
      </Row>
      {rows.length === 0 ? <EmptyState icon="receipt-outline" title="No receipts" message="Scanned receipts are kept here, privately, so you can find them for returns and warranties." action="Scan a receipt" onAction={() => router.push('/(tabs)/scan')} /> : null}
      {rows.map((r) => {
        const st = STATUS[r.status];
        return (
          <Card key={r.id} onPress={() => (r.transactionId ? router.push({ pathname: '/transaction/[id]', params: { id: r.transactionId } }) : router.push({ pathname: '/receipts/review', params: { id: r.id } }))} accessibilityLabel={`${r.merchantName ?? 'Receipt'}, ${r.total !== null ? formatMoney(r.total) : 'no total'}, ${st.label}`} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <View style={{ width: 48, height: 60, borderRadius: radius.sm, backgroundColor: t.surfaceAlt, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
              {r.thumbnailUri ? <Image source={{ uri: r.thumbnailUri }} style={{ width: '100%', height: '100%' }} accessibilityIgnoresInvertColors /> : <Ionicons name="receipt-outline" size={22} color={t.textMuted} />}
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Text variant="label">{r.merchantName ?? 'Unknown store'}</Text>
              <Text variant="caption" muted>{r.purchaseDate ?? new Date(r.createdAt).toLocaleDateString()}</Text>
              <Badge label={st.label} tone={st.tone} />
            </View>
            <Text variant="label">{r.total !== null ? formatMoney(r.total) : '—'}</Text>
          </Card>
        );
      })}
      <Button kind="secondary" icon="camera-outline" title="Scan another" onPress={() => router.push('/(tabs)/scan')} />
    </Screen>
  );
}

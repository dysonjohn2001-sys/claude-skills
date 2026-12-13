import { formatMoney, type Transaction } from '@familyledger/core';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLedger } from '@/data/selectors';
import { usePeriod } from '@/state/period';
import { useTheme } from '@/theme/ThemeContext';
import { space } from '@/theme/tokens';
import { CategoryPicker, PeriodBar, TxnRow } from '@/ui/finance';
import { Button, Chip, EmptyState, ErrorState, Field, IconButton, LoadingState, Row, Text, useLayout } from '@/ui/primitives';

type KindFilter = 'all' | 'spending' | 'income' | 'transfers' | 'pending' | 'review' | 'private';

const KIND_FILTERS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'spending', label: 'Spending' },
  { value: 'income', label: 'Income' },
  { value: 'transfers', label: 'Transfers & savings' },
  { value: 'pending', label: 'Pending' },
  { value: 'review', label: 'Needs review' },
  { value: 'private', label: 'My private' },
];

function matchesKind(t: Transaction, k: KindFilter): boolean {
  switch (k) {
    case 'spending':
      return t.kind === 'purchase' || t.kind === 'refund';
    case 'income':
      return t.kind === 'income' || t.kind === 'reimbursement' || t.kind === 'interest';
    case 'transfers':
      return ['transfer', 'credit_card_payment', 'savings_contribution', 'investment_contribution', 'loan_principal'].includes(t.kind);
    case 'pending':
      return t.status === 'pending';
    case 'review':
      return !!t.needsReview;
    case 'private':
      return t.visibility === 'private';
    default:
      return true;
  }
}

export default function Transactions() {
  const params = useLocalSearchParams<{ category?: string; member?: string; merchant?: string; project?: string; start?: string; end?: string; kind?: string }>();
  const router = useRouter();
  const t = useTheme();
  const { contentWidth } = useLayout();
  const { ledger, isLoading, error, refetch, isRefetching } = useLedger();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<KindFilter>(params.kind === 'income' ? 'income' : 'all');
  const [category, setCategory] = useState<string | undefined>(params.category);
  const [pickCat, setPickCat] = useState(false);
  const today = ledger?.snap.today ?? '2000-01-01';
  const period = usePeriod(today);
  // A drill-down's explicit range wins over the global period until cleared.
  const [override, setOverride] = useState(params.start && params.end ? { start: params.start, end: params.end } : null);
  const range = override ?? period.range;
  const member = params.member;
  const project = params.project;
  const merchant = params.merchant;

  const rows = useMemo(() => {
    if (!ledger) return [];
    const cat = (id: string | null) => !category || id === category || ledger.category(id)?.parentId === category;
    const source = ledger.snap.transactions.filter(
      (x) =>
        x.date >= range.start &&
        x.date <= range.end &&
        (!category || x.allocations.some((a) => cat(a.categoryId))) &&
        (!member || x.paidByMemberId === member || x.allocations.some((a) => a.forMemberId === member)) &&
        (!project || x.allocations.some((a) => a.projectId === project)) &&
        (!merchant || (x.merchantName ?? '').toLowerCase() === merchant.toLowerCase()),
    );
    const needle = q.trim().toLowerCase();
    return source
      .filter((x) => matchesKind(x, kind))
      .filter((x) => !needle || [x.merchantName, x.description, ...(x.tags ?? []), (x.amount / 100).toFixed(2)].some((f) => f?.toLowerCase().includes(needle)))
      .sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount);
  }, [ledger, range, category, member, project, merchant, kind, q]);

  if (error) return <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}><ErrorState error={error} onRetry={refetch} /></SafeAreaView>;
  if (isLoading || !ledger) return <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}><LoadingState /></SafeAreaView>;

  const total = rows.reduce((a, x) => a + (x.kind === 'purchase' && x.status === 'posted' ? x.amount : x.kind === 'refund' && x.status === 'posted' ? -x.amount : 0), 0);
  const active = [
    category && { label: ledger.categoryName(category), clear: () => setCategory(undefined) },
    member && { label: `Member: ${ledger.member(member)?.displayName ?? member}`, clear: () => router.setParams({ member: undefined }) },
    project && { label: `Project: ${ledger.snap.projects.find((p) => p.id === project)?.name ?? project}`, clear: () => router.setParams({ project: undefined }) },
    merchant && { label: `Merchant: ${merchant}`, clear: () => router.setParams({ merchant: undefined }) },
    override && { label: `${override.start} – ${override.end}`, clear: () => setOverride(null) },
  ].filter(Boolean) as { label: string; clear: () => void }[];

  // Day headers.
  const items: ({ type: 'h'; date: string; key: string } | { type: 't'; txn: Transaction; key: string })[] = [];
  let last = '';
  for (const x of rows) {
    if (x.date !== last) items.push({ type: 'h', date: x.date, key: `h${x.date}` });
    items.push({ type: 't', txn: x, key: x.id });
    last = x.date;
  }

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.bg }}>
      <FlatList
        data={items}
        keyExtractor={(i) => i.key}
        refreshing={isRefetching}
        onRefresh={refetch}
        contentContainerStyle={{ width: '100%', maxWidth: contentWidth, alignSelf: 'center', paddingHorizontal: space.lg, paddingBottom: 140 }}
        initialNumToRender={30}
        ListHeaderComponent={
          <View style={{ gap: space.md, paddingTop: space.lg, paddingBottom: space.sm }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Text variant="title">Transactions</Text>
              {ledger.canWrite ? <Button small title="Add" icon="add" onPress={() => router.push('/transaction/new')} /> : null}
            </Row>
            {override ? null : <PeriodBar today={today} />}
            <Field label="Search" value={q} onChangeText={setQ} placeholder="Merchant, note, tag or amount" autoCapitalize="none" returnKeyType="search" />
            <FlatList horizontal data={KIND_FILTERS} keyExtractor={(k) => k.value} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }} renderItem={({ item }) => <Chip label={item.label} selected={kind === item.value} onPress={() => setKind(item.value)} />} />
            <Row wrap gap={space.sm}>
              <Chip label={category ? 'Change category' : 'Filter by category'} icon="pricetags-outline" onPress={() => setPickCat(true)} />
              {active.map((a) => <Chip key={a.label} label={`${a.label}  ✕`} selected onPress={a.clear} />)}
            </Row>
            <Text variant="caption" muted>
              {rows.length} transaction{rows.length === 1 ? '' : 's'} · net spending {formatMoney(total)}
            </Text>
          </View>
        }
        renderItem={({ item }) =>
          item.type === 'h' ? (
            <Text variant="caption" faint style={{ marginTop: space.md }}>{new Date(`${item.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })}</Text>
          ) : (
            <TxnRow txn={item.txn} ledger={ledger} />
          )
        }
        ListEmptyComponent={
          <EmptyState icon="receipt-outline" title="No transactions match" message="Try another period or clear a filter. Scan a receipt or connect email to import automatically." action={ledger.canWrite ? 'Add expense' : undefined} onAction={() => router.push('/transaction/new')} />
        }
      />
      <View style={{ position: 'absolute', right: space.lg, bottom: 110 }}>
        <IconButton icon="sparkles" label="Ask Ledger AI about these transactions" onPress={() => router.push('/assistant')} color={t.accent} size={26} />
      </View>
      <CategoryPicker visible={pickCat} onClose={() => setPickCat(false)} categories={ledger.snap.categories} classification="any" selected={category} onPick={setCategory} />
    </SafeAreaView>
  );
}

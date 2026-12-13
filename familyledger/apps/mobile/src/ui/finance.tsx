import { formatMoney, PERIOD_LABELS, type PeriodPreset, type Transaction } from '@familyledger/core';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import type { Ledger } from '@/data/selectors';
import { KIND_LABEL } from '@/data/selectors';
import type { CategoryRow } from '@/data/types';
import { usePeriod } from '@/state/period';
import { useTheme } from '@/theme/ThemeContext';
import { radius, space } from '@/theme/tokens';
import { Badge, Button, Chip, Field, IconButton, Ionicons, Row, Text, type IconName } from './primitives';

const PRESETS: PeriodPreset[] = ['this_month', 'last_month', 'last_3_months', 'last_6_months', 'year_to_date', 'last_12_months', 'previous_year', 'this_week', 'today'];

/** Shared period control: arrows swipe months, the label opens the preset picker. */
export function PeriodBar({ today }: { today: string }) {
  const p = usePeriod(today);
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState(p.range.start);
  const [end, setEnd] = useState(p.range.end);
  const monthly = p.preset === 'this_month';
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && start <= end;
  return (
    <>
      <Row style={{ alignItems: 'center', justifyContent: 'space-between' }}>
        {monthly ? <IconButton icon="chevron-back" label="Previous month" onPress={() => p.shiftMonth(-1)} /> : <View style={{ width: 40 }} />}
        <Pressable accessibilityRole="button" accessibilityLabel={`Reporting period ${p.label}. Change period`} onPress={() => setOpen(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: t.surfaceAlt }}>
          <Ionicons name="calendar-outline" size={16} color={t.textMuted} />
          <Text variant="label">{p.label}</Text>
          {p.partial ? <Text variant="caption" muted>· to date</Text> : null}
          <Ionicons name="chevron-down" size={14} color={t.textMuted} />
        </Pressable>
        {monthly ? <IconButton icon="chevron-forward" label="Next month" onPress={() => p.shiftMonth(1)} color={p.monthOffset === 0 ? t.textFaint : undefined} /> : <View style={{ width: 40 }} />}
      </Row>
      <Sheet visible={open} onClose={() => setOpen(false)} title="Reporting period">
        <Row wrap gap={space.sm}>
          {PRESETS.map((k) => (
            <Chip key={k} label={PERIOD_LABELS[k]} selected={p.preset === k && p.monthOffset === 0} onPress={() => { p.setPreset(k); setOpen(false); }} />
          ))}
        </Row>
        <Text variant="label" style={{ marginTop: space.md }}>Custom range</Text>
        <Row>
          <View style={{ flex: 1 }}><Field label="Start (YYYY-MM-DD)" value={start} onChangeText={setStart} autoCapitalize="none" /></View>
          <View style={{ flex: 1 }}><Field label="End" value={end} onChangeText={setEnd} autoCapitalize="none" /></View>
        </Row>
        <Button title="Apply custom range" kind="secondary" disabled={!valid} onPress={() => { p.setPreset('custom', { start, end }); setOpen(false); }} />
      </Sheet>
    </>
  );
}

export function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' }} onPress={onClose} accessibilityLabel="Close" />
      <View style={{ backgroundColor: t.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, maxHeight: '85%', width: '100%', maxWidth: 720, alignSelf: 'center' }}>
        <Row style={{ alignItems: 'center', justifyContent: 'space-between', padding: space.lg, paddingBottom: space.sm }}>
          <Text variant="heading">{title}</Text>
          <IconButton icon="close" label="Close" onPress={onClose} />
        </Row>
        <ScrollView contentContainerStyle={{ padding: space.lg, paddingTop: 0, gap: space.md, paddingBottom: space.xl * 2 }} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </View>
    </Modal>
  );
}

const KIND_ICON: Partial<Record<Transaction['kind'], IconName>> = {
  income: 'arrow-down-circle',
  refund: 'return-down-back',
  transfer: 'swap-horizontal',
  credit_card_payment: 'card',
  savings_contribution: 'trending-up',
  investment_contribution: 'stats-chart',
  reimbursement: 'cash',
};

/** Signed display amount: inflows positive, spending negative, neutral movements unsigned. */
export function displayAmount(t: Transaction): { cents: number; tone: 'in' | 'out' | 'neutral' } {
  if (t.kind === 'income' || t.kind === 'refund' || t.kind === 'reimbursement') return { cents: t.amount, tone: 'in' };
  if (t.kind === 'purchase' || t.kind === 'interest') return { cents: -t.amount, tone: 'out' };
  return { cents: t.amount, tone: 'neutral' };
}

/** Category icons are stored with Feather-style names (shared with the server seed); map them to Ionicons. */
const CATEGORY_ICON: Record<string, IconName> = {
  award: 'trophy-outline', 'book-open': 'book-outline', briefcase: 'briefcase-outline', coffee: 'cafe-outline', 'credit-card': 'card-outline',
  film: 'film-outline', gift: 'gift-outline', heart: 'heart-outline', 'help-circle': 'help-circle-outline', home: 'home-outline', map: 'map-outline',
  'more-horizontal': 'ellipsis-horizontal', package: 'cube-outline', percent: 'pricetag-outline', repeat: 'repeat-outline', 'rotate-ccw': 'arrow-undo-outline',
  scissors: 'cut-outline', shield: 'shield-checkmark-outline', 'shopping-bag': 'bag-handle-outline', 'shopping-cart': 'cart-outline', shuffle: 'shuffle-outline',
  smile: 'happy-outline', tag: 'pricetag-outline', 'trending-up': 'trending-up-outline', truck: 'car-outline', zap: 'flash-outline',
};
export function categoryIcon(name?: string | null): IconName {
  if (!name) return 'pricetag-outline';
  return CATEGORY_ICON[name] ?? (name in Ionicons.glyphMap ? (name as IconName) : 'pricetag-outline');
}

export function TxnRow({ txn, ledger }: { txn: Transaction; ledger: Ledger }) {
  const router = useRouter();
  const t = useTheme();
  const first = txn.allocations[0];
  const root = ledger.rootOf(first?.categoryId);
  const amt = displayAmount(txn);
  const split = txn.allocations.length > 1;
  const payer = ledger.member(txn.paidByMemberId)?.displayName;
  const icon: IconName = KIND_ICON[txn.kind] ?? categoryIcon(root?.icon);
  const color = root?.color ?? t.accent;
  const sub = [txn.kind === 'purchase' ? (split ? `Split · ${txn.allocations.length} categories` : ledger.categoryName(first?.categoryId)) : KIND_LABEL[txn.kind], payer, txn.date.slice(5).replace('-', '/')].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${txn.merchantName ?? txn.description ?? 'Transaction'}, ${formatMoney(Math.abs(amt.cents))} ${amt.tone === 'in' ? 'received' : amt.tone === 'out' ? 'spent' : ''}, ${sub}${txn.status === 'pending' ? ', pending' : ''}${txn.needsReview ? ', needs review' : ''}`}
      onPress={() => router.push({ pathname: '/transaction/[id]', params: { id: txn.id } })}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm + 2, opacity: pressed ? 0.6 : 1 })}
    >
      <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: color + '22', alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={18} color={color} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Row gap={6} style={{ alignItems: 'center' }}>
          <Text variant="label" numberOfLines={1} style={{ flexShrink: 1 }}>{txn.merchantName ?? txn.description ?? KIND_LABEL[txn.kind]}</Text>
          {txn.visibility === 'private' ? <Ionicons name="lock-closed" size={12} color={t.textFaint} accessibilityLabel="Private" /> : null}
          {txn.status === 'pending' ? <Badge label="Pending" tone="warning" /> : null}
          {txn.needsReview ? <Badge label="Review" tone="info" icon="alert-circle" /> : null}
        </Row>
        <Text variant="caption" muted numberOfLines={1}>{sub}</Text>
      </View>
      <Text variant="label" color={amt.tone === 'in' ? t.success : amt.tone === 'neutral' ? t.textMuted : t.text} style={{ fontVariant: ['tabular-nums'], textDecorationLine: txn.status === 'canceled' ? 'line-through' : 'none' }}>
        {formatMoney(amt.cents, { signed: amt.tone === 'in' })}
      </Text>
    </Pressable>
  );
}

/** Two-level category picker (parent → child). */
export function CategoryPicker({ visible, onClose, onPick, categories, classification = 'expense', selected }: { visible: boolean; onClose: () => void; onPick: (id: string) => void; categories: CategoryRow[]; classification?: CategoryRow['classification'] | 'any'; selected?: string | null }) {
  const t = useTheme();
  const [q, setQ] = useState('');
  const active = categories.filter((c) => !c.archived && (classification === 'any' || c.classification === classification));
  const parents = active.filter((c) => !c.parentId);
  const match = (c: CategoryRow) => !q || c.name.toLowerCase().includes(q.toLowerCase());
  return (
    <Sheet visible={visible} onClose={onClose} title="Choose category">
      <Field label="Search" value={q} onChangeText={setQ} placeholder="e.g. groceries, baseball" autoCapitalize="none" />
      {parents.map((p) => {
        const kids = active.filter((c) => c.parentId === p.id);
        if (!match(p) && !kids.some(match)) return null;
        return (
          <View key={p.id} style={{ gap: 6 }}>
            <Pressable accessibilityRole="button" accessibilityState={{ selected: selected === p.id }} onPress={() => { onPick(p.id); onClose(); }} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 6 }}>
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: p.color ?? t.accent }} />
              <Text variant="label">{p.name}</Text>
              {selected === p.id ? <Ionicons name="checkmark" size={16} color={t.accent} /> : null}
            </Pressable>
            {kids.length ? (
              <Row wrap gap={6} style={{ paddingLeft: space.lg }}>
                {kids.filter((k) => match(k) || match(p)).map((k) => (
                  <Chip key={k.id} label={k.name} selected={selected === k.id} onPress={() => { onPick(k.id); onClose(); }} />
                ))}
              </Row>
            ) : null}
          </View>
        );
      })}
    </Sheet>
  );
}

export function pctText(p: number | null): string {
  if (p === null || !Number.isFinite(p)) return '—';
  return `${p >= 0 ? '+' : ''}${Math.round(p * 100)}%`;
}

import { allocateReceipt, formatMoney, parseMoney } from '@familyledger/core';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useLedger, type Ledger } from '@/data/selectors';
import type { ReceiptDraft, TransactionInput } from '@/data/types';
import { confirm, errorText, notify } from '@/lib/confirm';
import { useLedgerMutation, useRepo } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { space } from '@/theme/tokens';
import { CategoryPicker, Sheet, TxnRow } from '@/ui/finance';
import { Badge, Banner, Button, Card, Chip, ErrorState, Field, IconButton, LoadingState, Row, Screen, SectionHeader, Segmented, Text } from '@/ui/primitives';

type Item = ReceiptDraft['lineItems'][number] & { key: string };
const toText = (c: number | null) => (c === null || c === undefined ? '' : (c / 100).toFixed(2));
const cents = (s: string): number | null => {
  if (!s.trim()) return null;
  try {
    return parseMoney(s);
  } catch {
    return NaN;
  }
};

export default function ReceiptReview() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const repo = useRepo();
  const { ledger, isLoading: ll } = useLedger();
  const q = useQuery({ queryKey: ['draft', repo.mode, id], queryFn: () => repo.getDraft(id), enabled: !!id });
  if (q.error) return <Screen edges={[]}><ErrorState error={q.error} onRetry={q.refetch} /></Screen>;
  if (q.isLoading || ll || !ledger) return <Screen edges={[]}><LoadingState label="Loading receipt…" /></Screen>;
  if (!q.data) {
    const r = ledger.snap.receipts.find((x) => x.id === id);
    return (
      <Screen edges={[]}>
        <ErrorState error={new Error(r?.transactionId ? 'This receipt is already saved.' : r?.status === 'failed' ? 'We couldn’t read this receipt. Try a clearer photo or enter it manually.' : 'Receipt draft not found.')} />
      </Screen>
    );
  }
  return <Review ledger={ledger} draft={q.data} />;
}

function Review({ ledger, draft }: { ledger: Ledger; draft: ReceiptDraft }) {
  const router = useRouter();
  const t = useTheme();
  const { snap } = ledger;
  const [merchant, setMerchant] = useState(draft.merchantName ?? '');
  const [date, setDate] = useState(draft.purchaseDate);
  const [total, setTotal] = useState(toText(draft.total));
  const [tax, setTax] = useState(toText(draft.tax));
  const [discount, setDiscount] = useState(toText(draft.discount));
  const [other, setOther] = useState(toText((draft.shipping ?? 0) + (draft.tip ?? 0) + (draft.fees ?? 0) || null));
  const [items, setItems] = useState<Item[]>(draft.lineItems.map((li, i) => ({ ...li, key: `li${i}` })));
  const [visibility, setVisibility] = useState<'shared' | 'private'>('shared');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  // Acceptance is tied to the exact difference shown, so any edit that changes it un-accepts.
  const [acceptedDiff, setAcceptedDiff] = useState<number | null>(null);
  const autoLink = draft.matches.find((m) => m.decision === 'auto_link');
  const [linkTo, setLinkTo] = useState<string | null>(autoLink?.transactionId ?? null);
  const save = useLedgerMutation((repo, input: TransactionInput) => repo.saveTransaction(input));
  const discard = useLedgerMutation((repo, rid: string) => repo.discardReceipt(rid));

  const nums = { total: cents(total), tax: cents(tax), discount: cents(discount), other: cents(other) };
  const invalid = Object.values(nums).some((v) => Number.isNaN(v));
  const itemsNet = items.reduce((a, li) => a + li.amount - (li.discount ?? 0), 0);
  const computed = itemsNet - (nums.discount ?? 0) + (nums.tax ?? 0) + (nums.other ?? 0);
  const difference = (nums.total ?? 0) - computed;
  const reconciles = !invalid && nums.total !== null && difference === 0;
  const acceptDiff = !invalid && acceptedDiff === difference;
  const setAcceptDiff = (v: boolean) => setAcceptedDiff(v ? difference : null);

  const byCategory = useMemo(() => {
    if (invalid || !nums.total || nums.total <= 0) return [];
    return allocateReceipt('preview', { lineItems: items.map((li) => ({ id: li.key, amount: li.amount, discount: li.discount, categoryId: li.categoryId, forMemberId: li.forMemberId })), total: nums.total });
  }, [items, nums.total, invalid]);

  const updateItem = (key: string, patch: Partial<Item>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const editItem = items.find((x) => x.key === editing);
  const pickItem = items.find((x) => x.key === picking);

  const submit = async () => {
    if (invalid || !nums.total || nums.total <= 0) return notify('Check the total', 'Enter the receipt total.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return notify('Check the date', 'Use YYYY-MM-DD.');
    if (!reconciles && !acceptDiff) return notify('Totals don’t match', 'Fix the items or charges, or tap “Accept difference” to spread it across items.');
    const existing = linkTo ? ledger.txn(linkTo) : undefined;
    if (existing && existing.amount !== nums.total && !(await confirm('Amounts differ', `The linked transaction is ${formatMoney(existing.amount)} but this receipt totals ${formatMoney(nums.total)}. Update the transaction to the receipt total?`, 'Update'))) return;
    const allocations = byCategory.map((a) => ({ amount: a.amount, categoryId: a.categoryId, forMemberId: a.forMemberId, projectId }));
    const input: TransactionInput = {
      id: existing?.id,
      kind: 'purchase',
      status: existing?.status ?? 'posted',
      amount: nums.total,
      date,
      merchantName: merchant.trim() || null,
      description: existing?.description ?? null,
      paidByMemberId: existing?.paidByMemberId ?? snap.me.memberId,
      visibility: existing?.visibility ?? visibility,
      paymentAccountType: existing?.paymentAccountType ?? (draft.cardLast4 ? 'credit_card' : 'unknown'),
      paymentLast4: existing?.paymentLast4 ?? draft.cardLast4,
      source: 'receipt_scan',
      receiptId: draft.receiptId,
      allocations,
      lineItems: items.map(({ key: _k, ...li }) => li),
    };
    try {
      const tid = await save.mutateAsync(input);
      router.replace({ pathname: '/transaction/[id]', params: { id: tid } });
    } catch (e) {
      notify('Couldn’t save', errorText(e));
    }
  };

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: 'Review receipt' }} />
      {draft.simulated ? <Banner tone="warning" icon="flask" title="Simulated extraction" message="This draft is sample data, not read from your image. Add an Anthropic API key on the server to scan real receipts." /> : null}
      {draft.warnings.filter((w) => !draft.simulated || !w.startsWith('Demo')).map((w) => <Banner key={w} tone="warning" icon="warning-outline" title="Check this" message={w} />)}
      {draft.confidence < 0.7 ? <Banner tone="info" icon="eye-outline" title="Low confidence" message="Parts of this receipt were hard to read. Double-check the amounts." /> : null}

      {draft.matches.length ? (
        <Card>
          <SectionHeader title={autoLink ? 'Already recorded' : 'Possible match'} />
          <Text variant="caption" muted>{autoLink ? 'This receipt matches a transaction you already have (same receipt or order number). Saving will itemize it instead of adding a duplicate.' : 'This may be a transaction you already have. Link it to avoid double counting.'}</Text>
          {draft.matches.map((m) => {
            const tx = ledger.txn(m.transactionId);
            if (!tx) return null;
            return (
              <View key={m.transactionId}>
                <TxnRow txn={tx} ledger={ledger} />
                <Text variant="caption" faint>{m.reasons.join(' · ')}</Text>
                <Chip label={linkTo === tx.id ? 'Linked ✓' : 'Link to this'} selected={linkTo === tx.id} onPress={() => setLinkTo(linkTo === tx.id ? null : tx.id)} />
              </View>
            );
          })}
        </Card>
      ) : null}

      <Card>
        <Field label="Merchant" value={merchant} onChangeText={setMerchant} />
        <Row>
          <View style={{ flex: 1 }}><Field label="Date" value={date} onChangeText={setDate} autoCapitalize="none" /></View>
          <View style={{ flex: 1 }}><Field label="Total" value={total} onChangeText={setTotal} keyboardType="decimal-pad" /></View>
        </Row>
        <Row>
          <View style={{ flex: 1 }}><Field label="Tax" value={tax} onChangeText={setTax} keyboardType="decimal-pad" /></View>
          <View style={{ flex: 1 }}><Field label="Order discount" value={discount} onChangeText={setDiscount} keyboardType="decimal-pad" /></View>
          <View style={{ flex: 1 }}><Field label="Ship/tip/fees" value={other} onChangeText={setOther} keyboardType="decimal-pad" /></View>
        </Row>
        {draft.cardLast4 ? <Text variant="caption" muted>Paid with card ending {draft.cardLast4}{draft.receiptNumber ? ` · Receipt #${draft.receiptNumber}` : ''}</Text> : null}
      </Card>

      <Card>
        <SectionHeader title={`Items (${items.length})`} action="Add item" onAction={() => {
          const key = `li${Date.now()}`;
          setItems([...items, { key, description: 'Item', quantity: 1, unitPrice: null, amount: 0, discount: 0, categoryId: null, forMemberId: null }]);
          setEditing(key);
        }} />
        {items.length === 0 ? <Text muted>No items found. The whole receipt will go to one category.</Text> : null}
        {items.map((li) => (
          <View key={li.key} style={{ gap: 6, paddingBottom: space.sm, borderBottomWidth: 1, borderColor: t.border }}>
            <Row style={{ alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Text variant="label">{li.quantity !== 1 ? `${li.quantity} × ` : ''}{li.description}</Text>
                {li.discount ? <Text variant="caption" muted>Discount −{formatMoney(li.discount)}</Text> : null}
              </View>
              <Text variant="label">{formatMoney(li.amount - (li.discount ?? 0))}</Text>
              <IconButton icon="create-outline" label={`Edit ${li.description}`} onPress={() => setEditing(li.key)} />
            </Row>
            <Row wrap gap={6}>
              <Chip label={li.categoryId ? ledger.categoryName(li.categoryId) : 'Choose category'} icon="pricetag-outline" selected={!!li.categoryId} onPress={() => setPicking(li.key)} />
              <Chip label="Household" selected={!li.forMemberId} onPress={() => updateItem(li.key, { forMemberId: null })} />
              {snap.members.map((m) => <Chip key={m.id} label={m.displayName} selected={li.forMemberId === m.id} onPress={() => updateItem(li.key, { forMemberId: m.id })} />)}
            </Row>
          </View>
        ))}
      </Card>

      <Card>
        <SectionHeader title="Check" />
        <Row style={{ justifyContent: 'space-between' }}><Text muted>Items</Text><Text>{formatMoney(itemsNet)}</Text></Row>
        <Row style={{ justifyContent: 'space-between' }}><Text muted>Discount, tax and other charges</Text><Text>{formatMoney(computed - itemsNet)}</Text></Row>
        <Row style={{ justifyContent: 'space-between' }}><Text variant="label">Receipt total</Text><Text variant="label">{nums.total !== null && !invalid ? formatMoney(nums.total) : '—'}</Text></Row>
        {reconciles ? (
          <Badge label="Everything adds up" tone="success" icon="checkmark-circle" />
        ) : (
          <View style={{ gap: 6 }}>
            <Badge label={invalid ? 'Fix the highlighted amounts' : `Off by ${formatMoney(Math.abs(difference))}`} tone="danger" icon="close-circle" />
            {!invalid && nums.total ? <Chip label={acceptDiff ? 'Difference accepted ✓' : 'Accept difference (spread across items)'} selected={acceptDiff} onPress={() => setAcceptDiff(!acceptDiff)} /> : null}
          </View>
        )}
        {byCategory.length ? (
          <>
            <Text variant="caption" muted>Will be saved as:</Text>
            {byCategory.map((a) => (
              <Row key={a.id} style={{ justifyContent: 'space-between' }}>
                <Text variant="caption">{ledger.categoryName(a.categoryId)}{a.forMemberId ? ` · ${ledger.member(a.forMemberId)?.displayName}` : ''}</Text>
                <Text variant="caption">{formatMoney(a.amount)}</Text>
              </Row>
            ))}
          </>
        ) : null}
      </Card>

      {!linkTo ? (
        <Card>
          <Text variant="label">Who can see it</Text>
          <Segmented options={[{ value: 'shared', label: 'Household' }, { value: 'private', label: 'Only me' }]} value={visibility} onChange={setVisibility} />
          {snap.projects.length ? (
            <>
              <Text variant="label">Project / event</Text>
              <Row wrap gap={6}>
                <Chip label="None" selected={!projectId} onPress={() => setProjectId(null)} />
                {snap.projects.map((p) => <Chip key={p.id} label={p.name} selected={projectId === p.id} onPress={() => setProjectId(p.id)} />)}
              </Row>
            </>
          ) : null}
        </Card>
      ) : null}

      <Button title={linkTo ? 'Save to existing transaction' : 'Save expense'} kind="accent" icon="checkmark" loading={save.isPending} onPress={submit} />
      <Button title="Discard receipt" kind="ghost" loading={discard.isPending} onPress={async () => {
        if (!(await confirm('Discard this receipt?', 'The image and draft will be deleted.', 'Discard', true))) return;
        try {
          await discard.mutateAsync(draft.receiptId);
          router.back();
        } catch (e) {
          notify('Couldn’t discard', errorText(e));
        }
      }} />

      <CategoryPicker visible={!!pickItem} onClose={() => setPicking(null)} categories={snap.categories} selected={pickItem?.categoryId} onPick={(c) => pickItem && updateItem(pickItem.key, { categoryId: c })} />
      <Sheet visible={!!editItem} onClose={() => setEditing(null)} title="Edit item">
        {editItem ? <ItemEditor item={editItem} onSave={(p) => { updateItem(editItem.key, p); setEditing(null); }} onDelete={() => { setItems(items.filter((x) => x.key !== editItem.key)); setEditing(null); }} /> : null}
      </Sheet>
    </Screen>
  );
}

function ItemEditor({ item, onSave, onDelete }: { item: Item; onSave: (p: Partial<Item>) => void; onDelete: () => void }) {
  const [desc, setDesc] = useState(item.description);
  const [qty, setQty] = useState(String(item.quantity));
  const [amt, setAmt] = useState(toText(item.amount));
  const [disc, setDisc] = useState(toText(item.discount || null));
  const a = cents(amt);
  const d = cents(disc);
  const q = Number(qty);
  const ok = desc.trim() && a !== null && !Number.isNaN(a) && a >= 0 && !Number.isNaN(d ?? 0) && q > 0;
  return (
    <>
      <Field label="Description" value={desc} onChangeText={setDesc} />
      <Row>
        <View style={{ flex: 1 }}><Field label="Qty" value={qty} onChangeText={setQty} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><Field label="Line total" value={amt} onChangeText={setAmt} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><Field label="Discount" value={disc} onChangeText={setDisc} keyboardType="decimal-pad" /></View>
      </Row>
      <Button title="Done" disabled={!ok} onPress={() => onSave({ description: desc.trim(), quantity: q, amount: a ?? 0, discount: d ?? 0, unitPrice: q ? Math.round((a ?? 0) / q) : null })} />
      <Button title="Remove item" kind="danger" onPress={onDelete} />
    </>
  );
}

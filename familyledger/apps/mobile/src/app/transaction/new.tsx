import { allocateProportionally, categorize, formatMoney, parseMoney, splitEvenly, type Transaction } from '@familyledger/core';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Platform, Switch, View } from 'react-native';
import { z } from 'zod';
import { KIND_LABEL, useLedger, type Ledger } from '@/data/selectors';
import type { TransactionInput } from '@/data/types';
import { useLedgerMutation } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { space } from '@/theme/tokens';
import { CategoryPicker } from '@/ui/finance';
import { Banner, Button, Card, Chip, ErrorState, Field, IconButton, LoadingState, Row, Screen, SectionHeader, Segmented, Text } from '@/ui/primitives';

const KINDS: Transaction['kind'][] = ['purchase', 'income', 'refund', 'transfer', 'credit_card_payment', 'savings_contribution', 'investment_contribution', 'loan_principal', 'reimbursement', 'interest'];
const PAYMENT: { value: Transaction['paymentAccountType']; label: string }[] = [
  { value: 'credit_card', label: 'Credit card' },
  { value: 'debit_card', label: 'Debit card' },
  { value: 'bank_account', label: 'Bank' },
  { value: 'cash', label: 'Cash' },
  { value: 'other', label: 'Other' },
];

const header = z.object({
  amount: z.number().int().positive('Enter an amount greater than $0.'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.'),
  merchantName: z.string().trim().max(120).nullable(),
  last4: z.string().regex(/^\d{4}$/, 'Last 4 digits only — never the full card number.').nullable(),
});

interface SplitRow {
  key: string;
  amount: string;
  categoryId: string | null;
  forMemberId: string | null;
  projectId: string | null;
}

const centsText = (c: number) => (c / 100).toFixed(2);
let seq = 0;
const newKey = () => `s${++seq}`;

export default function TransactionForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { ledger, isLoading, error, refetch } = useLedger();
  if (error) return <Screen><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen><LoadingState /></Screen>;
  const existing = id ? ledger.txn(id) : undefined;
  if (id && !existing) return <Screen><ErrorState error={new Error('That transaction no longer exists or is private.')} /></Screen>;
  return <Form ledger={ledger} existing={existing} />;
}

function Form({ ledger, existing }: { ledger: Ledger; existing?: Transaction }) {
  const router = useRouter();
  const t = useTheme();
  const { snap } = ledger;
  const adults = snap.members.filter((m) => m.role !== 'dependent');
  const [kind, setKind] = useState<Transaction['kind']>(existing?.kind ?? 'purchase');
  const [amount, setAmount] = useState(existing ? centsText(existing.amount) : '');
  const [date, setDate] = useState(existing?.date ?? snap.today);
  const [merchant, setMerchant] = useState(existing?.merchantName ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [paidBy, setPaidBy] = useState<string | null>(existing?.paidByMemberId ?? snap.me.memberId);
  const [visibility, setVisibility] = useState<'shared' | 'private'>(existing?.visibility ?? 'shared');
  const [pay, setPay] = useState<Transaction['paymentAccountType']>(existing?.paymentAccountType ?? 'credit_card');
  const [last4, setLast4] = useState(existing?.paymentLast4 ?? '');
  const [pending, setPending] = useState(existing?.status === 'pending');
  const [remember, setRemember] = useState(false);
  const [splits, setSplits] = useState<SplitRow[]>(
    existing?.allocations.length
      ? existing.allocations.map((a) => ({ key: newKey(), amount: centsText(a.amount), categoryId: a.categoryId, forMemberId: a.forMemberId, projectId: a.projectId }))
      : [{ key: newKey(), amount: '', categoryId: null, forMemberId: null, projectId: null }],
  );
  const [picking, setPicking] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [suggested, setSuggested] = useState<string | null>(null);
  const save = useLedgerMutation((repo, input: TransactionInput) => repo.saveTransaction(input));

  const totalCents = useMemo(() => {
    try {
      return amount ? parseMoney(amount) : 0;
    } catch {
      return NaN;
    }
  }, [amount]);
  const single = splits.length === 1;
  const splitCents = splits.map((s) => {
    if (single) return totalCents;
    try {
      return s.amount ? parseMoney(s.amount) : 0;
    } catch {
      return NaN;
    }
  });
  const allocated = splitCents.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
  const diff = Number.isFinite(totalCents) ? totalCents - allocated : 0;
  const classification = kind === 'income' || kind === 'interest' || kind === 'reimbursement' ? 'income' : kind === 'purchase' || kind === 'refund' ? 'expense' : 'any';

  const suggest = () => {
    if (!merchant.trim() || splits[0]?.categoryId) return;
    const r = categorize({ merchantName: merchant, description }, snap.rules);
    const cat = r.categoryKey ? snap.categories.find((c) => c.id === r.categoryKey || c.key === r.categoryKey) : undefined;
    if (cat) {
      setSplits((s) => s.map((x, i) => (i === 0 ? { ...x, categoryId: cat.id, forMemberId: x.forMemberId ?? r.forMemberId ?? null } : x)));
      setSuggested(r.source === 'household_rule' ? 'Category from your household rule.' : 'Suggested category — change it if it’s wrong.');
    }
  };

  const update = (key: string, patch: Partial<SplitRow>) => setSplits((s) => s.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const addSplit = () => {
    if (single) {
      const [a = 0, b = 0] = Number.isFinite(totalCents) && totalCents > 0 ? splitEvenly(totalCents, 2) : [0, 0];
      setSplits([{ ...splits[0]!, amount: centsText(a) }, { key: newKey(), amount: centsText(b), categoryId: null, forMemberId: null, projectId: null }]);
    } else setSplits([...splits, { key: newKey(), amount: diff > 0 ? centsText(diff) : '', categoryId: null, forMemberId: null, projectId: null }]);
  };
  const balance = () => {
    if (!Number.isFinite(totalCents) || totalCents <= 0) return;
    const w = splitCents.map((c) => (Number.isFinite(c) && c > 0 ? c : 1));
    const parts = allocateProportionally(totalCents, w);
    setSplits(splits.map((s, i) => ({ ...s, amount: centsText(parts[i]!) })));
  };

  const submit = async () => {
    const e: Record<string, string> = {};
    const parsed = header.safeParse({ amount: Number.isFinite(totalCents) ? totalCents : -1, date, merchantName: merchant.trim() || null, last4: last4.trim() || null });
    if (!parsed.success) for (const i of parsed.error.issues) e[String(i.path[0])] = i.message;
    if (!single && splitCents.some((c) => !Number.isFinite(c) || c <= 0)) e.splits = 'Each split needs an amount above $0.';
    else if (!single && diff !== 0) e.splits = `Splits are ${formatMoney(Math.abs(diff))} ${diff > 0 ? 'short of' : 'over'} the total.`;
    setErrors(e);
    if (Object.keys(e).length) return;
    const input: TransactionInput = {
      id: existing?.id,
      kind,
      status: pending ? 'pending' : 'posted',
      amount: totalCents,
      date,
      merchantName: merchant.trim() || null,
      description: description.trim() || null,
      paidByMemberId: paidBy,
      visibility,
      paymentAccountType: pay,
      paymentLast4: last4.trim() || null,
      refundOfId: existing?.refundOfId ?? null,
      allocations: splits.map((s, i) => ({ amount: splitCents[i]!, categoryId: s.categoryId, forMemberId: s.forMemberId, projectId: s.projectId })),
      rememberMerchantRule: remember,
    };
    try {
      const tid = await save.mutateAsync(input);
      if (existing) router.back();
      else router.replace({ pathname: '/transaction/[id]', params: { id: tid } });
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : String(err) });
    }
  };

  const picker = splits.find((s) => s.key === picking);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: existing ? 'Edit transaction' : 'Add transaction' }} />
      <Screen edges={[]}>
        {errors.form ? <Banner tone="danger" icon="alert-circle" title="Couldn't save" message={errors.form} /> : null}
        <Card>
          <Text variant="label">Type</Text>
          <Row wrap gap={space.sm}>
            {KINDS.map((k) => <Chip key={k} label={KIND_LABEL[k]} selected={kind === k} onPress={() => setKind(k)} />)}
          </Row>
          {kind !== 'purchase' && kind !== 'refund' ? <Text variant="caption" muted>{kind === 'income' ? 'Income is never counted as spending.' : 'Transfers, card payments, savings and loan principal move money but are not spending.'}</Text> : null}
          <Field label="Amount (USD)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" error={errors.amount} />
          <Field label="Date" value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" autoCapitalize="none" error={errors.date} />
          <Field label={kind === 'income' ? 'Source' : 'Merchant'} value={merchant} onChangeText={setMerchant} onBlur={suggest} placeholder={kind === 'income' ? 'Employer, client…' : 'Where was it?'} error={errors.merchantName} />
          <Field label="Note (optional)" value={description} onChangeText={setDescription} placeholder="What was it for?" />
          <Row style={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <Text>Still pending</Text>
            <Switch value={pending} onValueChange={setPending} accessibilityLabel="Pending transaction" />
          </Row>
        </Card>

        <Card>
          <SectionHeader title={single ? 'Category' : `Split into ${splits.length}`} action="Add split" onAction={addSplit} />
          {suggested ? <Text variant="caption" muted>{suggested}</Text> : null}
          {splits.map((s, i) => (
            <View key={s.key} style={{ gap: space.sm, paddingBottom: space.sm, borderBottomWidth: i < splits.length - 1 ? 1 : 0, borderColor: t.border }}>
              <Row style={{ alignItems: 'center' }}>
                <Chip label={s.categoryId ? ledger.categoryName(s.categoryId) : 'Choose category'} icon="pricetag-outline" selected={!!s.categoryId} onPress={() => setPicking(s.key)} />
                {!single ? <IconButton icon="trash-outline" label={`Remove split ${i + 1}`} onPress={() => setSplits(splits.filter((x) => x.key !== s.key))} /> : null}
              </Row>
              {!single ? <Field label={`Split ${i + 1} amount`} value={s.amount} onChangeText={(v) => update(s.key, { amount: v })} keyboardType="decimal-pad" /> : null}
              <Text variant="caption" muted>For</Text>
              <Row wrap gap={6}>
                <Chip label="Household" selected={!s.forMemberId} onPress={() => update(s.key, { forMemberId: null })} />
                {snap.members.map((m) => <Chip key={m.id} label={m.displayName} selected={s.forMemberId === m.id} onPress={() => update(s.key, { forMemberId: m.id })} />)}
              </Row>
              {snap.projects.length ? (
                <>
                  <Text variant="caption" muted>Project / event</Text>
                  <Row wrap gap={6}>
                    <Chip label="None" selected={!s.projectId} onPress={() => update(s.key, { projectId: null })} />
                    {snap.projects.map((p) => <Chip key={p.id} label={p.name} selected={s.projectId === p.id} onPress={() => update(s.key, { projectId: p.id })} />)}
                  </Row>
                </>
              ) : null}
            </View>
          ))}
          {!single ? (
            <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Text variant="caption" color={diff === 0 ? t.success : t.danger}>{diff === 0 ? '✓ Splits add up to the total' : `${formatMoney(Math.abs(diff))} ${diff > 0 ? 'left to assign' : 'over the total'}`}</Text>
              {diff !== 0 ? <Button small kind="secondary" title="Balance" onPress={balance} /> : null}
            </Row>
          ) : null}
          {errors.splits ? <Text variant="caption" color={t.danger}>{errors.splits}</Text> : null}
          {single && merchant.trim() && splits[0]?.categoryId ? (
            <Row style={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ flex: 1 }}>Always use this category for {merchant.trim()}</Text>
              <Switch value={remember} onValueChange={setRemember} accessibilityLabel="Remember category for this merchant" />
            </Row>
          ) : null}
        </Card>

        <Card>
          <Text variant="label">Paid by</Text>
          <Row wrap gap={6}>
            {adults.map((m) => <Chip key={m.id} label={m.displayName} selected={paidBy === m.id} onPress={() => setPaidBy(m.id)} />)}
          </Row>
          <Text variant="label">Paid with</Text>
          <Row wrap gap={6}>
            {PAYMENT.map((p) => <Chip key={p.value} label={p.label} selected={pay === p.value} onPress={() => setPay(p.value)} />)}
          </Row>
          {pay === 'credit_card' || pay === 'debit_card' ? <Field label="Card last 4 (optional)" value={last4} onChangeText={(v) => setLast4(v.replace(/\D/g, '').slice(0, 4))} keyboardType="number-pad" maxLength={4} error={errors.last4} /> : null}
          <Text variant="label">Who can see it</Text>
          <Segmented options={[{ value: 'shared', label: 'Household' }, { value: 'private', label: 'Only me' }]} value={visibility} onChange={setVisibility} />
          {visibility === 'private' ? <Text variant="caption" muted>Private items are hidden from other members. If you opted in, only totals are shared.</Text> : null}
        </Card>

        <Button title={existing ? 'Save changes' : 'Save transaction'} kind="accent" icon="checkmark" loading={save.isPending} onPress={submit} />
      </Screen>
      <CategoryPicker visible={!!picker} onClose={() => setPicking(null)} categories={snap.categories} classification={classification} selected={picker?.categoryId} onPick={(cid) => picker && update(picker.key, { categoryId: cid })} />
    </KeyboardAvoidingView>
  );
}

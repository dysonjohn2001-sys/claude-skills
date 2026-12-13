import { allocateProportionally, canRefund, formatMoney, parseMoney } from '@familyledger/core';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useLedger } from '@/data/selectors';
import type { TransactionInput } from '@/data/types';
import { errorText } from '@/lib/confirm';
import { useLedgerMutation } from '@/state/app';
import { TxnRow } from '@/ui/finance';
import { Banner, Button, Card, ErrorState, Field, LoadingState, Screen, Text } from '@/ui/primitives';

/** Record a full or partial refund linked to the original purchase; it reduces the same categories proportionally. */
export default function RefundScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { ledger, isLoading, error } = useLedger();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const save = useLedgerMutation((repo, input: TransactionInput) => repo.saveTransaction(input));
  if (error) return <Screen edges={[]}><ErrorState error={error} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const original = ledger.txn(id);
  if (!original || original.kind !== 'purchase') return <Screen edges={[]}><ErrorState error={new Error('Only purchases can be refunded.')} /></Screen>;
  const existing = ledger.snap.transactions.filter((t) => t.refundOfId === original.id);
  const remaining = canRefund(original, existing, 1).remaining + 1;

  const submit = async () => {
    setErr(null);
    let cents: number;
    try {
      cents = parseMoney(amount || '0');
    } catch {
      return setErr('Enter a valid amount.');
    }
    const check = canRefund(original, existing, cents);
    if (!check.ok) return setErr(cents > remaining ? `Only ${formatMoney(remaining)} can still be refunded.` : check.reason ?? 'Invalid refund.');
    const d = date || ledger.snap.today;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return setErr('Date must be YYYY-MM-DD.');
    const parts = allocateProportionally(cents, original.allocations.map((a) => a.amount));
    try {
      await save.mutateAsync({
        kind: 'refund',
        status: 'posted',
        amount: cents,
        date: d,
        merchantName: original.merchantName,
        description: `Refund of ${original.date} purchase`,
        paidByMemberId: original.paidByMemberId,
        visibility: original.visibility,
        paymentAccountType: original.paymentAccountType,
        paymentLast4: original.paymentLast4 ?? null,
        refundOfId: original.id,
        allocations: original.allocations.map((a, i) => ({ amount: parts[i]!, categoryId: a.categoryId, forMemberId: a.forMemberId, projectId: a.projectId })),
      });
      router.back();
    } catch (e) {
      setErr(errorText(e));
    }
  };

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: 'Record refund' }} />
      <Card>
        <Text variant="label">Original purchase</Text>
        <TxnRow txn={original} ledger={ledger} />
        <Text variant="caption" muted>{formatMoney(remaining)} can still be refunded. The refund reduces the same categories, members and projects in proportion.</Text>
      </Card>
      {err ? <Banner tone="danger" icon="alert-circle" title="Check the refund" message={err} /> : null}
      <Card>
        <Field label="Refund amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder={(remaining / 100).toFixed(2)} />
        <Field label="Refund date" value={date} onChangeText={setDate} placeholder={ledger.snap.today} autoCapitalize="none" />
        <Button title="Full refund" kind="secondary" small onPress={() => setAmount((remaining / 100).toFixed(2))} />
      </Card>
      <Button title="Save refund" kind="accent" icon="checkmark" loading={save.isPending} onPress={submit} />
    </Screen>
  );
}

import { formatMoney, refundSummary, type Transaction } from '@familyledger/core';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { KIND_LABEL, useLedger, type Ledger } from '@/data/selectors';
import { confirm, errorText, notify } from '@/lib/confirm';
import { useLedgerMutation } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { space } from '@/theme/tokens';
import { CategoryPicker, displayAmount, TxnRow } from '@/ui/finance';
import { Badge, Banner, Button, Card, Divider, ErrorState, ListRow, LoadingState, Money, Row, Screen, SectionHeader, Text } from '@/ui/primitives';

const SOURCE_LABEL: Record<Transaction['source'], string> = { manual: 'Entered manually', receipt_scan: 'Scanned receipt', email: 'Imported from email', bank: 'Bank feed', card: 'Card feed', import: 'File import' };
const PAY_LABEL: Record<Transaction['paymentAccountType'], string> = { credit_card: 'Credit card', debit_card: 'Debit card', bank_account: 'Bank account', cash: 'Cash', other: 'Other', unknown: 'Unknown' };

export default function TransactionDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { ledger, isLoading, error, refetch } = useLedger();
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const txn = ledger.txn(id);
  if (!txn) return <Screen edges={[]}><Stack.Screen options={{ title: 'Transaction' }} /><ErrorState error={new Error('This transaction was deleted, merged, or is private to another member.')} /></Screen>;
  return <Detail ledger={ledger} txn={txn} />;
}

function Detail({ ledger, txn }: { ledger: Ledger; txn: Transaction }) {
  const router = useRouter();
  const t = useTheme();
  const { snap } = ledger;
  const [recat, setRecat] = useState(false);
  const [applyPast, setApplyPast] = useState(true);
  const del = useLedgerMutation((repo, tid: string) => repo.deleteTransaction(tid));
  const merge = useLedgerMutation((repo, a: { keep: string; dup: string }) => repo.mergeTransactions(a.keep, a.dup, 'Same purchase'));
  const unmerge = useLedgerMutation((repo, a: { keep: string; dup: string }) => repo.unmergeTransaction(a.keep, a.dup));
  const resolve = useLedgerMutation((repo, a: { id: string; status: 'resolved' | 'dismissed' }) => repo.resolveReview(a.id, a.status));
  const recategorize = useLedgerMutation((repo, a: { merchant: string; cat: string; past: boolean }) => repo.recategorizeMerchant(a.merchant, a.cat, a.past));

  const amt = displayAmount(txn);
  const mine = txn.paidByMemberId === snap.me.memberId;
  const editable = ledger.canWrite && (txn.visibility === 'shared' || mine);
  const reviews = snap.review.filter((r) => r.itemId === txn.id || r.candidateId === txn.id);
  const dupReview = reviews.find((r) => r.itemType === 'match' && r.candidateId);
  const otherId = dupReview ? (dupReview.itemId === txn.id ? dupReview.candidateId! : dupReview.itemId) : null;
  const other = otherId ? ledger.txn(otherId) : undefined;
  const merges = snap.merges.filter((m) => m.keepId === txn.id);
  const refundOf = txn.refundOfId ? ledger.txn(txn.refundOfId) : undefined;
  const refunds = snap.transactions.filter((x) => x.refundOfId === txn.id);
  const refundInfo = refunds.length ? refundSummary([txn, ...refunds]).byPurchase.get(txn.id) : undefined;
  const project = (pid: string | null) => snap.projects.find((p) => p.id === pid)?.name;

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      if (done) notify(done);
    } catch (e) {
      notify('Something went wrong', errorText(e));
    }
  };

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: KIND_LABEL[txn.kind], headerRight: editable ? () => <Button small kind="ghost" title="Edit" onPress={() => router.push({ pathname: '/transaction/new', params: { id: txn.id } })} /> : undefined }} />
      <Card style={{ alignItems: 'center' }}>
        <Text variant="heading" style={{ textAlign: 'center' }}>{txn.merchantName ?? txn.description ?? KIND_LABEL[txn.kind]}</Text>
        <Money cents={amt.cents} signed={amt.tone === 'in'} variant="display" color={amt.tone === 'in' ? t.success : t.text} />
        <Row wrap gap={6} style={{ justifyContent: 'center' }}>
          <Badge label={new Date(`${txn.date}T12:00:00`).toLocaleDateString('en-US', { dateStyle: 'medium' })} icon="calendar-outline" />
          <Badge label={txn.status === 'pending' ? 'Pending' : txn.status === 'canceled' ? 'Canceled' : 'Posted'} tone={txn.status === 'posted' ? 'success' : 'warning'} icon={txn.status === 'posted' ? 'checkmark-circle' : 'time-outline'} />
          <Badge label={txn.visibility === 'private' ? 'Private' : 'Shared'} icon={txn.visibility === 'private' ? 'lock-closed' : 'people'} />
          {txn.isDemo ? <Badge label="Demo" tone="warning" icon="flask" /> : null}
        </Row>
        {txn.status === 'pending' ? <Text variant="caption" muted>Pending amounts aren’t counted until they post.</Text> : null}
        {txn.kind !== 'purchase' && txn.kind !== 'refund' ? <Text variant="caption" muted>{KIND_LABEL[txn.kind]} — not counted as spending.</Text> : null}
      </Card>

      {dupReview ? (
        <Card>
          <Banner tone="warning" icon="copy-outline" title="Possible duplicate" message={dupReview.reason} />
          {other ? <TxnRow txn={other} ledger={ledger} /> : <Text muted>The other transaction is no longer available.</Text>}
          {editable && other ? (
            <Row wrap>
              <Button small kind="accent" icon="git-merge-outline" title="Merge — keep this one" loading={merge.isPending} onPress={async () => {
                if (await confirm('Merge duplicates?', `Keep this ${formatMoney(txn.amount)} transaction and fold the other into it. You can unmerge later.`, 'Merge')) run(() => merge.mutateAsync({ keep: txn.id, dup: other.id }));
              }} />
              <Button small kind="secondary" title="Not a duplicate" onPress={() => run(() => resolve.mutateAsync({ id: dupReview.id, status: 'dismissed' }))} />
            </Row>
          ) : null}
        </Card>
      ) : null}

      {reviews.filter((r) => r !== dupReview).map((r) => (
        <Banner key={r.id} tone="info" icon="alert-circle" title="Needs review" message={r.reason} action={editable ? 'Looks right' : undefined} onAction={() => run(() => resolve.mutateAsync({ id: r.id, status: 'resolved' }))} />
      ))}

      <Card>
        <SectionHeader title={txn.allocations.length > 1 ? `Split · ${txn.allocations.length} parts` : 'Category'} />
        {txn.allocations.map((a) => (
          <Row key={a.id} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <Text variant="label">{ledger.categoryName(a.categoryId)}</Text>
              <Text variant="caption" muted>
                {[a.forMemberId ? `For ${ledger.member(a.forMemberId)?.displayName ?? 'member'}` : 'Household', project(a.projectId) && `Project: ${project(a.projectId)}`, a.isReimbursable && 'Reimbursable', a.isBusiness && 'Business'].filter(Boolean).join(' · ')}
              </Text>
            </View>
            <Money cents={a.amount} />
          </Row>
        ))}
        {editable && txn.merchantName && txn.kind === 'purchase' ? <Button small kind="secondary" icon="pricetags-outline" title={`Recategorize ${txn.merchantName}`} onPress={() => setRecat(true)} /> : null}
      </Card>

      {txn.lineItems?.length ? (
        <Card>
          <SectionHeader title={`Items (${txn.lineItems.length})`} />
          {txn.lineItems.map((li) => (
            <Row key={li.id} style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Text>{li.quantity !== 1 ? `${li.quantity} × ` : ''}{li.description}</Text>
                <Text variant="caption" muted>{[ledger.categoryName(li.categoryId ?? null), li.forMemberId && ledger.member(li.forMemberId)?.displayName].filter(Boolean).join(' · ')}</Text>
              </View>
              <Money cents={li.amount - (li.discount ?? 0)} />
            </Row>
          ))}
        </Card>
      ) : null}

      <Card>
        <SectionHeader title="Details" />
        <ListRow title="Paid by" subtitle={ledger.member(txn.paidByMemberId)?.displayName ?? '—'} />
        <ListRow title="Paid with" subtitle={`${PAY_LABEL[txn.paymentAccountType]}${txn.paymentLast4 ? ` ···· ${txn.paymentLast4}` : ''}`} />
        <ListRow title="Source" subtitle={SOURCE_LABEL[txn.source]} />
        {txn.description && txn.merchantName ? <ListRow title="Note" subtitle={txn.description} /> : null}
        {txn.merchantName ? <ListRow icon="storefront-outline" title={`All ${txn.merchantName} transactions`} onPress={() => router.push({ pathname: '/(tabs)/transactions', params: { merchant: txn.merchantName!, start: `${Number(snap.today.slice(0, 4)) - 1}${snap.today.slice(4)}`, end: snap.today } })} /> : null}
      </Card>

      {refundOf ? (
        <Card>
          <SectionHeader title="Refund of" />
          <TxnRow txn={refundOf} ledger={ledger} />
        </Card>
      ) : null}
      {refunds.length ? (
        <Card>
          <SectionHeader title="Refunds" />
          {refunds.map((r) => <TxnRow key={r.id} txn={r} ledger={ledger} />)}
          {refundInfo ? <Text variant="caption" muted>{refundInfo.fullyRefunded ? 'Fully refunded' : `Refunded ${formatMoney(refundInfo.refunded)} · ${formatMoney(refundInfo.remaining)} still counted as spending`}</Text> : null}
        </Card>
      ) : null}

      {merges.length ? (
        <Card>
          <SectionHeader title="Merged duplicates" />
          {merges.map((m) => (
            <Row key={m.duplicateId} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Text>{m.reason}</Text>
                {m.mergedAt ? <Text variant="caption" muted>{new Date(m.mergedAt).toLocaleString()}</Text> : null}
              </View>
              {editable ? <Button small kind="secondary" title="Unmerge" loading={unmerge.isPending} onPress={() => run(() => unmerge.mutateAsync({ keep: txn.id, dup: m.duplicateId }), 'Restored the separate transaction.')} /> : null}
            </Row>
          ))}
        </Card>
      ) : null}

      {editable ? (
        <>
          <Divider />
          {txn.kind === 'purchase' ? (
            <Button kind="secondary" icon="return-down-back" title="Record a refund" onPress={() => router.push({ pathname: '/transaction/refund', params: { id: txn.id } })} />
          ) : null}
          <Button kind="danger" icon="trash-outline" title="Delete transaction" loading={del.isPending} onPress={async () => {
            if (!(await confirm('Delete this transaction?', 'It will be removed from all reports. This can’t be undone.', 'Delete', true))) return;
            try {
              await del.mutateAsync(txn.id);
              router.back();
            } catch (e) {
              notify('Couldn’t delete', errorText(e));
            }
          }} />
        </>
      ) : (
        <Text variant="caption" muted>{ledger.canWrite ? 'Only the person who paid can edit a private transaction.' : 'Your profile is view-only.'}</Text>
      )}

      <CategoryPicker
        visible={recat}
        onClose={() => setRecat(false)}
        categories={snap.categories}
        selected={txn.allocations[0]?.categoryId}
        onPick={async (cat) => {
          if (!txn.merchantName) return;
          const past = applyPast;
          run(async () => {
            const n = await recategorize.mutateAsync({ merchant: txn.merchantName!, cat, past });
            notify('Rule saved', `${txn.merchantName} → ${ledger.categoryName(cat)}${past ? `. Updated ${n} past transaction${n === 1 ? '' : 's'}.` : '. Applies to new transactions.'}`);
          });
        }}
      />
      {recat ? (
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: space.lg, backgroundColor: t.surfaceAlt, flexDirection: 'row', alignItems: 'center', gap: space.md, zIndex: 10 }}>
          <Text style={{ flex: 1 }}>Also update past {txn.merchantName} transactions</Text>
          <Switch value={applyPast} onValueChange={setApplyPast} accessibilityLabel="Apply to past transactions" />
        </View>
      ) : null}
    </Screen>
  );
}

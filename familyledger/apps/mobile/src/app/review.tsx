import { Stack, useRouter } from 'expo-router';
import { View } from 'react-native';
import { useLedger } from '@/data/selectors';
import type { ReviewItem } from '@/data/types';
import { confirm, errorText, notify } from '@/lib/confirm';
import { useLedgerMutation } from '@/state/app';
import { TxnRow } from '@/ui/finance';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Row, Screen, Text } from '@/ui/primitives';

const TYPE_LABEL: Record<ReviewItem['itemType'], string> = {
  transaction: 'Check transaction',
  match: 'Possible duplicate',
  receipt: 'Receipt to review',
  document: 'Email we weren’t sure about',
  recurring: 'Recurring payment',
  refund: 'Refund to link',
};

/** Approval inbox: everything imported or detected that needs a human decision before it counts. */
export default function ReviewInbox() {
  const router = useRouter();
  const { ledger, isLoading, error, refetch, isRefetching } = useLedger();
  const resolve = useLedgerMutation((repo, a: { id: string; status: 'resolved' | 'dismissed' }) => repo.resolveReview(a.id, a.status));
  const merge = useLedgerMutation((repo, a: { keep: string; dup: string }) => repo.mergeTransactions(a.keep, a.dup, 'Same purchase'));
  const del = useLedgerMutation((repo, id: string) => repo.deleteTransaction(id));
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const { snap } = ledger;
  const run = (p: Promise<unknown>) => p.catch((e) => notify('Something went wrong', errorText(e)));

  return (
    <Screen edges={[]} refreshing={isRefetching} onRefresh={refetch}>
      <Stack.Screen options={{ title: 'Approval inbox' }} />
      <Text muted>Nothing here is lost — items wait until you decide. Imported emails and uncertain matches never merge or count twice without your OK.</Text>
      {snap.review.length === 0 ? <EmptyState icon="checkmark-done-circle-outline" title="All caught up" message="New imports, duplicates and refunds that need a decision will show up here." /> : null}
      {snap.review.map((r) => {
        const txn = r.itemType !== 'receipt' && r.itemType !== 'document' ? ledger.txn(r.itemId) : undefined;
        const cand = r.candidateId ? ledger.txn(r.candidateId) : undefined;
        const receipt = r.itemType === 'receipt' ? snap.receipts.find((x) => x.id === r.itemId) : undefined;
        return (
          <Card key={r.id}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Badge label={TYPE_LABEL[r.itemType]} tone={r.itemType === 'match' ? 'warning' : 'info'} icon={r.itemType === 'match' ? 'copy-outline' : 'alert-circle'} />
              <Text variant="caption" faint>{new Date(r.createdAt).toLocaleDateString()}</Text>
            </Row>
            <Text>{r.reason}</Text>
            {txn ? <TxnRow txn={txn} ledger={ledger} /> : null}
            {cand ? (
              <View>
                <Text variant="caption" muted>Compared with:</Text>
                <TxnRow txn={cand} ledger={ledger} />
              </View>
            ) : null}
            {ledger.canWrite ? (
              <Row wrap>
                {r.itemType === 'match' && txn && cand ? (
                  <>
                    <Button small kind="accent" icon="git-merge-outline" title="Same purchase — merge" loading={merge.isPending} onPress={async () => {
                      if (await confirm('Merge these?', 'The older record is kept and the other folds into it. You can unmerge from the transaction later.', 'Merge')) {
                        const [keep, dup] = cand.date <= txn.date ? [cand, txn] : [txn, cand];
                        run(merge.mutateAsync({ keep: keep.id, dup: dup.id }));
                      }
                    }} />
                    <Button small kind="secondary" title="Both are real" onPress={() => run(resolve.mutateAsync({ id: r.id, status: 'dismissed' }))} />
                  </>
                ) : receipt ? (
                  <Button small kind="accent" title="Review receipt" onPress={() => router.push({ pathname: '/receipts/review', params: { id: receipt.id } })} />
                ) : (
                  <>
                    <Button small kind="accent" icon="checkmark" title="Looks right" onPress={() => run(resolve.mutateAsync({ id: r.id, status: 'resolved' }))} />
                    {txn ? <Button small kind="secondary" title="Edit" onPress={() => router.push({ pathname: '/transaction/new', params: { id: txn.id } })} /> : null}
                    {txn ? (
                      <Button small kind="ghost" title="Not an expense" onPress={async () => {
                        if (await confirm('Remove this transaction?', 'Use this for promotions, shipping notices or anything that wasn’t a real purchase.', 'Remove', true)) run(del.mutateAsync(txn.id));
                      }} />
                    ) : (
                      <Button small kind="ghost" title="Dismiss" onPress={() => run(resolve.mutateAsync({ id: r.id, status: 'dismissed' }))} />
                    )}
                  </>
                )}
              </Row>
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}

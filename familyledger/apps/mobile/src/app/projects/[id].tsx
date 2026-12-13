import { formatMoney, projectReport, type Project } from '@familyledger/core';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { useLedger } from '@/data/selectors';
import { confirm, errorText, notify } from '@/lib/confirm';
import { useLedgerMutation } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { Donut } from '@/ui/charts';
import { TxnRow } from '@/ui/finance';
import { Button, Card, ErrorState, Grid, LoadingState, ProgressBar, Row, Screen, SectionHeader, Stat, Text } from '@/ui/primitives';
import { ProjectSheet, type ProjectForm } from '@/ui/ProjectSheet';

export default function ProjectDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const t = useTheme();
  const { ledger, isLoading, error, refetch } = useLedger();
  const [form, setForm] = useState<ProjectForm | null>(null);
  const save = useLedgerMutation((repo, p: Partial<Project> & { name: string }) => repo.saveProject(p));
  const del = useLedgerMutation((repo, pid: string) => repo.deleteProject(pid));
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const p = ledger.snap.projects.find((x) => x.id === id);
  if (!p) return <Screen edges={[]}><ErrorState error={new Error('Project not found.')} /></Screen>;
  const r = projectReport(p, ledger.snap.transactions);
  const txns = r.transactionIds.map((tid) => ledger.txn(tid)!).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date));
  const slices = [...r.byCategory.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v], i) => ({ label: ledger.categoryName(k), value: v, color: ledger.rootOf(k)?.color ?? t.chart[i % t.chart.length]! }));
  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: p.name }} />
      <Text muted>{[p.startDate, p.endDate].filter(Boolean).join(' – ') || 'No dates set'}{p.notes ? ` · ${p.notes}` : ''}</Text>
      <Grid min={150}>
        <Card><Stat label="Spent" cents={r.actual} /></Card>
        {r.budget !== null ? <Card><Stat label="Budget" cents={r.budget} sub={r.remaining !== null && r.remaining < 0 ? `${formatMoney(-r.remaining)} over` : `${formatMoney(r.remaining ?? 0)} left`} tone={r.remaining !== null && r.remaining < 0 ? 'negative' : undefined} /></Card> : null}
      </Grid>
      {r.budget ? <ProgressBar value={r.utilization ?? 0} color={(r.utilization ?? 0) > 1 ? t.danger : t.accent} accessibilityLabel={`${Math.round((r.utilization ?? 0) * 100)}% of budget used`} /> : null}
      {slices.length ? (
        <Card>
          <SectionHeader title="By category" />
          <Donut slices={slices} centerLabel="Total" centerValue={formatMoney(r.actual, { compact: true })} />
        </Card>
      ) : null}
      <Card>
        <SectionHeader title={`${txns.length} transactions`} />
        {txns.length ? txns.map((x) => <TxnRow key={x.id} txn={x} ledger={ledger} />) : <Text muted>Tag a transaction or receipt item with this project to see it here.</Text>}
      </Card>
      {ledger.canWrite ? (
        <Row>
          <Button kind="secondary" title="Edit" onPress={() => setForm({ id: p.id, name: p.name, startDate: p.startDate ?? '', endDate: p.endDate ?? '', budget: p.budget ? (p.budget / 100).toFixed(2) : '', memberIds: p.memberIds, notes: p.notes ?? '' })} />
          <Button kind="danger" title="Delete" onPress={async () => {
            if (!(await confirm('Delete project?', 'Transactions stay; they just lose this project tag.', 'Delete', true))) return;
            try {
              await del.mutateAsync(p.id);
              router.back();
            } catch (e) {
              notify('Couldn’t delete', errorText(e));
            }
          }} />
        </Row>
      ) : null}
      <ProjectSheet form={form} setForm={setForm} members={ledger.snap.members} onSave={(x) => save.mutateAsync(x)} saving={save.isPending} />
    </Screen>
  );
}

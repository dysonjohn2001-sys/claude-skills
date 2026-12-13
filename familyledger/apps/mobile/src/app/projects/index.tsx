import { formatMoney, projectReport, type Project } from '@familyledger/core';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { useLedger } from '@/data/selectors';
import { useLedgerMutation } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { ProjectSheet, type ProjectForm } from '@/ui/ProjectSheet';
import { Button, Card, EmptyState, ErrorState, Grid, LoadingState, ProgressBar, Screen, Text } from '@/ui/primitives';

export default function Projects() {
  const router = useRouter();
  const t = useTheme();
  const { ledger, isLoading, error, refetch } = useLedger();
  const [form, setForm] = useState<ProjectForm | null>(null);
  const save = useLedgerMutation((repo, p: Partial<Project> & { name: string }) => repo.saveProject(p));
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const { snap } = ledger;
  const rows = snap.projects.map((p) => ({ p, r: projectReport(p, snap.transactions) })).sort((a, b) => (b.p.startDate ?? '').localeCompare(a.p.startDate ?? ''));
  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: 'Projects & events' }} />
      <Text muted>Tag spending to a trip, holiday or season. Each item keeps its normal category, so nothing is counted twice.</Text>
      {ledger.canWrite ? <Button small icon="add" title="New project" onPress={() => setForm({ name: '', startDate: snap.today, endDate: '', budget: '', memberIds: [], notes: '' })} /> : null}
      {rows.length === 0 ? <EmptyState icon="flag-outline" title="No projects yet" message="Great for vacations, birthdays, baseball season or home repairs." /> : null}
      <Grid min={300}>
        {rows.map(({ p, r }) => {
          const over = r.budget !== null && r.actual > r.budget;
          return (
            <Card key={p.id} onPress={() => router.push({ pathname: '/projects/[id]', params: { id: p.id } })} accessibilityLabel={`${p.name}, spent ${formatMoney(r.actual)}${r.budget ? ` of ${formatMoney(r.budget)}` : ''}`}>
              <Text variant="label">{p.name}</Text>
              <Text variant="caption" muted>{[p.startDate, p.endDate].filter(Boolean).join(' – ') || 'No dates'}{p.memberIds.length ? ` · ${p.memberIds.map((id) => ledger.member(id)?.displayName).filter(Boolean).join(', ')}` : ''}</Text>
              <Text variant="heading">{formatMoney(r.actual)}{r.budget ? <Text muted> of {formatMoney(r.budget)}</Text> : null}</Text>
              {r.budget ? <ProgressBar value={r.utilization ?? 0} color={over ? t.danger : t.accent} accessibilityLabel={`${Math.round((r.utilization ?? 0) * 100)}% of project budget`} /> : null}
              {over ? <Text variant="caption" color={t.danger}>⚠︎ {formatMoney(r.actual - (r.budget ?? 0))} over budget</Text> : null}
            </Card>
          );
        })}
      </Grid>
      <ProjectSheet form={form} setForm={setForm} members={snap.members} onSave={(p) => save.mutateAsync(p)} saving={save.isPending} />
    </Screen>
  );
}

import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useLedger } from '@/data/selectors';
import type { CategoryRow } from '@/data/types';
import { confirm, errorText, notify } from '@/lib/confirm';
import { useLedgerMutation } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { space } from '@/theme/tokens';
import { Sheet } from '@/ui/finance';
import { Badge, Button, Card, Chip, EmptyState, ErrorState, Field, IconButton, Ionicons, LoadingState, Row, Screen, Segmented, SectionHeader, Text } from '@/ui/primitives';

const CLASSES: { value: CategoryRow['classification']; label: string }[] = [
  { value: 'expense', label: 'Spending' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfers' },
  { value: 'savings', label: 'Savings' },
  { value: 'investment', label: 'Investing' },
  { value: 'debt_principal', label: 'Debt principal' },
];
const COLORS = ['#10B981', '#0EA5E9', '#6366F1', '#F59E0B', '#EF4444', '#EC4899', '#8B5CF6', '#14B8A6', '#64748B'];

type Form = { id?: string; name: string; parentId: string | null; color: string; classification: CategoryRow['classification'] };

export default function Categories() {
  const t = useTheme();
  const { ledger, isLoading, error, refetch } = useLedger();
  const [tab, setTab] = useState<'categories' | 'rules'>('categories');
  const [cls, setCls] = useState<CategoryRow['classification']>('expense');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [form, setForm] = useState<Form | null>(null);
  const save = useLedgerMutation((repo, f: Form) => repo.saveCategory(f));
  const archive = useLedgerMutation((repo, id: string) => repo.archiveCategory(id));
  const delRule = useLedgerMutation((repo, id: string) => repo.deleteRule(id));
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const { snap } = ledger;
  const parents = snap.categories.filter((c) => !c.parentId && c.classification === cls);
  const canEdit = ledger.canManage || ledger.canWrite;

  const submit = async () => {
    if (!form?.name.trim()) return notify('Name required');
    try {
      await save.mutateAsync({ ...form, name: form.name.trim() });
      setForm(null);
    } catch (e) {
      notify('Couldn’t save', errorText(e));
    }
  };

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: 'Categories & rules' }} />
      <Segmented options={[{ value: 'categories', label: 'Categories' }, { value: 'rules', label: `Merchant rules (${snap.rules.length})` }]} value={tab} onChange={setTab} />

      {tab === 'categories' ? (
        <>
          <Row wrap gap={6}>
            {CLASSES.map((c) => <Chip key={c.value} label={c.label} selected={cls === c.value} onPress={() => setCls(c.value)} />)}
          </Row>
          {cls !== 'expense' ? <Text variant="caption" muted>{CLASSES.find((c) => c.value === cls)?.label} categories are never counted as spending.</Text> : null}
          {canEdit ? <Button small icon="add" title="New category" onPress={() => setForm({ name: '', parentId: null, color: COLORS[0]!, classification: cls })} /> : null}
          {parents.map((p) => {
            const kids = snap.categories.filter((c) => c.parentId === p.id);
            const expanded = open[p.id] ?? false;
            return (
              <Card key={p.id} style={{ gap: space.sm }}>
                <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setOpen({ ...open, [p.id]: !expanded })} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                  <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: p.color ?? t.accent }} />
                  <Text variant="label" style={{ flex: 1 }}>{p.name}</Text>
                  {kids.length ? <Text variant="caption" muted>{kids.length}</Text> : null}
                  <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={t.textMuted} />
                </Pressable>
                {expanded ? (
                  <View style={{ gap: 4, paddingLeft: space.xl }}>
                    {kids.map((k) => (
                      <Row key={k.id} style={{ alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text>{k.name}</Text>
                        {canEdit ? (
                          <Row gap={0}>
                            <IconButton icon="create-outline" label={`Rename ${k.name}`} size={18} onPress={() => setForm({ id: k.id, name: k.name, parentId: k.parentId, color: k.color ?? p.color ?? COLORS[0]!, classification: k.classification })} />
                            <IconButton icon="archive-outline" label={`Archive ${k.name}`} size={18} onPress={async () => {
                              if (await confirm('Archive category?', `“${k.name}” will be hidden for new transactions. Past transactions keep it.`, 'Archive')) archive.mutateAsync(k.id).catch((e) => notify('Couldn’t archive', errorText(e)));
                            }} />
                          </Row>
                        ) : null}
                      </Row>
                    ))}
                    {canEdit ? (
                      <Row>
                        <Button small kind="ghost" icon="add" title="Subcategory" onPress={() => setForm({ name: '', parentId: p.id, color: p.color ?? COLORS[0]!, classification: p.classification })} />
                        <Button small kind="ghost" title="Edit" onPress={() => setForm({ id: p.id, name: p.name, parentId: null, color: p.color ?? COLORS[0]!, classification: p.classification })} />
                      </Row>
                    ) : null}
                  </View>
                ) : null}
              </Card>
            );
          })}
        </>
      ) : (
        <>
          <Text muted>Household rules run before any AI suggestion. Create one from a transaction (“Recategorize”) or by turning on “Always use this category” when saving.</Text>
          {snap.rules.length === 0 ? <EmptyState icon="git-branch-outline" title="No rules yet" message="Rules are created when you correct a category." /> : null}
          <Card style={{ gap: 0 }}>
            {snap.rules.length ? <SectionHeader title="Runs in this order" /> : null}
            {snap.rules.map((r, i) => (
              <Row key={r.id} style={{ alignItems: 'center', paddingVertical: 6 }}>
                <Text variant="caption" faint>{i + 1}</Text>
                <View style={{ flex: 1 }}>
                  <Text variant="label">{r.field === 'merchant' ? 'Merchant' : 'Description'} {r.matchType.replace('_', ' ')} “{r.pattern}”</Text>
                  <Text variant="caption" muted>→ {ledger.categoryName(r.categoryId)}{r.forMemberId ? ` · for ${ledger.member(r.forMemberId)?.displayName}` : ''}</Text>
                </View>
                {canEdit ? <IconButton icon="trash-outline" label={`Delete rule for ${r.pattern}`} onPress={async () => {
                  if (await confirm('Delete rule?', 'Past transactions keep their category.', 'Delete', true)) delRule.mutateAsync(r.id).catch((e) => notify('Couldn’t delete', errorText(e)));
                }} /> : null}
              </Row>
            ))}
          </Card>
        </>
      )}

      <Sheet visible={!!form} onClose={() => setForm(null)} title={form?.id ? 'Edit category' : form?.parentId ? 'New subcategory' : 'New category'}>
        {form ? (
          <>
            {form.parentId ? <Badge label={`Under ${ledger.categoryName(form.parentId)}`} /> : null}
            <Field label="Name" value={form.name} onChangeText={(name) => setForm({ ...form, name })} autoFocus />
            <Text variant="label">Color</Text>
            <Row wrap gap={space.sm}>
              {COLORS.map((c) => (
                <Pressable key={c} accessibilityRole="button" accessibilityLabel={`Color ${c}`} accessibilityState={{ selected: form.color === c }} onPress={() => setForm({ ...form, color: c })} style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: c, borderWidth: form.color === c ? 3 : 0, borderColor: t.text }} />
              ))}
            </Row>
            <Button title="Save" kind="accent" loading={save.isPending} onPress={submit} />
          </>
        ) : null}
      </Sheet>
    </Screen>
  );
}

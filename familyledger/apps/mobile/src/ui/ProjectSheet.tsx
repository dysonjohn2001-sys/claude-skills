import { parseMoney, type Project } from '@familyledger/core';
import { View } from 'react-native';
import { errorText, notify } from '@/lib/confirm';
import { Sheet } from './finance';
import { Button, Chip, Field, Row, Text } from './primitives';

export type ProjectForm = { id?: string; name: string; startDate: string; endDate: string; budget: string; memberIds: string[]; notes: string };

export function ProjectSheet({ form, setForm, members, onSave, saving }: { form: ProjectForm | null; setForm: (f: ProjectForm | null) => void; members: { id: string; displayName: string }[]; onSave: (p: Partial<Project> & { name: string }) => Promise<void>; saving: boolean }) {
  const submit = async () => {
    if (!form) return;
    if (!form.name.trim()) return notify('Name required');
    const d = /^\d{4}-\d{2}-\d{2}$/;
    if ((form.startDate && !d.test(form.startDate)) || (form.endDate && !d.test(form.endDate))) return notify('Dates must be YYYY-MM-DD');
    if (form.startDate && form.endDate && form.endDate < form.startDate) return notify('End date is before the start date');
    let budget: number | null = null;
    try {
      budget = form.budget.trim() ? parseMoney(form.budget) : null;
    } catch {
      return notify('Budget must be a number');
    }
    try {
      await onSave({ id: form.id, name: form.name.trim(), startDate: form.startDate || null, endDate: form.endDate || null, budget, memberIds: form.memberIds, notes: form.notes || undefined });
      setForm(null);
    } catch (e) {
      notify('Couldn’t save', errorText(e));
    }
  };
  return (
    <Sheet visible={!!form} onClose={() => setForm(null)} title={form?.id ? 'Edit project' : 'New project or event'}>
      {form ? (
        <>
          <Field label="Name" value={form.name} onChangeText={(name) => setForm({ ...form, name })} placeholder="e.g. Myrtle Beach trip" />
          <Row>
            <View style={{ flex: 1 }}><Field label="Start" value={form.startDate} onChangeText={(startDate) => setForm({ ...form, startDate })} placeholder="YYYY-MM-DD" autoCapitalize="none" /></View>
            <View style={{ flex: 1 }}><Field label="End" value={form.endDate} onChangeText={(endDate) => setForm({ ...form, endDate })} placeholder="YYYY-MM-DD" autoCapitalize="none" /></View>
          </Row>
          <Field label="Budget (optional)" value={form.budget} onChangeText={(budget) => setForm({ ...form, budget })} keyboardType="decimal-pad" />
          <Text variant="label">Who’s involved</Text>
          <Row wrap gap={6}>
            {members.map((m) => <Chip key={m.id} label={m.displayName} selected={form.memberIds.includes(m.id)} onPress={() => setForm({ ...form, memberIds: form.memberIds.includes(m.id) ? form.memberIds.filter((x) => x !== m.id) : [...form.memberIds, m.id] })} />)}
          </Row>
          <Field label="Notes" value={form.notes} onChangeText={(notes) => setForm({ ...form, notes })} multiline />
          <Button title="Save" kind="accent" loading={saving} onPress={submit} />
        </>
      ) : null}
    </Sheet>
  );
}


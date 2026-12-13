import * as Clipboard from 'expo-clipboard';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { Share, View } from 'react-native';
import { useLedger } from '@/data/selectors';
import { confirm, errorText, notify } from '@/lib/confirm';
import { useApp, useLedgerMutation } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { Sheet } from '@/ui/finance';
import { Badge, Banner, Button, Card, ErrorState, Field, ListRow, LoadingState, Row, Screen, Segmented, Text } from '@/ui/primitives';

const ROLE_LABEL = { owner: 'Owner', admin: 'Admin', adult: 'Adult', dependent: 'Child profile' } as const;
const COLORS = ['#10B981', '#0EA5E9', '#6366F1', '#F59E0B', '#EC4899', '#8B5CF6'];

export default function Members() {
  const router = useRouter();
  const t = useTheme();
  const { mode } = useApp();
  const { ledger, isLoading, error, refetch } = useLedger();
  const [sheet, setSheet] = useState<'invite' | 'child' | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'adult' | 'admin'>('adult');
  const [name, setName] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const invite = useLedgerMutation((repo, a: { email: string; role: 'adult' | 'admin' }) => repo.invite(a.email, a.role));
  const addChild = useLedgerMutation((repo, a: { name: string; color: string }) => repo.addDependent(a.name, a.color));
  const leave = useLedgerMutation((repo, id: string) => repo.removeMember(id));
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const { snap } = ledger;

  const sendInvite = async () => {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return notify('Enter a valid email address');
    try {
      const r = await invite.mutateAsync({ email: email.trim().toLowerCase(), role });
      setLink(r.link);
    } catch (e) {
      notify('Couldn’t create invitation', errorText(e));
    }
  };

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: 'Family members' }} />
      <Card style={{ gap: 0 }}>
        {snap.members.map((m) => (
          <ListRow
            key={m.id}
            icon={m.role === 'dependent' ? 'happy-outline' : 'person-circle-outline'}
            iconColor={m.color}
            title={`${m.displayName}${m.id === snap.me.memberId ? ' (you)' : ''}`}
            subtitle={`${ROLE_LABEL[m.role]}${m.role !== 'dependent' && m.contributesPrivateTotals ? ' · shares private totals' : ''}`}
            onPress={() => router.push({ pathname: '/members/[id]', params: { id: m.id } })}
          />
        ))}
      </Card>
      <Text variant="caption" muted>Adults sign in with their own account and choose for themselves whether to connect email. Child profiles don’t sign in — they’re for tracking spending on kids.</Text>
      {ledger.canManage ? (
        <Row wrap>
          <Button icon="person-add-outline" title="Invite an adult" onPress={() => { setLink(null); setEmail(''); setSheet('invite'); }} />
          <Button kind="secondary" icon="happy-outline" title="Add child profile" onPress={() => { setName(''); setSheet('child'); }} />
        </Row>
      ) : null}
      {snap.me.role !== 'owner' ? (
        <Button kind="danger" icon="exit-outline" title="Leave household" onPress={async () => {
          if (!(await confirm('Leave this household?', 'You’ll lose access to shared data. Your private transactions in this household are deleted.', 'Leave', true))) return;
          leave.mutateAsync(snap.me.memberId).then(() => router.replace('/')).catch((e) => notify('Couldn’t leave', errorText(e)));
        }} />
      ) : null}

      <Sheet visible={sheet === 'invite'} onClose={() => setSheet(null)} title="Invite an adult">
        {mode === 'demo' ? <Banner tone="warning" icon="flask" title="Demo mode" message="Invitations are simulated and no email is sent." /> : null}
        {link ? (
          <>
            <Banner tone="success" icon="checkmark-circle" title="Invitation created" message={`Send this link to ${email}. It expires in 7 days and only works for that email address.`} />
            <Text style={{ fontFamily: 'monospace' }}>{link}</Text>
            <Row>
              <Button small icon="copy-outline" title="Copy" onPress={() => Clipboard.setStringAsync(link).then(() => notify('Copied'))} />
              <Button small kind="secondary" icon="share-outline" title="Share" onPress={() => Share.share({ message: `Join our household on FamilyLedger: ${link}` }).catch(() => {})} />
            </Row>
          </>
        ) : (
          <>
            <Field label="Their email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
            <Segmented options={[{ value: 'adult', label: 'Adult' }, { value: 'admin', label: 'Admin' }]} value={role} onChange={setRole} />
            <Text variant="caption" muted>{role === 'admin' ? 'Admins can manage members, categories and budgets.' : 'Adults can add and edit shared expenses and keep private ones.'}</Text>
            <Button title="Create invitation" kind="accent" loading={invite.isPending} onPress={sendInvite} />
          </>
        )}
      </Sheet>

      <Sheet visible={sheet === 'child'} onClose={() => setSheet(null)} title="Add child profile">
        <Field label="Name" value={name} onChangeText={setName} placeholder="First name" />
        <Button title="Add" kind="accent" loading={addChild.isPending} onPress={async () => {
          if (!name.trim()) return notify('Name required');
          try {
            await addChild.mutateAsync({ name: name.trim(), color: COLORS[snap.members.length % COLORS.length]! });
            setSheet(null);
          } catch (e) {
            notify('Couldn’t add profile', errorText(e));
          }
        }} />
        <View style={{ height: 1, backgroundColor: t.border }} />
        <Text variant="caption" muted>A Children category for the new profile can be added from Categories.</Text>
      </Sheet>
    </Screen>
  );
}

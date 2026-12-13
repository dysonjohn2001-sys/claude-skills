import Constants from 'expo-constants';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useLedger } from '@/data/selectors';
import { confirm, errorText, notify } from '@/lib/confirm';
import { NOTIFICATION_PREFS, prefOn } from '@/lib/labels';
import { enablePush } from '@/lib/push';
import { useApp, useLedgerMutation, useRepo } from '@/state/app';
import { useThemePref, type ThemePref } from '@/theme/ThemeContext';
import { Badge, Button, Card, ErrorState, ListRow, LoadingState, Row, Screen, SectionHeader, Segmented, Text } from '@/ui/primitives';

export default function Settings() {
  const router = useRouter();
  const qc = useQueryClient();
  const { mode, signOut, exitToWelcome } = useApp();
  const repo = useRepo();
  const { pref, setPref } = useThemePref();
  const { ledger, isLoading, error, refetch } = useLedger();
  const [pushMsg, setPushMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = useLedgerMutation((r, s: Record<string, boolean>) => r.setNotificationSettings(s));
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const { snap } = ledger;

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: 'Settings' }} />
      <Card>
        <SectionHeader title="Appearance" />
        <Segmented<ThemePref> options={[{ value: 'system', label: 'Automatic' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} value={pref} onChange={setPref} />
      </Card>

      <Card>
        <SectionHeader title="Notifications" />
        {NOTIFICATION_PREFS.map((p) => (
          <Row key={p.key} style={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text>{p.label}</Text>
              <Text variant="caption" muted>{p.hint}</Text>
            </View>
            <Switch value={prefOn(snap.notificationSettings, p.key)} accessibilityLabel={p.label} onValueChange={(v) => save.mutateAsync({ ...snap.notificationSettings, [p.key]: v }).catch((e) => notify('Couldn’t save', errorText(e)))} />
          </Row>
        ))}
        {mode === 'live' ? (
          <>
            <Button kind="secondary" icon="phone-portrait-outline" title="Turn on push for this device" loading={busy} onPress={async () => {
              setBusy(true);
              try {
                setPushMsg((await enablePush()).message);
              } catch (e) {
                setPushMsg(errorText(e));
              } finally {
                setBusy(false);
              }
            }} />
            {pushMsg ? <Text variant="caption" muted>{pushMsg}</Text> : null}
          </>
        ) : (
          <Text variant="caption" muted>Push notifications are available when signed in. Demo alerts appear in the notification list.</Text>
        )}
      </Card>

      <Card style={{ gap: 0 }}>
        <SectionHeader title="Household" />
        <ListRow title={snap.household.name} subtitle={`${snap.household.currency} · ${snap.household.timezone}`} right={snap.household.isDemo ? <Badge label="Demo" tone="warning" /> : undefined} />
        <ListRow icon="people-outline" title="Members & invitations" onPress={() => router.push('/members')} />
        <ListRow icon="pricetags-outline" title="Categories & rules" onPress={() => router.push('/categories')} />
        <ListRow icon="shield-checkmark-outline" title="Security & privacy" onPress={() => router.push('/security')} />
        {mode === 'live' ? <ListRow icon="home-outline" title="Create another household" onPress={() => router.push('/household/create')} /> : null}
      </Card>

      {mode === 'demo' ? (
        <Card>
          <SectionHeader title="Demo mode" />
          <Text muted>You’re exploring the fictional Dyson Household. Nothing here is real, and nothing leaves this device.</Text>
          <Button kind="secondary" icon="refresh" title="Reset demo data" onPress={async () => {
            if (!(await confirm('Reset demo?', 'Restores the original 12 months of sample data.', 'Reset'))) return;
            await repo.reset?.();
            qc.invalidateQueries({ queryKey: ['snapshot'] });
          }} />
          <Button icon="log-in-outline" title="Leave demo" onPress={async () => { await exitToWelcome(); router.replace('/welcome'); }} />
        </Card>
      ) : (
        <Button kind="danger" icon="log-out-outline" title="Sign out" onPress={async () => {
          if (!(await confirm('Sign out?', 'You’ll need your password (and code, if two-factor is on) to sign back in.', 'Sign out'))) return;
          await signOut();
          router.replace('/welcome');
        }} />
      )}
      <Text variant="caption" faint style={{ textAlign: 'center' }}>FamilyLedger {Constants.expoConfig?.version ?? ''} · {mode === 'demo' ? 'Demo' : 'Live'}</Text>
    </Screen>
  );
}

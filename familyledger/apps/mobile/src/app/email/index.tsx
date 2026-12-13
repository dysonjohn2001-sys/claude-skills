import { addDays } from '@familyledger/core';
import { Stack, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { View } from 'react-native';
import { useLedger } from '@/data/selectors';
import type { EmailConnectionRow } from '@/data/types';
import { errorText, notify } from '@/lib/confirm';
import { useApp, useLedgerMutation } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { Sheet } from '@/ui/finance';
import { Badge, Banner, Button, Card, Chip, ErrorState, Ionicons, LoadingState, Row, Screen, SectionHeader, Segmented, Text } from '@/ui/primitives';

const WINDOWS = [
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 180, label: '6 months' },
  { days: 365, label: '1 year' },
];
const REASONS: Record<string, string> = {
  expired: 'The sign-in took too long. Please try again.',
  token_exchange: 'The provider did not accept the sign-in. Please try again.',
  no_offline_access: 'Background sync permission was not granted. Remove FamilyLedger from your account’s connected apps, then connect again.',
  profile: 'We couldn’t read the mailbox address.',
  membership: 'You’re no longer a member of this household.',
  save: 'We couldn’t save the connection. Please try again.',
};

function ago(iso: string | null) {
  if (!iso) return 'Never synced';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'Synced just now';
  if (mins < 60) return `Synced ${mins} min ago`;
  if (mins < 60 * 24) return `Synced ${Math.round(mins / 60)} h ago`;
  return `Synced ${new Date(iso).toLocaleDateString()}`;
}

export default function EmailConnections() {
  const params = useLocalSearchParams<{ result?: string; reason?: string }>();
  const t = useTheme();
  const { mode } = useApp();
  const { ledger, isLoading, error, refetch, isRefetching } = useLedger();
  const [setup, setSetup] = useState<'gmail' | 'outlook' | null>(null);
  const [days, setDays] = useState(90);
  const [vis, setVis] = useState<'private' | 'shared'>('private');
  const [retention, setRetention] = useState<EmailConnectionRow['retention']>('keep_extracted');
  const [disc, setDisc] = useState<EmailConnectionRow | null>(null);
  const [discRetention, setDiscRetention] = useState<EmailConnectionRow['retention']>('keep_extracted');
  const [result, setResult] = useState<{ tone: 'success' | 'danger' | 'info'; title: string; message?: string } | null>(
    params.result === 'ok' ? { tone: 'success', title: 'Mailbox connected', message: 'The first import runs in the background. New items appear in Transactions and the approval inbox.' }
      : params.result === 'cancelled' ? { tone: 'info', title: 'Connection cancelled' }
      : params.result === 'error' ? { tone: 'danger', title: 'Couldn’t connect', message: REASONS[params.reason ?? ''] ?? 'Please try again.' } : null,
  );
  const connect = useLedgerMutation((repo, a: { provider: 'gmail' | 'outlook'; importFrom: string; defaultVisibility: 'private' | 'shared'; retention: EmailConnectionRow['retention'] }) => repo.connectEmail(a.provider, a));
  const sync = useLedgerMutation((repo, id: string) => repo.syncEmail(id));
  const disconnect = useLedgerMutation((repo, a: { id: string; retention: EmailConnectionRow['retention'] }) => repo.disconnectEmail(a.id, a.retention));
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const { snap } = ledger;
  const mine = snap.emailConnections.filter((c) => c.status !== 'disconnected');

  const start = async () => {
    if (!setup) return;
    try {
      const r = await connect.mutateAsync({ provider: setup, importFrom: addDays(snap.today, -days), defaultVisibility: vis, retention });
      setSetup(null);
      if (r.authUrl) {
        const res = await WebBrowser.openAuthSessionAsync(r.authUrl, 'familyledger://email-connected');
        if (res.type === 'success') {
          const u = new URL(res.url);
          const st = u.searchParams.get('status');
          setResult(st === 'ok' ? { tone: 'success', title: 'Mailbox connected', message: 'The first import runs in the background.' } : { tone: 'danger', title: 'Couldn’t connect', message: REASONS[u.searchParams.get('reason') ?? ''] ?? 'Please try again.' });
        } else setResult({ tone: 'info', title: 'Connection cancelled' });
        refetch();
      } else setResult({ tone: 'info', title: r.simulated ? 'Simulated connection' : 'Connected', message: r.message });
    } catch (e) {
      notify('Couldn’t start connection', errorText(e));
    }
  };

  return (
    <Screen edges={[]} refreshing={isRefetching} onRefresh={refetch}>
      <Stack.Screen options={{ title: 'Email import' }} />
      {result ? <Banner tone={result.tone} icon={result.tone === 'success' ? 'checkmark-circle' : result.tone === 'danger' ? 'alert-circle' : 'information-circle'} title={result.title} message={result.message} action="Dismiss" onAction={() => setResult(null)} /> : null}
      {mode === 'demo' ? <Banner tone="warning" icon="flask" title="Demo mode" message="Connections are simulated. No real mailbox is accessed." /> : null}
      <Card>
        <SectionHeader title="How it works" />
        <Text muted>FamilyLedger reads only receipts, order confirmations, invoices, bills and refunds — with read-only access you grant through Google or Microsoft. We never see or store your email password, and we don’t keep the rest of your email.</Text>
        <Text variant="caption" muted>• Promotions and shipping updates are skipped. • Unpaid bills become reminders, not spending. • Anything uncertain waits in your approval inbox. • Each adult connects only their own mailbox.</Text>
      </Card>

      <SectionHeader title="Your mailboxes" />
      {mine.length === 0 ? <Text muted>No mailbox connected.</Text> : null}
      {mine.map((c) => (
        <Card key={c.id}>
          <Row style={{ alignItems: 'center' }}>
            <Ionicons name={c.provider === 'gmail' ? 'logo-google' : 'logo-microsoft'} size={22} color={t.text} />
            <View style={{ flex: 1 }}>
              <Text variant="label">{c.email}</Text>
              <Text variant="caption" muted>{ago(c.lastSyncedAt)} · importing since {c.importFrom}</Text>
            </View>
          </Row>
          <Row wrap gap={6}>
            <Badge label={c.status === 'active' ? 'Active' : c.status === 'needs_reauth' ? 'Sign in again' : c.status} tone={c.status === 'active' ? 'success' : 'danger'} icon={c.status === 'active' ? 'checkmark-circle' : 'alert-circle'} />
            <Badge label={c.defaultVisibility === 'private' ? 'Imports private' : 'Imports shared'} icon={c.defaultVisibility === 'private' ? 'lock-closed' : 'people'} />
            {c.simulated ? <Badge label="Simulated" tone="warning" icon="flask" /> : null}
          </Row>
          {c.lastError ? <Text variant="caption" color={t.danger}>{c.lastError}</Text> : null}
          <Row wrap>
            {c.status === 'needs_reauth' ? <Button small kind="accent" title="Reconnect" onPress={() => setSetup(c.provider)} /> : <Button small kind="secondary" icon="sync" title="Sync now" loading={sync.isPending} onPress={() => sync.mutateAsync(c.id).then((r) => setResult({ tone: 'success', title: 'Sync finished', message: r.summary })).catch((e) => notify('Sync failed', errorText(e)))} />}
            <Button small kind="ghost" title="Disconnect" onPress={() => { setDiscRetention(c.retention); setDisc(c); }} />
          </Row>
        </Card>
      ))}
      <Row wrap>
        <Button icon="logo-google" title="Connect Gmail" onPress={() => setSetup('gmail')} />
        <Button kind="secondary" icon="logo-microsoft" title="Connect Outlook" onPress={() => setSetup('outlook')} />
      </Row>

      <Sheet visible={!!setup} onClose={() => setSetup(null)} title={setup === 'gmail' ? 'Connect Gmail' : 'Connect Outlook'}>
        <Text variant="label">Look back</Text>
        <Row wrap gap={6}>{WINDOWS.map((w) => <Chip key={w.days} label={w.label} selected={days === w.days} onPress={() => setDays(w.days)} />)}</Row>
        <Text variant="label">New imports are</Text>
        <Segmented options={[{ value: 'private', label: 'Private to me' }, { value: 'shared', label: 'Shared' }]} value={vis} onChange={setVis} />
        <Text variant="label">If I disconnect later</Text>
        <Segmented options={[{ value: 'keep_extracted', label: 'Keep imported' }, { value: 'delete_on_disconnect', label: 'Delete imported' }]} value={retention} onChange={setRetention} />
        <Text variant="caption" muted>You’ll sign in with {setup === 'gmail' ? 'Google' : 'Microsoft'} and grant read-only access. You can revoke it any time here or in your account settings.</Text>
        <Button title="Continue" kind="accent" loading={connect.isPending} onPress={start} />
      </Sheet>
      <Sheet visible={!!disc} onClose={() => setDisc(null)} title="Disconnect mailbox">
        <Text>{disc?.email}</Text>
        <Text variant="caption" muted>Access is revoked right away and stored sign-in tokens are deleted.</Text>
        <Segmented options={[{ value: 'keep_extracted', label: 'Keep imported' }, { value: 'delete_on_disconnect', label: 'Delete imported' }]} value={discRetention} onChange={setDiscRetention} />
        <Text variant="caption" muted>{discRetention === 'keep_extracted' ? 'Expenses already imported stay in your ledger.' : 'Imported email documents and their pending review items are deleted. Transactions you already approved stay.'}</Text>
        <Button title="Disconnect" kind="danger" loading={disconnect.isPending} onPress={() => {
          if (!disc) return;
          disconnect.mutateAsync({ id: disc.id, retention: discRetention }).then(() => { setDisc(null); setResult({ tone: 'info', title: 'Mailbox disconnected' }); }).catch((e) => notify('Couldn’t disconnect', errorText(e)));
        }} />
      </Sheet>
    </Screen>
  );
}

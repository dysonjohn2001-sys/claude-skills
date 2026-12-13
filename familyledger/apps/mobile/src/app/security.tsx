import * as Clipboard from 'expo-clipboard';
import { Stack, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { useLedger } from '@/data/selectors';
import { confirm, errorText, notify } from '@/lib/confirm';
import { shareFile } from '@/lib/exporter';
import { supabase } from '@/lib/supabase';
import { useApp, useLedgerMutation, useRepo } from '@/state/app';
import { useAppLock } from '@/state/lock';
import { Sheet } from '@/ui/finance';
import { Badge, Banner, Button, Card, Chip, ErrorState, Field, LoadingState, Row, Screen, SectionHeader, Text } from '@/ui/primitives';

const TIMEOUTS = [
  { s: 0, label: 'Immediately' },
  { s: 60, label: '1 minute' },
  { s: 300, label: '5 minutes' },
  { s: 900, label: '15 minutes' },
];

interface Factor {
  id: string;
  friendly_name?: string;
  status: string;
}

export default function Security() {
  const router = useRouter();
  const { mode, signOut } = useApp();
  const repo = useRepo();
  const lock = useAppLock();
  const { ledger, isLoading, error, refetch } = useLedger();
  const [factors, setFactors] = useState<Factor[] | null>(null);
  const [enroll, setEnroll] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [del, setDel] = useState(false);
  const [typed, setTyped] = useState('');
  const optIn = useLedgerMutation((r, v: boolean) => r.setPrivateTotalsOptIn(v));

  const loadFactors = async () => {
    if (mode !== 'live') return;
    const { data, error: e } = await supabase().auth.mfa.listFactors();
    if (!e) setFactors((data?.totp ?? []) as Factor[]);
  };
  useEffect(() => {
    if (mode !== 'live') return;
    let active = true;
    supabase()
      .auth.mfa.listFactors()
      .then(({ data, error: e }) => {
        if (active && !e) setFactors((data?.totp ?? []) as Factor[]);
      });
    return () => {
      active = false;
    };
  }, [mode]);

  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const me = ledger.member(ledger.snap.me.memberId);
  const verified = (factors ?? []).filter((f) => f.status === 'verified');

  const startEnroll = async () => {
    setBusy('mfa');
    try {
      const { data, error: e } = await supabase().auth.mfa.enroll({ factorType: 'totp', friendlyName: `FamilyLedger ${new Date().toISOString().slice(0, 10)}` });
      if (e) throw e;
      const raw = data.totp.qr_code;
      const svg = raw.startsWith('data:') ? decodeURIComponent(raw.slice(raw.indexOf(',') + 1)) : raw;
      setEnroll({ id: data.id, qr: svg, secret: data.totp.secret });
      setCode('');
    } catch (e) {
      notify('Couldn’t start setup', errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const verify = async () => {
    if (!enroll) return;
    setBusy('verify');
    try {
      const { error: e } = await supabase().auth.mfa.challengeAndVerify({ factorId: enroll.id, code: code.trim() });
      if (e) throw e;
      setEnroll(null);
      await loadFactors();
      notify('Two-factor authentication is on', 'You’ll enter a code from your authenticator app when you sign in.');
    } catch (e) {
      notify('Code didn’t match', errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen edges={[]}>
      <Stack.Screen options={{ title: 'Security & privacy' }} />

      <Card>
        <SectionHeader title="App lock" />
        {lock.available ? (
          <>
            <Row style={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ flex: 1 }}>Require Face ID / Touch ID / passcode to open</Text>
              <Switch value={lock.settings.enabled} accessibilityLabel="App lock" onValueChange={(enabled) => lock.setSettings({ ...lock.settings, enabled }).catch((e) => notify('Couldn’t change app lock', errorText(e)))} />
            </Row>
            {lock.settings.enabled ? (
              <>
                <Text variant="caption" muted>Lock after the app has been in the background for</Text>
                <Row wrap gap={6}>{TIMEOUTS.map((x) => <Chip key={x.s} label={x.label} selected={lock.settings.timeoutSeconds === x.s} onPress={() => lock.setSettings({ ...lock.settings, timeoutSeconds: x.s })} />)}</Row>
              </>
            ) : null}
          </>
        ) : (
          <Text muted>Biometric unlock isn’t available on this device{mode === 'demo' ? '' : ' (set up Face ID or a passcode in system Settings)'}.</Text>
        )}
      </Card>

      <Card>
        <SectionHeader title="Two-factor authentication" />
        {mode !== 'live' ? (
          <Text muted>Available when signed in to a real account.</Text>
        ) : factors === null ? (
          <LoadingState />
        ) : verified.length ? (
          <>
            <Badge label="On — authenticator app" tone="success" icon="shield-checkmark" />
            {verified.map((f) => (
              <Button key={f.id} small kind="ghost" title={`Remove ${f.friendly_name ?? 'authenticator'}`} onPress={async () => {
                if (!(await confirm('Turn off two-factor?', 'Your account will be protected by your password only.', 'Turn off', true))) return;
                const { error: e } = await supabase().auth.mfa.unenroll({ factorId: f.id });
                if (e) notify('Couldn’t remove', e.message.includes('aal2') ? 'Sign out and back in with your code first, then try again.' : e.message);
                await loadFactors();
              }} />
            ))}
          </>
        ) : (
          <>
            <Text muted>Add a one-time code from an authenticator app (1Password, Google Authenticator, Authy) when you sign in.</Text>
            <Button icon="key-outline" title="Set up authenticator" loading={busy === 'mfa'} onPress={startEnroll} />
          </>
        )}
      </Card>

      <Card>
        <SectionHeader title="Privacy" />
        <Text muted>Private transactions are visible only to you. Other members never see them — not in lists, reports, exports or Ledger AI.</Text>
        {me && me.role !== 'dependent' ? (
          <Row style={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text>Include my private spending in household totals</Text>
              <Text variant="caption" muted>Only monthly totals are shared — never merchants, amounts of individual purchases or categories.</Text>
            </View>
            <Switch value={me.contributesPrivateTotals} accessibilityLabel="Share private totals" onValueChange={(v) => optIn.mutateAsync(v).catch((e) => notify('Couldn’t save', errorText(e)))} />
          </Row>
        ) : null}
        <Text variant="caption" muted>Card numbers are never stored — only the last 4 digits. Email passwords are never requested. Receipts are stored in private, encrypted storage.</Text>
      </Card>

      <Card>
        <SectionHeader title="Your data" />
        <Button kind="secondary" icon="download-outline" title="Export my data (JSON)" loading={busy === 'export'} onPress={async () => {
          setBusy('export');
          try {
            const data = await repo.exportMyData();
            await shareFile(JSON.stringify(data, null, 2), `familyledger-export-${ledger.snap.today}.json`, 'application/json', 'public.json');
          } catch (e) {
            notify('Export failed', errorText(e));
          } finally {
            setBusy(null);
          }
        }} />
        <Button kind="ghost" icon="mail-outline" title="Manage connected mailboxes" onPress={() => router.push('/email')} />
        <Button kind="danger" icon="trash-outline" title="Delete my account" onPress={() => { setTyped(''); setDel(true); }} />
      </Card>

      <Sheet visible={!!enroll} onClose={() => setEnroll(null)} title="Set up authenticator">
        {enroll ? (
          <>
            <Text muted>Scan this code with your authenticator app, then enter the 6-digit code it shows.</Text>
            <View style={{ alignItems: 'center', backgroundColor: '#fff', padding: 12, borderRadius: 12 }}>
              <SvgXml xml={enroll.qr} width={200} height={200} accessibilityLabel="Authenticator QR code" />
            </View>
            <Text variant="caption" muted>Can’t scan? Enter this key manually:</Text>
            <Text style={{ fontFamily: 'monospace' }}>{enroll.secret}</Text>
            <Button small kind="ghost" icon="copy-outline" title="Copy key" onPress={() => Clipboard.setStringAsync(enroll.secret)} />
            <Field label="6-digit code" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" autoComplete="one-time-code" />
            <Button title="Verify and turn on" kind="accent" disabled={code.length !== 6} loading={busy === 'verify'} onPress={verify} />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={del} onClose={() => setDel(false)} title="Delete account">
        {mode === 'demo' ? <Banner tone="warning" icon="flask" title="Demo mode" message="This resets the demo household on this device instead." /> : null}
        <Text>This permanently deletes your login, your private transactions, your receipts and your email connections.{ledger.snap.me.role === 'owner' ? ' As the owner, first make another adult the owner (Family members › their profile). If you’re the only adult, the household and all its data are deleted too.' : ' Shared household data you created stays with the household.'}</Text>
        <Field label="Type DELETE to confirm" value={typed} onChangeText={setTyped} autoCapitalize="characters" />
        <Button title="Delete permanently" kind="danger" disabled={typed !== 'DELETE'} loading={busy === 'delete'} onPress={async () => {
          setBusy('delete');
          try {
            if (mode === 'demo') await repo.reset?.();
            else await repo.deleteAccount();
            setDel(false);
            await signOut();
            router.replace('/welcome');
          } catch (e) {
            notify('Couldn’t delete account', errorText(e));
          } finally {
            setBusy(null);
          }
        }} />
      </Sheet>
    </Screen>
  );
}

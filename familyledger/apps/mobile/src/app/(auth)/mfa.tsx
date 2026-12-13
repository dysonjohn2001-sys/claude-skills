import { router } from 'expo-router';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Banner, Button, Card, Field, Screen, Text } from '@/ui/primitives';

/** Second factor (TOTP) challenge after password sign-in. */
export default function Mfa() {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    setError(null);
    try {
      const { data: factors, error: fe } = await supabase().auth.mfa.listFactors();
      if (fe) throw fe;
      const factor = factors.totp.find((f) => f.status === 'verified');
      if (!factor) throw new Error('No authenticator is set up for this account.');
      const { error: e } = await supabase().auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
      if (e) throw e;
      router.replace('/');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen>
      <Text variant="display" style={{ marginTop: 24 }}>
        Two-step verification
      </Text>
      <Text muted>Enter the 6-digit code from your authenticator app.</Text>
      {error ? <Banner tone="danger" title={error} /> : null}
      <Card>
        <Field label="Code" keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} value={code} onChangeText={setCode} />
        <Button title="Verify" onPress={verify} loading={busy} disabled={code.trim().length !== 6} />
      </Card>
      <Button title="Use a different account" kind="ghost" onPress={async () => (await supabase().auth.signOut(), router.replace('/(auth)/sign-in'))} />
    </Screen>
  );
}

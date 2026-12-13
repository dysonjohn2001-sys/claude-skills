import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useApp } from '@/state/app';
import { Banner, Button, Card, Field, Screen, Text } from '@/ui/primitives';

export default function AcceptInvite() {
  const params = useLocalSearchParams<{ token?: string }>();
  const { setHousehold, session, mode } = useApp();
  const [token, setToken] = useState(params.token ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (mode !== 'live' || !session)
    return (
      <Screen>
        <Banner tone="info" title="Sign in first" message="Create an account or sign in with the email address the invitation was sent to, then open the link again." />
        <Button title="Go to sign in" onPress={() => router.replace('/welcome')} />
      </Screen>
    );
  return (
    <Screen>
      <Text variant="title">Join a household</Text>
      <Text muted>Invitations only work for the email address they were sent to ({session.user.email}).</Text>
      {error ? <Banner tone="danger" title={error} /> : null}
      <Card>
        <Field label="Invitation code" autoCapitalize="none" value={token} onChangeText={setToken} />
        <Button
          title="Accept invitation"
          loading={busy}
          disabled={token.trim().length < 16}
          onPress={async () => {
            setBusy(true);
            const { data, error: e } = await supabase().rpc('accept_invitation', { p_token: token.trim() });
            setBusy(false);
            if (e) return setError(e.message.includes('different email') ? 'This invitation was sent to a different email address.' : e.message.includes('expired') ? 'This invitation is invalid or has expired. Ask for a new one.' : e.message);
            await setHousehold(data as string);
            router.replace('/(tabs)/home');
          }}
        />
      </Card>
    </Screen>
  );
}

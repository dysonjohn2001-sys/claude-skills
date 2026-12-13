import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Banner, Button, Card, Field, Screen, Text } from '@/ui/primitives';

export default function Forgot() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  return (
    <Screen>
      <Text variant="display" style={{ marginTop: 24 }}>
        Reset password
      </Text>
      <Text muted>We’ll email you a secure link. For your privacy we show the same message whether or not the address has an account.</Text>
      {done ? <Banner tone="success" title={done} /> : null}
      <Card>
        <Field label="Email" autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} />
        <Button
          title="Send reset link"
          loading={busy}
          disabled={!/^\S+@\S+\.\S+$/.test(email)}
          onPress={async () => {
            setBusy(true);
            await supabase().auth.resetPasswordForEmail(email.trim(), { redirectTo: Linking.createURL('reset-password') });
            setBusy(false);
            setDone('If an account exists for that email, a reset link is on its way.');
          }}
        />
      </Card>
      <Button title="Back to sign in" kind="ghost" onPress={() => router.back()} />
    </Screen>
  );
}

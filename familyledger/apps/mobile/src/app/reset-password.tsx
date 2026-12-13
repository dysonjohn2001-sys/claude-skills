import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Banner, Button, Card, Field, Screen, Text } from '@/ui/primitives';

export default function ResetPassword() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (code) supabase().auth.exchangeCodeForSession(code).then(({ error: e }) => (e ? setError('This reset link has expired. Request a new one.') : setReady(true)));
  }, [code]);
  const valid = password.length >= 10 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password);
  return (
    <Screen>
      <Text variant="display" style={{ marginTop: 24 }}>
        Choose a new password
      </Text>
      {error ? <Banner tone="danger" title={error} /> : null}
      <Card>
        <Field label="New password" secureTextEntry value={password} onChangeText={setPassword} hint="10+ characters with upper, lower and a number" />
        <Button
          title="Save password"
          disabled={!ready || !valid}
          onPress={async () => {
            const { error: e } = await supabase().auth.updateUser({ password });
            if (e) setError(e.message);
            else router.replace('/');
          }}
        />
      </Card>
    </Screen>
  );
}

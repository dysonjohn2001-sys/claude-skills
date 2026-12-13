import { router } from 'expo-router';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useApp } from '@/state/app';
import { Banner, Button, Card, Field, Screen, Text } from '@/ui/primitives';

export default function CreateHousehold() {
  const { setHousehold, signOut, session } = useApp();
  const [name, setName] = useState('');
  const [yourName, setYourName] = useState((session?.user.user_metadata?.display_name as string | undefined) ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Screen>
      <Text variant="display" style={{ marginTop: 24 }}>
        Set up your household
      </Text>
      <Text muted>You’ll be the owner. Invite other adults and add children afterwards. Default categories (including kids’ and sports categories) are created for you.</Text>
      {error ? <Banner tone="danger" title={error} /> : null}
      <Card>
        <Field label="Household name" placeholder="The Smith Family" value={name} onChangeText={setName} maxLength={80} />
        <Field label="Your display name" value={yourName} onChangeText={setYourName} maxLength={60} />
        <Text variant="caption" faint>
          Currency USD · Time zone America/New_York (change later in Settings)
        </Text>
        <Button
          title="Create household"
          loading={busy}
          disabled={!name.trim()}
          onPress={async () => {
            setBusy(true);
            setError(null);
            const { data, error: e } = await supabase().rpc('create_household', { p_name: name.trim(), p_timezone: 'America/New_York', p_display_name: yourName.trim() || null });
            setBusy(false);
            if (e) return setError(e.message);
            await setHousehold(data as string);
            router.replace('/(tabs)/home');
          }}
        />
      </Card>
      <Card>
        <Text variant="heading">Invited to a household?</Text>
        <Text muted>Open the invitation link you received on this device, or paste the code below.</Text>
        <Button title="I have an invitation" kind="secondary" icon="mail-open-outline" onPress={() => router.push('/household/accept')} />
      </Card>
      <Button title="Sign out" kind="ghost" onPress={async () => (await signOut(), router.replace('/welcome'))} />
    </Screen>
  );
}

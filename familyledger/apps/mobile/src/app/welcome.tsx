import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { notify } from '@/lib/confirm';
import { liveConfigured } from '@/lib/env';
import { useApp } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { Badge, Button, Card, HeroCard, Ionicons, Row, Screen, Text, type IconName } from '@/ui/primitives';

const FEATURES: { icon: IconName; title: string; body: string }[] = [
  { icon: 'people', title: 'Built for families', body: 'Shared and private spending, kids’ categories, roles and permissions.' },
  { icon: 'scan', title: 'Scan any receipt', body: 'AI reads line items and splits one receipt across categories and people.' },
  { icon: 'mail', title: 'Email receipts, automatically', body: 'Connect Gmail or Outlook with your own permission. Promotions and unpaid bills never count.' },
  { icon: 'shield-checkmark', title: 'Private by design', body: 'Bank-grade encryption, Face ID lock, and data each person controls.' },
];

export default function Welcome() {
  const t = useTheme();
  const { enterDemo, enterLive } = useApp();
  const [busy, setBusy] = useState<'demo' | 'live' | null>(null);
  return (
    <Screen>
      <HeroCard style={{ marginTop: 24, paddingVertical: 36 }}>
        <Row gap={10}>
          <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: '#10B981', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="leaf" size={24} color="#06281D" />
          </View>
          <Text variant="title" color="#FFFFFF">
            FamilyLedger
          </Text>
        </Row>
        <Text variant="display" color="#FFFFFF">
          Every family dollar, finally clear.
        </Text>
        <Text color="#D6DEF5">See where money goes, who it was for, and what’s coming next — without spreadsheets.</Text>
      </HeroCard>
      {FEATURES.map((f) => (
        <Row key={f.title} style={{ alignItems: 'flex-start' }}>
          <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={f.icon} size={20} color={t.accent} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="heading">{f.title}</Text>
            <Text muted>{f.body}</Text>
          </View>
        </Row>
      ))}
      <Card>
        <Button
          title="Sign in or create account"
          icon="log-in-outline"
          loading={busy === 'live'}
          disabled={!liveConfigured()}
          onPress={async () => {
            setBusy('live');
            try {
              await enterLive();
              router.replace('/');
            } catch (e) {
              notify('Not available', (e as Error).message);
            } finally {
              setBusy(null);
            }
          }}
        />
        {!liveConfigured() ? (
          <Text variant="caption" faint>
            This build isn’t connected to a FamilyLedger server yet (see SETUP.md). You can explore the demo.
          </Text>
        ) : null}
        <Button
          title="Explore the demo household"
          kind="secondary"
          icon="sparkles-outline"
          loading={busy === 'demo'}
          onPress={async () => {
            setBusy('demo');
            await enterDemo();
            setBusy(null);
            router.replace('/');
          }}
        />
        <Row gap={6}>
          <Badge label="DEMO" tone="warning" icon="flask" />
          <Text variant="caption" faint style={{ flex: 1 }}>
            The demo uses fictional data stored only on this device, separate from any real account.
          </Text>
        </Row>
      </Card>
    </Screen>
  );
}

import { useRouter, type Href } from 'expo-router';
import { useApp } from '@/state/app';
import { useLedger } from '@/data/selectors';
import { Badge, Card, ListRow, Row, Screen, SectionHeader, Text, type IconName } from '@/ui/primitives';

interface Item {
  icon: IconName;
  title: string;
  subtitle?: string;
  href: Href;
  badge?: number;
}

export default function More() {
  const router = useRouter();
  const { mode } = useApp();
  const { ledger } = useLedger();
  const snap = ledger?.snap;
  const sections: { title: string; items: Item[] }[] = [
    {
      title: 'Money',
      items: [
        { icon: 'checkmark-done-outline', title: 'Approval inbox', subtitle: 'Duplicates, imports and refunds to confirm', href: '/review', badge: snap?.review.length },
        { icon: 'repeat-outline', title: 'Recurring payments', subtitle: 'Detected bills and price changes', href: '/recurring' },
        { icon: 'calendar-outline', title: 'Bill calendar', href: '/bills' },
        { icon: 'play-circle-outline', title: 'Subscriptions', href: '/subscriptions' },
        { icon: 'cash-outline', title: 'Income', href: '/income' },
        { icon: 'flag-outline', title: 'Projects & events', subtitle: 'Trips, holidays, baseball season', href: '/projects' },
        { icon: 'document-text-outline', title: 'Reports & export', subtitle: 'PDF, Excel, CSV', href: '/reports' },
        { icon: 'sparkles-outline', title: 'Ask Ledger AI', href: '/assistant' },
      ],
    },
    {
      title: 'Organize',
      items: [
        { icon: 'albums-outline', title: 'Receipt library', href: '/receipts' },
        { icon: 'pricetags-outline', title: 'Categories & rules', href: '/categories' },
        { icon: 'mail-outline', title: 'Email import', subtitle: 'Gmail and Outlook', href: '/email' },
        { icon: 'people-outline', title: 'Family members', href: '/members' },
      ],
    },
    {
      title: 'Account',
      items: [
        { icon: 'notifications-outline', title: 'Notifications', href: '/notifications', badge: snap?.notifications.filter((n) => !n.read).length },
        { icon: 'shield-checkmark-outline', title: 'Security & privacy', subtitle: 'Face ID, two-factor, data export', href: '/security' },
        { icon: 'settings-outline', title: 'Settings', href: '/settings' },
      ],
    },
  ];
  return (
    <Screen>
      <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <Text variant="title">More</Text>
        {mode === 'demo' ? <Badge label="DEMO" tone="warning" icon="flask" /> : null}
      </Row>
      {snap ? <Text muted>{snap.household.name} · signed in as {snap.me.displayName} ({snap.me.role})</Text> : null}
      {sections.map((s) => (
        <Card key={s.title} style={{ gap: 0, paddingVertical: 4 }}>
          <SectionHeader title={s.title} />
          {s.items.map((i) => (
            <ListRow key={i.title} icon={i.icon} title={i.title} subtitle={i.subtitle} right={i.badge ? <Badge label={String(i.badge)} tone="info" /> : undefined} onPress={() => router.push(i.href)} />
          ))}
        </Card>
      ))}
    </Screen>
  );
}

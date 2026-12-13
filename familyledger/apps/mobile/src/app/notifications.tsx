import { Stack, useRouter, type Href } from 'expo-router';
import { useEffect } from 'react';
import { useLedger } from '@/data/selectors';
import { useLedgerMutation } from '@/state/app';
import { useTheme } from '@/theme/ThemeContext';
import { Button, Card, EmptyState, ErrorState, Ionicons, LoadingState, Row, Screen, Text, type IconName } from '@/ui/primitives';
import { View } from 'react-native';

const ICON: Record<string, IconName> = {
  budget_alert: 'pie-chart-outline',
  bill_due: 'calendar-outline',
  bill_missed: 'alert-circle-outline',
  price_increase: 'trending-up-outline',
  review_needed: 'checkmark-done-outline',
  email_reauth: 'mail-unread-outline',
  weekly_summary: 'stats-chart-outline',
  monthly_summary: 'document-text-outline',
};

/** Only in-app routes are followed; anything else in a notification payload is ignored. */
const SAFE = /^\/(transaction\/[\w-]+|review|bills|budgets|\(tabs\)\/budgets|recurring|subscriptions|email|reports|home|\(tabs\)\/home)$/;

export default function Notifications() {
  const router = useRouter();
  const t = useTheme();
  const { ledger, isLoading, error, refetch, isRefetching } = useLedger();
  const mark = useLedgerMutation((repo, ids: string[]) => repo.markNotificationsRead(ids));
  const unread = ledger?.snap.notifications.filter((n) => !n.read).map((n) => n.id) ?? [];
  useEffect(() => {
    if (unread.length) {
      const id = setTimeout(() => mark.mutate(unread), 2500);
      return () => clearTimeout(id);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread.join(',')]);
  if (error) return <Screen edges={[]}><ErrorState error={error} onRetry={refetch} /></Screen>;
  if (isLoading || !ledger) return <Screen edges={[]}><LoadingState /></Screen>;
  const list = ledger.snap.notifications;
  return (
    <Screen edges={[]} refreshing={isRefetching} onRefresh={refetch}>
      <Stack.Screen options={{ title: 'Notifications' }} />
      {unread.length ? <Button small kind="ghost" title="Mark all read" onPress={() => mark.mutate(unread)} /> : null}
      {list.length === 0 ? <EmptyState icon="notifications-off-outline" title="No notifications" message="Budget alerts, bill reminders and summaries show up here. Choose which ones you get in Settings." /> : null}
      {list.map((n) => (
        <Card key={n.id} onPress={n.route && SAFE.test(n.route) ? () => router.push(n.route as Href) : undefined} accessibilityLabel={`${n.read ? '' : 'Unread. '}${n.title}. ${n.body ?? ''}`} style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
          <Ionicons name={ICON[n.type] ?? 'notifications-outline'} size={22} color={n.read ? t.textMuted : t.accent} />
          <View style={{ flex: 1, gap: 2 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text variant="label" style={{ flex: 1 }}>{n.title}</Text>
              {!n.read ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.accent, marginTop: 6 }} /> : null}
            </Row>
            {n.body ? <Text muted>{n.body}</Text> : null}
            <Text variant="caption" faint>{new Date(n.createdAt).toLocaleString()}</Text>
          </View>
        </Card>
      ))}
    </Screen>
  );
}

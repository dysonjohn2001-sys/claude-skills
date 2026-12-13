import type { SupabaseClient } from '@supabase/supabase-js';

export type NotificationType = 'budget_alert' | 'bill_due' | 'bill_missed' | 'price_increase' | 'weekly_summary' | 'monthly_summary' | 'review_needed' | 'email_reauth' | 'new_subscription';
const PREF_KEY: Partial<Record<NotificationType, string>> = {
  budget_alert: 'budget_alerts',
  bill_due: 'bills',
  bill_missed: 'bills',
  price_increase: 'price_increases',
  new_subscription: 'price_increases',
  weekly_summary: 'weekly_summary',
  monthly_summary: 'monthly_summary',
};

/**
 * Create in-app notifications for the given users (respecting each user's notification settings)
 * and deliver them through Expo push when the user registered a device. Push payloads carry
 * the title/body only — no transaction ids or card data.
 */
export async function notify(admin: SupabaseClient, userIds: string[], n: { householdId: string; type: NotificationType; title: string; body: string; data?: Record<string, unknown> }) {
  if (!userIds.length) return 0;
  const { data: prefs } = await admin.from('user_preferences').select('user_id, notification_settings').in('user_id', userIds);
  const key = PREF_KEY[n.type];
  const allowed = userIds.filter((u) => {
    if (!key) return true;
    const s = (prefs ?? []).find((p: { user_id: string }) => p.user_id === u)?.notification_settings as Record<string, boolean> | undefined;
    return s?.[key] ?? !['weekly_summary'].includes(n.type);
  });
  if (!allowed.length) return 0;
  await admin.from('notifications').insert(allowed.map((u) => ({ household_id: n.householdId, user_id: u, type: n.type, title: n.title, body: n.body, data: n.data ?? {} })));
  const { data: tokens } = await admin.from('push_tokens').select('token').in('user_id', allowed);
  const messages = (tokens ?? []).map((t: { token: string }) => ({ to: t.token, title: n.title, body: n.body, sound: 'default', data: { route: n.data?.route ?? '/notifications' } }));
  for (let i = 0; i < messages.length; i += 100) {
    const res = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(messages.slice(i, i + 100)) }).catch(() => null);
    if (res && res.ok) {
      const body = (await res.json().catch(() => null)) as { data?: { status: string; details?: { error?: string } }[] } | null;
      // Remove tokens for uninstalled apps.
      const dead = (body?.data ?? []).map((r, j) => (r.details?.error === 'DeviceNotRegistered' ? messages[i + j]!.to : null)).filter(Boolean);
      if (dead.length) await admin.from('push_tokens').delete().in('token', dead as string[]);
    }
  }
  return allowed.length;
}

/** Adults and managers (people with a login) of a household. */
export async function householdAdults(admin: SupabaseClient, householdId: string, roles = ['owner', 'admin', 'adult']): Promise<string[]> {
  const { data } = await admin.from('household_members').select('user_id').eq('household_id', householdId).eq('status', 'active').in('role', roles).not('user_id', 'is', null);
  return (data ?? []).map((m: { user_id: string }) => m.user_id);
}

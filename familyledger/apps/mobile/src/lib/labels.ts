import type { RecurringRow } from '@/data/types';

export const FREQ_LABEL: Record<RecurringRow['frequency'], string> = { weekly: 'Weekly', biweekly: 'Every 2 weeks', monthly: 'Monthly', quarterly: 'Quarterly', semiannual: 'Twice a year', annual: 'Yearly' };

/** Notification preference keys — must match PREF_KEY in supabase/functions/_shared/notify.ts. */
export const NOTIFICATION_PREFS: { key: string; label: string; hint: string }[] = [
  { key: 'budget_alerts', label: 'Budget alerts', hint: 'At 50%, 75%, 90%, 100% and when over' },
  { key: 'bills', label: 'Bill reminders', hint: '3 days before, on the due date, and if a payment wasn’t seen' },
  { key: 'price_increases', label: 'Price increases & new subscriptions', hint: 'When a recurring charge goes up' },
  { key: 'weekly_summary', label: 'Weekly summary', hint: 'Mondays' },
  { key: 'monthly_summary', label: 'Monthly summary', hint: 'On the 1st' },
];

/** Server default: everything on except the weekly summary. */
export const prefOn = (settings: Record<string, boolean>, key: string) => settings[key] ?? key !== 'weekly_summary';

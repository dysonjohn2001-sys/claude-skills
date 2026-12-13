import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { supabase } from './supabase';

/** Explicit opt-in from Settings. Registers this device's Expo push token for the signed-in user. */
export async function enablePush(): Promise<{ ok: boolean; message: string }> {
  if (Platform.OS === 'web') return { ok: false, message: 'Push notifications are available on iPhone, iPad and Android.' };
  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== 'granted') return { ok: false, message: 'Notifications are turned off for FamilyLedger in system Settings.' };
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
  if (!projectId) return { ok: false, message: 'Push requires an EAS project ID (see DEPLOYMENT.md). In-app notifications still work.' };
  const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  const { data: auth } = await supabase().auth.getUser();
  if (!auth.user) return { ok: false, message: 'Sign in first.' };
  const { error } = await supabase().from('push_tokens').upsert({ token, user_id: auth.user.id, platform: Platform.OS === 'ios' ? 'ios' : 'android', updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: error.message };
  return { ok: true, message: 'Push notifications are on for this device.' };
}

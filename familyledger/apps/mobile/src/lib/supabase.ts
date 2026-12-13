import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { env, liveConfigured } from './env';

/**
 * Session tokens live in the iOS Keychain / Android Keystore via SecureStore. SecureStore values are size-limited,
 * so long sessions are split into chunks. (Web builds are for development only and fall back to localStorage.)
 */
const CHUNK = 1800;
const secureStorage = {
  async getItem(key: string) {
    if (Platform.OS === 'web') return globalThis.localStorage?.getItem(key) ?? null;
    const count = Number(await SecureStore.getItemAsync(`${key}.n`));
    if (!count) return null;
    let out = '';
    for (let i = 0; i < count; i++) out += (await SecureStore.getItemAsync(`${key}.${i}`)) ?? '';
    return out;
  },
  async setItem(key: string, value: string) {
    if (Platform.OS === 'web') return globalThis.localStorage?.setItem(key, value);
    const parts = Math.ceil(value.length / CHUNK);
    for (let i = 0; i < parts; i++) await SecureStore.setItemAsync(`${key}.${i}`, value.slice(i * CHUNK, (i + 1) * CHUNK));
    await SecureStore.setItemAsync(`${key}.n`, String(parts));
  },
  async removeItem(key: string) {
    if (Platform.OS === 'web') return globalThis.localStorage?.removeItem(key);
    const count = Number(await SecureStore.getItemAsync(`${key}.n`));
    for (let i = 0; i < count; i++) await SecureStore.deleteItemAsync(`${key}.${i}`);
    await SecureStore.deleteItemAsync(`${key}.n`);
  },
};

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient {
  if (!liveConfigured()) throw new Error('Supabase is not configured. Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY.');
  client ??= createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: { storage: secureStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false, flowType: 'pkce' },
  });
  return client;
}

/** Call an Edge Function with the user's session; errors carry the server's message (never secrets). */
export async function callFunction<T>(name: string, body: unknown): Promise<T> {
  const { data, error } = await supabase().functions.invoke(name, { body: body as Record<string, unknown> });
  if (error) {
    let message = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx) message = ((await ctx.json()) as { error?: string }).error ?? message;
    } catch {
      /* keep generic message */
    }
    throw new Error(message);
  }
  return data as T;
}

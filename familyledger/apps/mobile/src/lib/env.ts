/**
 * Public configuration only. The Supabase anon key is designed to be public (RLS protects data).
 * Service-role keys, AI keys and OAuth client secrets live exclusively in Edge Function secrets.
 */
export const env = {
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
};
export const liveConfigured = () => !!(env.supabaseUrl && env.supabaseAnonKey);

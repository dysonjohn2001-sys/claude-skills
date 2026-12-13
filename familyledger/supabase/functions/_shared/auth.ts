import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { env } from './env.ts';
import { HttpError } from './http.ts';

/** Client that acts as the calling user, so every query is subject to RLS. */
export function userClient(req: Request): SupabaseClient {
  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) throw new HttpError(401, 'Missing bearer token', 'unauthorized');
  return createClient(env.supabaseUrl(), env.anonKey(), {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Service-role client. Only used for writes the user is already authorized for, after explicit checks. */
export function adminClient(): SupabaseClient {
  return createClient(env.supabaseUrl(), env.serviceRoleKey(), { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function requireUser(req: Request): Promise<{ user: User; db: SupabaseClient }> {
  const db = userClient(req);
  const { data, error } = await db.auth.getUser();
  if (error || !data.user) throw new HttpError(401, 'Invalid session', 'unauthorized');
  return { user: data.user, db };
}

export async function requireMember(db: SupabaseClient, householdId: string, roles: string[] = ['owner', 'admin', 'adult']) {
  const { data, error } = await db.rpc('household_role', { hid: householdId });
  if (error || !data || !roles.includes(data as string)) throw new HttpError(403, 'Not allowed for this household', 'forbidden');
  return data as string;
}

export async function rateLimit(key: string, max: number, windowSeconds: number) {
  const { data, error } = await adminClient().schema('private').rpc('check_rate_limit', { p_key: key, p_max: max, p_window_seconds: windowSeconds });
  if (error) throw error;
  if (!data) throw new HttpError(429, 'Too many requests, please slow down', 'rate_limited');
}

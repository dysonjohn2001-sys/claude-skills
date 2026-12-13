export const env = {
  supabaseUrl: () => required('SUPABASE_URL'),
  anonKey: () => required('SUPABASE_ANON_KEY'),
  serviceRoleKey: () => required('SUPABASE_SERVICE_ROLE_KEY'),
  anthropicKey: () => Deno.env.get('ANTHROPIC_API_KEY') || null,
  anthropicModel: () => Deno.env.get('ANTHROPIC_MODEL') || 'claude-opus-5-5',
  tokenKey: () => required('TOKEN_ENCRYPTION_KEY'), // base64 32 bytes
  cronSecret: () => Deno.env.get('CRON_SECRET') || null,
  google: () => ({ clientId: Deno.env.get('GOOGLE_CLIENT_ID') || undefined, clientSecret: Deno.env.get('GOOGLE_CLIENT_SECRET') || undefined }),
  microsoft: () => ({ clientId: Deno.env.get('MICROSOFT_CLIENT_ID'), clientSecret: Deno.env.get('MICROSOFT_CLIENT_SECRET'), tenant: Deno.env.get('MICROSOFT_TENANT') ?? 'common' }),
  oauthRedirect: () => required('OAUTH_REDIRECT_URL'), // https://<project>.functions.supabase.co/email-oauth/callback
  appRedirect: () => Deno.env.get('APP_REDIRECT_URL') ?? 'familyledger://email-connected',
};
function required(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

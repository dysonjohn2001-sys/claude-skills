import { env } from './env.ts';
import { HttpError } from './http.ts';

/** Constant-time check of the scheduler's shared secret (sent as x-cron-secret by pg_cron/pg_net). */
export function isCron(req: Request): boolean {
  const got = req.headers.get('x-cron-secret');
  if (!got) return false;
  const want = env.cronSecret();
  if (!want) throw new HttpError(503, 'CRON_SECRET is not configured', 'not_configured');
  const a = new TextEncoder().encode(got);
  const b = new TextEncoder().encode(want);
  if (a.length !== b.length) throw new HttpError(401, 'Bad scheduler secret', 'unauthorized');
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  if (diff !== 0) throw new HttpError(401, 'Bad scheduler secret', 'unauthorized');
  return true;
}

#!/usr/bin/env node
// Runs Edge Function integration tests against a fresh local database through PostgREST.
// Needs: local PostgreSQL (DATABASE_ADMIN_URL), POSTGREST_BIN (PostgREST >= 12) and DENO_BIN (or deno on PATH).
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const admin = process.env.DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@127.0.0.1:5432/postgres';
const dbUrl = admin.replace(/\/[^/]*$/, '/familyledger_test');
const postgrest = process.env.POSTGREST_BIN ?? 'postgrest';
const deno = process.env.DENO_BIN ?? 'deno';
const jwtSecret = 'local-integration-secret-at-least-32-characters';

const reset = spawnSync('node', [join(here, 'run-db-tests.mjs'), '--reset-only'], { stdio: 'inherit' });
if (reset.status !== 0) process.exit(reset.status ?? 1);

const pr = spawn(postgrest, [], {
  env: { ...process.env, PGRST_DB_URI: dbUrl, PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: jwtSecret, PGRST_SERVER_PORT: '3999', PGRST_DB_POOL: '5' },
  stdio: ['ignore', 'ignore', 'inherit'],
});
// supabase-js talks to /rest/v1; strip the prefix in a tiny proxy.
const proxy = http.createServer((req, res) => {
  const p = http.request({ host: '127.0.0.1', port: 3999, path: req.url.replace(/^\/rest\/v1/, ''), method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  p.on('error', () => res.writeHead(502).end());
  req.pipe(p);
});
proxy.listen(3998);
for (let i = 0; i < 50; i++) {
  const ok = await fetch('http://127.0.0.1:3999/').then((r) => r.ok).catch(() => false);
  if (ok) break;
  await new Promise((r) => setTimeout(r, 200));
}
const key = Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64');
const t = spawn(deno, ['test', '--allow-env', '--allow-net', join(here, '../functions/tests/integration.test.ts')], {
  stdio: 'inherit',
  cwd: join(here, '../functions'),
  env: { ...process.env, SUPABASE_URL: 'http://127.0.0.1:3998', SUPABASE_ANON_KEY: 'unused', SUPABASE_SERVICE_ROLE_KEY: 'unused', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', JWT_SECRET: jwtSecret, TOKEN_ENCRYPTION_KEY: key, ANTHROPIC_API_KEY: '' /* force the labelled simulated extractor */ },
});
const code = await new Promise((r) => t.on('exit', r)); // async: the proxy above must keep serving
pr.kill();
proxy.close();
process.exit(code ?? 1);

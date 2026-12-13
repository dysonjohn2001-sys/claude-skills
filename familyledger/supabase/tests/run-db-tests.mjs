#!/usr/bin/env node
// Rebuilds a scratch database from migrations + seed and runs the RLS/parity test suite.
// Requires a local PostgreSQL 15+ (DATABASE_ADMIN_URL, default postgres://postgres:postgres@127.0.0.1:5432/postgres).
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));
const supa = join(here, '..');
const admin = process.env.DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@127.0.0.1:5432/postgres';
const dbName = process.env.TEST_DB_NAME ?? 'familyledger_test';
const testUrl = admin.replace(/\/[^/]*$/, `/${dbName}`);

const c = new pg.Client({ connectionString: admin });
await c.connect();
await c.query(`drop database if exists ${dbName} with (force)`);
await c.query(`create database ${dbName}`);
await c.end();

const db = new pg.Client({ connectionString: testUrl });
await db.connect();
const run = async (label, sql) => {
  try {
    await db.query(sql);
  } catch (e) {
    console.error(`✗ ${label}: ${e.message}${e.position ? ` (at char ${e.position})` : ''}`);
    process.exit(1);
  }
  console.log(`✓ ${label}`);
};
await run('local Supabase stubs', readFileSync(join(here, 'local-supabase-stubs.sql'), 'utf8'));
for (const f of readdirSync(join(supa, 'migrations')).sort()) await run(f, readFileSync(join(supa, 'migrations', f), 'utf8'));
await run('seed.sql', readFileSync(join(supa, 'seed.sql'), 'utf8'));
await db.end();

if (process.argv.includes('--reset-only')) process.exit(0);
const r = spawnSync('npx', ['tsx', '--test', join(here, 'db.test.ts')], { stdio: 'inherit', env: { ...process.env, TEST_DATABASE_URL: testUrl } });
process.exit(r.status ?? 1);

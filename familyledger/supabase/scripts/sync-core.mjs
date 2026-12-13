// Copies packages/core/src into supabase/functions/_shared/core with Deno-style import
// specifiers ('./money' -> './money.ts'). Edge Functions are bundled from supabase/functions,
// so they get a copy of the exact engine the app and tests use.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '../../packages/core/src');
const dest = join(here, '../functions/_shared/core');
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
for (const f of readdirSync(src).filter((x) => x.endsWith('.ts'))) {
  const code = readFileSync(join(src, f), 'utf8').replace(/from '(\.\/[\w-]+)'/g, "from '$1.ts'");
  writeFileSync(join(dest, f), `// GENERATED from packages/core/src/${f} by supabase/scripts/sync-core.mjs — do not edit.\n${code}`);
}
console.log('synced core ->', dest);

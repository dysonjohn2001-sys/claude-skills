#!/usr/bin/env node
// Makes an `expo export --platform web` build runnable from any folder (not just a domain root),
// e.g. a file share, a static host subfolder or an embedded preview page.
//   node scripts/portable-web.mjs dist [--inline-fonts]
// - rewrites absolute "/_expo/…" and "/assets/…" URLs to relative ones
// - adds a tiny boot script that pins <base> to the folder the page was loaded from and starts the
//   router at "/" (Expo Router reads location.pathname, which would otherwise be the folder path)
// - renames the "_expo" and "__node_modules" folders (some hosts reserve names starting with "_")
// - --inline-fonts embeds .ttf files as data: URIs, for hosts whose sandbox blocks font requests
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const inlineFonts = process.argv.includes('--inline-fonts');
if (!dir) {
  console.error('usage: node scripts/portable-web.mjs <export-dir>');
  process.exit(1);
}

const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const rewrite = (s) =>
  s
    .replaceAll('"/_expo/', '"expo-static/')
    .replaceAll("'/_expo/", "'expo-static/")
    .replaceAll('"_expo/', '"expo-static/')
    .replaceAll('"/assets/', '"assets/')
    .replaceAll("'/assets/", "'assets/")
    .replaceAll('assets/__node_modules/', 'assets/npm/')
    .replaceAll('"/favicon.ico"', '"favicon.ico"');

if (existsSync(join(dir, '_expo'))) renameSync(join(dir, '_expo'), join(dir, 'expo-static'));
if (existsSync(join(dir, 'assets', '__node_modules'))) renameSync(join(dir, 'assets', '__node_modules'), join(dir, 'assets', 'npm'));

const fonts = inlineFonts ? walk(dir).filter((f) => f.endsWith('.ttf')) : [];
const inlineFontRefs = (s) =>
  fonts.reduce((acc, f) => {
    const rel = f.slice(dir.replace(/\/$/, '').length + 1).replaceAll('\\', '/');
    return acc.replaceAll(`"${rel}"`, `"data:font/ttf;base64,${readFileSync(f).toString('base64')}"`);
  }, s);

let files = 0;
for (const f of walk(dir).filter((f) => f.endsWith('.js') || f.endsWith('.html'))) {
  const before = readFileSync(f, 'utf8');
  let after = inlineFontRefs(rewrite(before));
  if (f.endsWith('index.html') && !after.includes('data-portable-boot')) {
    const boot = `<script data-portable-boot>(function(){var u=location.href.split('#')[0].split('?')[0];var b=document.createElement('base');b.href=u.slice(0,u.lastIndexOf('/')+1);document.head.prepend(b);try{history.replaceState(null,'','/'+location.hash)}catch(e){}})();</script>`;
    after = after.replace('<head>', `<head>${boot}`);
  }
  if (after !== before) {
    writeFileSync(f, after);
    files++;
  }
}
console.log(`portable-web: rewrote ${files} files in ${dir}`);

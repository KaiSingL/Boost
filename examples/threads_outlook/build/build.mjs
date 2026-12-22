#!/usr/bin/env node
/**
 * Reproducible build for the Boost port of "Working with Threads"
 * (threads-outlook v1.7.3, MIT — https://github.com/derekloomo/threads-outlook).
 *
 *   node build.mjs
 *
 * Steps:
 *   1. download the upstream v1.7.3 sources into ./.src (cached; delete to re-fetch)
 *   2. apply the Boost patch hunks from patches.json
 *   3. concatenate in the original DAG order with the Boost modules
 *      (header, store-cache, watchdog, settings panel), wrapping every
 *      module in try/catch (module isolation; failures go to window.__tcoDiag)
 *   4. write ../script.js and ../script.css
 *
 * To sync with a newer upstream release: bump UPSTREAM_REF, re-derive
 * patches.json against the new sources (the patch hunks are small and
 * documented), delete ./.src and run again.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..');
const SRC_DIR = join(HERE, '.src');
const MODULES = join(HERE, 'modules');
const UPSTREAM_REF = 'v1.7.3';
const UPSTREAM = `https://raw.githubusercontent.com/derekloomo/threads-outlook/${UPSTREAM_REF}/`;

// Original DAG order (threads-outlook manifest content_scripts[1].js)
const ORDER = [
  'app/net-tap.js', 'app/preload.js',
  'app/config.js', 'app/schema.js',
  'app/extractors/relay-parser.js', 'app/core/icons.js', 'app/core/dom.js',
  'app/core/store.js', 'app/core/view-registry.js',
  'app/extractors/dom-utils.js', 'app/extractors/feed-adapter.js',
  'app/extractors/dm-adapter.js', 'app/extractors/index.js',
  'app/nav/registry.js', 'app/views/video-mirror.js', 'app/views/chrome-view.js',
  'app/views/nav-view.js', 'app/views/feed-view.js', 'app/views/dm-view.js',
  'app/views/sidebar-view.js', 'app/views/contacts-view.js', 'app/views/shell.js',
  'app/runtime.js',
];

const PATCHES = JSON.parse(readFileSync(join(HERE, 'patches.json'), 'utf8'));

async function ensureSources() {
  mkdirSync(SRC_DIR, { recursive: true });
  for (const f of [...ORDER, 'app/styles.css']) {
    const out = join(SRC_DIR, f.replace(/\//g, '__'));
    if (existsSync(out)) continue;
    const res = await fetch(UPSTREAM + f);
    if (!res.ok) throw new Error(`download ${f}: HTTP ${res.status}`);
    writeFileSync(out, await res.text());
    process.stdout.write('.');
  }
  process.stdout.write('\n');
}

function readSource(f) {
  let code = readFileSync(join(SRC_DIR, f.replace(/\//g, '__')), 'utf8');
  for (const p of PATCHES) {
    if (p.file !== f) continue;
    if (!code.includes(p.old)) throw new Error('patch did not match: ' + f);
    code = code.replace(p.old, p.new);
  }
  return code;
}

function wrapModule(name, code) {
  const bare = code.replace(/^\s*(\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*/, '');
  if (!bare.startsWith('(() =>')) throw new Error('expected IIFE module: ' + name);
  return '/* ===== ' + name + ' ===== */\n' +
    'try {\n' + code + '\n} catch (__tcoModErr) {\n' +
    '  try { window.__tcoDiag && window.__tcoDiag.report(' + JSON.stringify(name) + ', __tcoModErr); } catch (__tcoE) {}\n' +
    '}\n\n';
}

async function main() {
  await ensureSources();

  let js = '/* Boost-module-isolation: each module below is wrapped in try/catch; failures go to window.__tcoDiag. */\n';
  js += readFileSync(join(MODULES, 'header.js'), 'utf8') + '\n';

  for (const f of ORDER) {
    if (f === 'app/runtime.js') {
      js += wrapModule('boost/store-cache', readFileSync(join(MODULES, 'cache.js'), 'utf8'));
    }
    js += wrapModule(f, readSource(f));
  }
  js += wrapModule('boost/watchdog', readFileSync(join(MODULES, 'watch.js'), 'utf8'));
  js += wrapModule('boost/settings-panel', readFileSync(join(MODULES, 'panel.js'), 'utf8'));
  writeFileSync(join(OUT, 'script.js'), js);

  let css = '/* Working with Threads — Boost build (threads-outlook ' + UPSTREAM_REF + ' styles) */\n';
  css += readFileSync(join(SRC_DIR, 'app__styles.css'), 'utf8') + '\n\n';
  css += readFileSync(join(MODULES, 'panel.css'), 'utf8');
  writeFileSync(join(OUT, 'script.css'), css);

  console.log('script.js:', (js.length / 1024).toFixed(1) + ' KB');
  console.log('script.css:', (css.length / 1024).toFixed(1) + ' KB');
}

main().catch((err) => { console.error(err); process.exit(1); });

#!/usr/bin/env node
/**
 * Proves a refactor or a cutover changed nothing a visitor sees.
 *
 *   node scripts/cutover-diff.mjs capture <dir>
 *       copy the last build's out/ to <dir>, with its build id
 *   node scripts/cutover-diff.mjs compare <dirA> <dirB> --routes /faq,/terms [--markup]
 *       compare two captures, page by page
 *   node scripts/cutover-diff.mjs wave <n> [--port 4546]
 *       build wave <n>'s pages from code, then from the CMS, and compare
 *       byte for byte (spec, "Cutover", step 4)
 *
 * Byte mode compares each route's HTML and its RSC payload after replacing
 * each side's build id. Markup mode is for refactors, where component code
 * changes on purpose: it compares HTML only, without Next's scripts, script
 * preloads and React's text separators — so it still catches any change to
 * text, attributes, links or JSON-LD.
 *
 * A build id is replaced in both the raw form and the form Next's
 * output:export prefetch encoding writes into the doctype comment, where
 * every '-' becomes '_' so the id can't break the HTML comment — otherwise a
 * build id that happens to contain a hyphen leaves that one comment
 * unneutralised and shows up as a false difference.
 */

import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
import { defaultPages } from './stub-cms.mjs';

const WEBSITE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_ID_TOKEN = '__BUILD_ID__';

export function routeFiles(route) {
  const base = route === '/' ? 'index' : route.slice(1);
  return [`${base}.html`, `${base}.txt`];
}

export function normalizeMarkup(html) {
  return html
    .replace(/<script\b(?![^>]*application\/ld\+json)[^>]*>[\s\S]*?<\/script>/g, '')
    .replace(/<link\b[^>]*\bas="script"[^>]*>/g, '')
    .replace(/<!-- -->/g, '');
}

function firstDifference(x, y) {
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i += 1;
  const from = Math.max(0, i - 40);
  return `at character ${i}: …${x.slice(from, i + 60)}… vs …${y.slice(from, i + 60)}…`;
}

function buildIdForms(id) {
  const escaped = id.replace(/-/g, '_');
  return escaped === id ? [id] : [id, escaped];
}

export function compareDirs({ a, b, routes, markup = false }) {
  const idA = readFileSync(join(a, 'BUILD_ID'), 'utf8').trim();
  const idB = readFileSync(join(b, 'BUILD_ID'), 'utf8').trim();
  const formsA = buildIdForms(idA);
  const formsB = buildIdForms(idB);
  const diffs = [];
  for (const route of routes) {
    for (const file of routeFiles(route)) {
      if (markup && file.endsWith('.txt')) continue;
      const pa = join(a, file);
      const pb = join(b, file);
      const inA = existsSync(pa);
      const inB = existsSync(pb);
      if (!inA && !inB) continue;
      if (inA !== inB) {
        diffs.push({ file, reason: `only in the ${inA ? 'first' : 'second'} build` });
        continue;
      }
      let x = readFileSync(pa, 'utf8');
      for (const form of formsA) x = x.replaceAll(form, BUILD_ID_TOKEN);
      let y = readFileSync(pb, 'utf8');
      for (const form of formsB) y = y.replaceAll(form, BUILD_ID_TOKEN);
      if (markup) {
        x = normalizeMarkup(x);
        y = normalizeMarkup(y);
      }
      if (x !== y) diffs.push({ file, reason: firstDifference(x, y) });
    }
  }
  return diffs;
}

export function capture(dir, websiteDir = WEBSITE_DIR) {
  rmSync(dir, { recursive: true, force: true });
  cpSync(join(websiteDir, 'out'), dir, { recursive: true });
  writeFileSync(join(dir, 'BUILD_ID'), readFileSync(join(websiteDir, '.next', 'BUILD_ID'), 'utf8'));
  return dir;
}

function build(env) {
  const r = spawnSync('npm', ['run', 'build'], { cwd: WEBSITE_DIR, env: { ...process.env, ...env }, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`npm run build failed with ${r.status}`);
}

async function waitForStub(port) {
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/pages`, { headers: { 'x-cms-build-token': 'stub' } });
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`the stub CMS did not come up on port ${port}`);
}

async function runWave(wave, port) {
  const routes = SITE_ROUTES.filter((r) => r.wave === wave && r.route.startsWith('/')).map((r) => r.route);
  const work = mkdtempSync(join(tmpdir(), `cutover-wave-${wave}-`));
  const pagesFile = join(work, 'pages.json');
  writeFileSync(pagesFile, JSON.stringify(defaultPages().filter((p) => routes.includes(p.route))));
  const missing = routes.filter((r) => !JSON.parse(readFileSync(pagesFile, 'utf8')).some((p) => p.route === r));
  if (missing.length) throw new Error(`no code content (or no schema) for: ${missing.join(', ')}`);

  const stub = spawn(process.execPath, [join(WEBSITE_DIR, 'scripts', 'stub-cms.mjs')], {
    env: { ...process.env, STUB_CMS_PORT: String(port), STUB_CMS_PAGES: pagesFile },
    stdio: 'inherit',
  });
  try {
    await waitForStub(port);
    const env = { CMS_BUILD_URL: `http://127.0.0.1:${port}`, CMS_BUILD_TOKEN: 'stub', CMS_MODE: 'live', SITE_PREVIEW: '' };
    const as = (source) => JSON.stringify(Object.fromEntries(routes.map((r) => [r, source])));
    build({ ...env, CMS_ROUTE_SOURCE: as('code') });
    const a = capture(join(work, 'code'));
    build({ ...env, CMS_ROUTE_SOURCE: as('cms') });
    const b = capture(join(work, 'cms'));
    return { routes, diffs: compareDirs({ a, b, routes }) };
  } finally {
    stub.kill();
  }
}

function report(diffs, label) {
  if (diffs.length === 0) {
    console.log(`[cutover-diff] ${label}: no differences`);
    return 0;
  }
  console.error(`[cutover-diff] ${label}: ${diffs.length} difference(s)`);
  for (const d of diffs) console.error(`  - ${d.file}: ${d.reason}`);
  return 1;
}

async function main(argv) {
  const [command, ...rest] = argv;
  const flag = (name) => {
    const i = rest.indexOf(name);
    return i === -1 ? undefined : rest[i + 1];
  };
  if (command === 'capture') {
    console.log(`[cutover-diff] captured ${capture(rest[0])}`);
    return 0;
  }
  if (command === 'compare') {
    const routes = (flag('--routes') || '').split(',').filter(Boolean);
    if (routes.length === 0) throw new Error('--routes is required');
    return report(compareDirs({ a: rest[0], b: rest[1], routes, markup: rest.includes('--markup') }), routes.join(', '));
  }
  if (command === 'wave') {
    const { routes, diffs } = await runWave(Number(rest[0]), Number(flag('--port') || 4546));
    return report(diffs, `wave ${rest[0]} (${routes.join(', ')})`);
  }
  throw new Error('usage: cutover-diff.mjs capture <dir> | compare <a> <b> --routes /x,/y [--markup] | wave <n> [--port 4546]');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code)).catch((err) => {
    console.error(`[cutover-diff] ${err.message}`);
    process.exit(1);
  });
}

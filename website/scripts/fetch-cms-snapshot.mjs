#!/usr/bin/env node
/**
 * prebuild / predev: fetch every page's SEO and content from the CMS once,
 * check it with the same rules the server enforces, and write
 * website/.cms/pages.json for the build to read from disk.
 *
 * Why a separate step instead of fetching inside Next: a fetch in a Server
 * Component is patched by Next (static bailout under output:'export', and a
 * Data Cache that persists between builds on the VPS). A plain Node script
 * before `next build` is invisible to both, runs once rather than per worker,
 * and — unlike the Next bundle — can import server/src/cms/pure/ directly,
 * so the rules here are the server's rules, not a copy.
 *
 * CMS_MODE=preview (set by the site-build runner for preview builds) fetches
 * drafts instead of live content. In preview, editorial policy is reported as
 * warnings so an editor can see a draft that approve would still refuse;
 * shape, completeness, schema versions and code integrity block in both modes.
 *
 * Every failure deletes the snapshot before throwing. A stale snapshot left
 * behind would let a failed fetch ship the previous run's content silently.
 */

import { mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { SITE_ROUTES, routeEntry } from '../../server/src/cms/pure/siteRoutes.js';
import { SCHEMAS } from '../../server/src/cms/pure/schemas/index.js';
import { checkPage } from '../../server/src/cms/pure/pageCheck.js';
import { integrityProblems } from '../lib/integrity.js';

const WEBSITE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_SNAPSHOT_PATH = join(WEBSITE_DIR, '.cms', 'pages.json');
export const MODES = ['live', 'preview'];
const TIMEOUT_MS = 30_000;

const same = (a, b) => a.rule === b.rule && a.field === b.field && a.message === b.message;

export function validatePages(pages, { mode = 'live', schemas = SCHEMAS, integrity = integrityProblems } = {}) {
  if (!Array.isArray(pages)) return { problems: ['the CMS feed did not return a pages array'], warnings: [], kept: [] };

  const problems = [];
  const warnings = [];
  const kept = [];
  for (const p of pages) {
    if (!routeEntry(p?.route)) {
      console.warn(`[cms] ignoring a page for unknown route "${p?.route}"`);
      continue;
    }
    const content = p.content ?? null;
    const schema = content !== null && Object.hasOwn(schemas, p.schemaKey) ? schemas[p.schemaKey] : null;
    const version = p.schemaVersion ?? 0;

    if (schema && version !== schema.version) {
      problems.push(`${p.route}: content is at schema version ${version} but the "${p.schemaKey}" schema is at ${schema.version} — run server/src/scripts/migrate-site-content.js`);
    } else {
      const args = { route: p.route, schema, seo: p.seo ?? null, content, live: content };
      const hard = checkPage({ ...args, level: 'complete' }).errors;
      const soft = checkPage({ ...args, level: 'policy' }).errors.filter((e) => !hard.some((h) => same(h, e)));
      for (const e of hard) problems.push(`${p.route}: ${e.message}`);
      for (const e of soft) (mode === 'live' ? problems : warnings).push(`${p.route}: ${e.message}`);
      if (content !== null) {
        for (const message of integrity({ route: p.route, schemaKey: p.schemaKey, content })) problems.push(`${p.route}: ${message}`);
      }
    }

    kept.push({
      route: p.route,
      schemaKey: p.schemaKey ?? '',
      schemaVersion: version,
      seo: p.seo ?? null,
      content,
      lastAppliedAt: p.lastAppliedAt ?? null,
    });
  }

  for (const r of SITE_ROUTES) {
    if (r.contentSource === 'cms' && !kept.some((k) => k.route === r.route && k.content)) {
      problems.push(`${r.route}: served from the CMS, but the CMS has no content for it`);
    }
  }
  return { problems, warnings, kept };
}

export async function fetchSnapshot({
  url = process.env.CMS_BUILD_URL,
  token = process.env.CMS_BUILD_TOKEN,
  out = process.env.CMS_SNAPSHOT_PATH || DEFAULT_SNAPSHOT_PATH,
  fetchImpl = fetch,
  mode = process.env.CMS_MODE || 'live',
  schemas = SCHEMAS,
  integrity = integrityProblems,
} = {}) {
  await rm(out, { force: true });
  if (!MODES.includes(mode)) throw new Error(`CMS_MODE must be "live" or "preview", not "${mode}"`);
  if (!url || !token) throw new Error('CMS_BUILD_URL and CMS_BUILD_TOKEN must be set to build the site');

  const query = mode === 'preview' ? '?mode=preview' : '';
  const res = await fetchImpl(`${url.replace(/\/$/, '')}/pages${query}`, {
    headers: { 'x-cms-build-token': token },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`CMS page fetch failed: ${res.status} ${res.statusText}`);

  const { pages } = await res.json();
  const { problems, warnings, kept } = validatePages(pages, { mode, schemas, integrity });
  if (warnings.length) console.warn(`[cms] preview — not blocking, but approve would refuse:\n  - ${warnings.join('\n  - ')}`);
  if (problems.length) throw new Error(`CMS pages failed validation:\n  - ${problems.join('\n  - ')}`);

  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify({ fetchedAt: new Date().toISOString(), mode, routes: SITE_ROUTES, pages: kept }, null, 2));
  return { out, count: kept.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  fetchSnapshot()
    .then(({ out, count }) => console.log(`[cms] snapshot: ${count} page(s) → ${out}`))
    .catch((err) => {
      console.error(`[cms] ${err.message}`);
      process.exit(1);
    });
}

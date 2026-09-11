#!/usr/bin/env node
/**
 * prebuild / predev: fetch every page's live SEO (and, from Plan 2, content)
 * from the CMS once, check it with the same rules the server enforces, and
 * write website/.cms/pages.json for the build to read from disk.
 *
 * Why a separate step instead of fetching inside Next: a fetch in a Server
 * Component is patched by Next (static bailout under output:'export', and a
 * Data Cache that persists between builds on the VPS). A plain Node script
 * before `next build` is invisible to both, runs once rather than per worker,
 * and — unlike the Next bundle — can import server/src/cms/pure/ directly,
 * so the rules here are the server's rules, not a copy.
 *
 * Every failure deletes the snapshot before throwing. A stale snapshot left
 * behind would let a failed fetch ship the previous run's SEO silently.
 */

import { mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { SITE_ROUTES, routeEntry } from '../../server/src/cms/pure/siteRoutes.js';
import { checkSeo } from '../../server/src/cms/pure/seoRules.js';

const WEBSITE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_SNAPSHOT_PATH = join(WEBSITE_DIR, '.cms', 'pages.json');
const TIMEOUT_MS = 30_000;

export function validatePages(pages) {
  if (!Array.isArray(pages)) return { problems: ['the CMS feed did not return a pages array'], kept: [] };

  const problems = [];
  const kept = [];
  for (const p of pages) {
    if (!routeEntry(p?.route)) {
      console.warn(`[cms] ignoring a page for unknown route "${p?.route}"`);
      continue;
    }
    if (p.seo) {
      for (const e of checkSeo(p.seo, { route: p.route }).errors) problems.push(`${p.route}: ${e.message}`);
    }
    kept.push({
      route: p.route,
      schemaKey: p.schemaKey ?? '',
      schemaVersion: p.schemaVersion ?? 0,
      seo: p.seo ?? null,
      content: p.content ?? null,
      lastAppliedAt: p.lastAppliedAt ?? null,
    });
  }

  for (const r of SITE_ROUTES) {
    if (r.contentSource === 'cms' && !kept.some((k) => k.route === r.route && k.content)) {
      problems.push(`${r.route}: served from the CMS, but the CMS has no content for it`);
    }
  }
  return { problems, kept };
}

export async function fetchSnapshot({
  url = process.env.CMS_BUILD_URL,
  token = process.env.CMS_BUILD_TOKEN,
  out = process.env.CMS_SNAPSHOT_PATH || DEFAULT_SNAPSHOT_PATH,
  fetchImpl = fetch,
} = {}) {
  await rm(out, { force: true });
  if (!url || !token) throw new Error('CMS_BUILD_URL and CMS_BUILD_TOKEN must be set to build the site');

  const res = await fetchImpl(`${url.replace(/\/$/, '')}/pages`, {
    headers: { 'x-cms-build-token': token },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`CMS page fetch failed: ${res.status} ${res.statusText}`);

  const { pages } = await res.json();
  const { problems, kept } = validatePages(pages);
  if (problems.length) throw new Error(`CMS pages failed validation:\n  - ${problems.join('\n  - ')}`);

  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify({ fetchedAt: new Date().toISOString(), routes: SITE_ROUTES, pages: kept }, null, 2));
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

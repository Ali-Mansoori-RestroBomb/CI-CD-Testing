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
 * warnings so an editor can see a draft that approve would still refuse, and
 * a draft that cannot be built at all (unfinished, wrong schema version,
 * broken against the code) is replaced by that page's live values, with a
 * warning. Anything live itself gets wrong blocks in both modes.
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

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * CMS_ROUTE_SOURCE={"/faq":"cms"} overrides a route's contentSource for one
 * build. It exists for scripts/cutover-diff.mjs, which builds a wave's pages
 * both ways to prove the move changed nothing, and it is only honoured against
 * a CMS on this machine (the stub): a real build can never be pointed at the
 * other source by an environment variable.
 */
export function routesWithOverride(routes, override, url) {
  if (!override) return routes;
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    host = '';
  }
  if (!LOCAL_HOSTS.has(host)) throw new Error('CMS_ROUTE_SOURCE is only for local builds against the stub CMS');
  const map = typeof override === 'string' ? JSON.parse(override) : override;
  for (const [route, source] of Object.entries(map)) {
    if (!routes.some((r) => r.route === route)) throw new Error(`CMS_ROUTE_SOURCE names "${route}", which is not in the registry`);
    if (source !== 'code' && source !== 'cms') throw new Error(`CMS_ROUTE_SOURCE: "${route}" must be "code" or "cms"`);
  }
  return routes.map((r) => (Object.hasOwn(map, r.route) ? { ...r, contentSource: map[r.route] } : r));
}

const same = (a, b) => a.rule === b.rule && a.field === b.field && a.message === b.message;

/**
 * One candidate's problems, route prefix left off: `hard` blocks in both
 * modes (wrong schema version, incomplete content, content with no schema,
 * code integrity); `soft` is editorial policy, which blocks only live.
 */
function assess(p, { schemas, integrity }) {
  const content = p.content ?? null;
  const schema = content !== null && Object.hasOwn(schemas, p.schemaKey) ? schemas[p.schemaKey] : null;
  const version = p.schemaVersion ?? 0;
  if (schema && version !== schema.version) {
    return {
      hard: [`content is at schema version ${version} but the "${p.schemaKey}" schema is at ${schema.version} — run server/src/scripts/migrate-site-content.js`],
      soft: [],
    };
  }
  const args = { route: p.route, schema, seo: p.seo ?? null, content, live: content };
  const hardErrors = checkPage({ ...args, level: 'complete' }).errors;
  const hard = hardErrors.map((e) => e.message);
  const soft = checkPage({ ...args, level: 'policy' }).errors.filter((e) => !hardErrors.some((h) => same(h, e))).map((e) => e.message);
  if (content !== null) hard.push(...integrity({ route: p.route, schemaKey: p.schemaKey, content }));
  return { hard, soft };
}

/**
 * In preview, a page shown from its draft carries its live values as
 * `fallback`. A draft that could not be built (unfinished, at the wrong
 * schema version, broken against the code) is swapped for live with a
 * warning, so one half-finished draft cannot fail everyone's preview. If live
 * itself cannot be built, that blocks as it would in a live build. Live mode
 * never looks at `fallback`.
 */
export function validatePages(pages, { mode = 'live', schemas = SCHEMAS, integrity = integrityProblems, routes = SITE_ROUTES } = {}) {
  if (!Array.isArray(pages)) return { problems: ['the CMS feed did not return a pages array'], warnings: [], kept: [] };

  const problems = [];
  const warnings = [];
  const kept = [];
  for (const p of pages) {
    if (!routeEntry(p?.route)) {
      console.warn(`[cms] ignoring a page for unknown route "${p?.route}"`);
      continue;
    }

    let shown = p;
    let result = assess(p, { schemas, integrity });
    if (mode === 'preview' && result.hard.length && p.fallback && typeof p.fallback === 'object') {
      warnings.push(`${p.route}: draft not shown in the preview — ${result.hard.join('; ')}`);
      shown = { ...p, ...p.fallback };
      result = assess(shown, { schemas, integrity });
    }
    for (const message of result.hard) problems.push(`${p.route}: ${message}`);
    for (const message of result.soft) (mode === 'live' ? problems : warnings).push(`${p.route}: ${message}`);

    kept.push({
      route: p.route,
      schemaKey: p.schemaKey ?? '',
      schemaVersion: shown.schemaVersion ?? 0,
      seo: shown.seo ?? null,
      content: shown.content ?? null,
      lastAppliedAt: p.lastAppliedAt ?? null,
    });
  }

  for (const r of routes) {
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
  sitePreview = process.env.SITE_PREVIEW,
  schemas = SCHEMAS,
  integrity = integrityProblems,
  routes = SITE_ROUTES,
  routeSource = process.env.CMS_ROUTE_SOURCE,
} = {}) {
  await rm(out, { force: true });
  if (!MODES.includes(mode)) throw new Error(`CMS_MODE must be "live" or "preview", not "${mode}"`);
  // Drafts are only ever built into a site that nobody indexes or counts:
  // SITE_PREVIEW=1 is what makes every page noindex and drops analytics.
  if (mode === 'preview' && sitePreview !== '1') {
    throw new Error('CMS_MODE=preview needs SITE_PREVIEW=1 as well — without it drafts would build into an indexable site with analytics on');
  }
  if (!url || !token) throw new Error('CMS_BUILD_URL and CMS_BUILD_TOKEN must be set to build the site');

  const registry = routesWithOverride(routes, routeSource, url);

  const query = mode === 'preview' ? '?mode=preview' : '';
  const res = await fetchImpl(`${url.replace(/\/$/, '')}/pages${query}`, {
    headers: { 'x-cms-build-token': token },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`CMS page fetch failed: ${res.status} ${res.statusText}`);

  const { pages } = await res.json();
  const { problems, warnings, kept } = validatePages(pages, { mode, schemas, integrity, routes: registry });
  if (warnings.length) console.warn(`[cms] preview — built anyway, but not ready to approve:\n  - ${warnings.join('\n  - ')}`);
  if (problems.length) throw new Error(`CMS pages failed validation:\n  - ${problems.join('\n  - ')}`);

  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify({ fetchedAt: new Date().toISOString(), mode, routes: registry, pages: kept }, null, 2));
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

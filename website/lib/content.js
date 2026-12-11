/**
 * The build's view of the CMS pages: website/.cms/pages.json, written by
 * scripts/fetch-cms-snapshot.mjs before every build and dev run. Read from
 * disk, synchronously, at build time — never fetched inside Next.
 *
 * `routes` is the CMS page registry (server/src/cms/pure/siteRoutes.js),
 * carried in the snapshot because the Next bundle cannot import server/.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CODE_CONTENT } from './codeContent.js';
import { resolveTokens, tokenValues } from './seo/tokens.js';

let cached = null;

export function snapshotPath() {
  return process.env.CMS_SNAPSHOT_PATH || join(process.cwd(), '.cms', 'pages.json');
}

export function readSnapshot() {
  if (cached) return cached;
  let raw;
  try {
    raw = readFileSync(snapshotPath(), 'utf8');
  } catch {
    throw new Error(
      `No CMS snapshot at ${snapshotPath()}. npm runs scripts/fetch-cms-snapshot.mjs before "build" and "dev"; `
      + 'run it by hand with CMS_BUILD_URL and CMS_BUILD_TOKEN set.',
    );
  }
  const parsed = JSON.parse(raw);
  cached = { routes: parsed.routes || [], pages: new Map((parsed.pages || []).map((p) => [p.route, p])) };
  return cached;
}

export function pageRecord(route) {
  return readSnapshot().pages.get(route) || null;
}

export function siteRoutes() {
  return readSnapshot().routes;
}

/** Every string in `value`, at any depth, with its {tokens} filled in. Returns a copy. */
export function resolveContentTokens(value, values) {
  if (typeof value === 'string') return resolveTokens(value, values);
  if (Array.isArray(value)) return value.map((v) => resolveContentTokens(v, values));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveContentTokens(v, values)]));
  }
  return value;
}

/**
 * A page's copy, from the CMS or from code depending on the route's
 * contentSource, with tokens resolved. Throws rather than rendering a page
 * with nothing in it: a missing source is a broken build, not an empty page.
 */
export function getPage(route, { values = tokenValues(route), codeContent = CODE_CONTENT } = {}) {
  const entry = siteRoutes().find((r) => r.route === route);
  if (!entry) throw new Error(`"${route}" is not in the page registry (server/src/cms/pure/siteRoutes.js)`);

  let content;
  if (entry.contentSource === 'cms') {
    content = pageRecord(route)?.content;
    if (content === null || content === undefined) {
      throw new Error(`${route} is served from the CMS, but the snapshot has no content for it`);
    }
  } else {
    content = Object.hasOwn(codeContent, route) ? codeContent[route] : undefined;
    if (content === undefined) throw new Error(`${route} is served from code, but lib/codeContent.js has no entry for it`);
  }
  return resolveContentTokens(content, values);
}

export function _resetSnapshotForTests() {
  cached = null;
}

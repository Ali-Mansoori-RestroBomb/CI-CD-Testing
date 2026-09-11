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

export function _resetSnapshotForTests() {
  cached = null;
}

// print-agent-desktop/src/hub/snapshotStore.js
import fs from 'node:fs';
import path from 'node:path';

const FILE = 'snapshot.json';

/** The stored snapshot, or null if there is not a complete, parseable one. */
export function readSnapshot(dir) {
  try {
    const raw = fs.readFileSync(path.join(dir, FILE), 'utf8');
    const parsed = JSON.parse(raw);
    return isWellFormed(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Enough of a shape check that the hub never serves a menu with no items because the
 * cloud returned an error page with a 200. Deliberately structural, not exhaustive.
 */
function isWellFormed(s) {
  return !!s && typeof s === 'object'
    && typeof s.version === 'string' && s.version.length > 0
    && !!s.restaurant && typeof s.restaurant === 'object'
    && Array.isArray(s.menuItems) && Array.isArray(s.tables) && Array.isArray(s.staff);
}

/**
 * Fetch the shop's read-only data so the hub can serve it during an outage.
 *
 * Written to a temp file and renamed, so a reader sees either the whole previous
 * snapshot or the whole new one — never a truncated JSON document. This runs on the
 * same machine, during the same power cuts, as the bundle download.
 *
 * A 403 means this device is no longer the designated hub, which is a normal outcome
 * (the owner moved the role) and is reported distinctly so the caller can stop the hub
 * rather than retry for ever.
 */
export async function syncSnapshot({ serverUrl, agentToken, dir, fetchImpl = fetch }) {
  const base = String(serverUrl || '').replace(/\/$/, '');
  let body;
  try {
    const res = await fetchImpl(`${base}/api/v1/print-agent/hub-snapshot`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    if (res.status === 403) return { error: 'not-hub', version: readSnapshot(dir)?.version || null, dir };
    if (!res.ok) return { error: 'unreachable', version: readSnapshot(dir)?.version || null, dir };
    body = await res.json();
  } catch {
    return { error: 'unreachable', version: readSnapshot(dir)?.version || null, dir };
  }

  if (!isWellFormed(body)) {
    return { error: 'bad-snapshot', version: readSnapshot(dir)?.version || null, dir };
  }

  const current = readSnapshot(dir);
  if (current && current.version === body.version) {
    return { version: body.version, skipped: true, dir };
  }

  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `${FILE}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(body));
  fs.renameSync(tmp, path.join(dir, FILE));
  return { version: body.version, skipped: false, dir };
}

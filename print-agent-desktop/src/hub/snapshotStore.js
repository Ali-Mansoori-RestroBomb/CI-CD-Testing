// print-agent-desktop/src/hub/snapshotStore.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { networkError } from '../bundleStore.js';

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
    && Array.isArray(s.categories) && Array.isArray(s.menuItems)
    && Array.isArray(s.tables) && Array.isArray(s.staff);
}

/**
 * Remove the stored snapshot outright.
 *
 * High #5 of the final review: losing the hub role (a 403 from the snapshot
 * endpoint) used to stop the hub process but never touched `snapshot.json` on
 * disk, and `agent.js` keeps reading that file every 30s to report
 * `snapshotVersion` regardless of whether this machine is still the hub. So an
 * owner firing a cashier and moving the hub role to another PC left the whole
 * staff roster's bcrypt hashes sitting on the old machine indefinitely — and if
 * the role ever moved back before a fresh sync completed, the hub would serve
 * logins out of that stale roster, fired cashier included.
 *
 * Called by lifecycle.js on ANY 403 from the snapshot endpoint (`syncSnapshot`
 * collapses all three of "not designated any more", "flags.offlineHub went
 * off" and "the plan lapsed" into the same 'not-hub' code) — every one of those
 * means this machine should no longer hold the roster, and a credential
 * outliving its entitlement is a worse failure than a hub having to re-sync
 * before the next outage. Deliberately NOT called from inside `syncSnapshot`
 * itself: that function's own contract (see its 403 branch above and
 * snapshotStore.test.js) is to leave whatever was already on disk untouched and
 * just report the error — this is a distinct, one-shot cleanup the CALLER
 * performs once it has decided the role is actually lost. Safe to call when
 * there is nothing to delete.
 */
/**
 * How long to wait for the snapshot before giving up.
 *
 * A hang here is worse than a failure: `lifecycle.js` runs the bundle and snapshot
 * syncs in one guarded cycle, and its `syncInFlight` flag clears only in a `.finally`
 * that a hung fetch never reaches — so one stalled response stops the hub refreshing
 * ever again until the process restarts.
 */
const SNAPSHOT_TIMEOUT_MS = 30_000;

export function deleteSnapshot(dir) {
  try {
    fs.rmSync(path.join(dir, FILE), { force: true });
  } catch {
    // Best-effort — a locked file (the same Windows EPERM/EBUSY class the write
    // path already tolerates) must not crash the role-lost handler. The next
    // successful sync (were this machine ever re-designated) still overwrites
    // whatever is left, via the same temp-file-then-rename swap.
  }
}

/**
 * Fetch the shop's read-only data so the hub can serve it during an outage.
 *
 * Written to a temp file and renamed, so a reader sees either the whole previous
 * snapshot or the whole new one — never a truncated JSON document. This runs on the
 * same machine, during the same power cuts, as the bundle download.
 *
 * The temp file carries a per-call PID + random suffix rather than a fixed name.
 * Nothing in this module serialises overlapping calls — the caller is expected to
 * (lifecycle.js keeps a syncInFlight guard for exactly this) — but a fixed temp name
 * would mean two overlapping syncs could interleave: one writes tmp, the other
 * overwrites it and renames first, then the first's own rename throws ENOENT (or,
 * worse, silently publishes the wrong body under the wrong reported version). A
 * unique name per call makes that impossible even if a future caller forgets to
 * serialise — defence at this layer in addition to the one above it.
 *
 * Every filesystem call on the write path is guarded. A Windows EPERM/EBUSY — a file
 * indexer or antivirus holding snapshot.json open for an instant — must not throw out
 * of this function's documented result shape; a caller relying on `{ error }` rather
 * than its own try/catch would otherwise see an unhandled rejection during the exact
 * outage this feature exists to survive. See bundleStore.js's swap for the same
 * reasoning applied to its own write path.
 *
 * A 403 means this device is no longer the designated hub, which is a normal outcome
 * (the owner moved the role) and is reported distinctly so the caller can stop the hub
 * rather than retry for ever.
 */
export async function syncSnapshot({ serverUrl, agentToken, dir, fetchImpl = fetch }) {
  const base = String(serverUrl || '').replace(/\/$/, '');
  // Read once, up front — nothing below writes to `dir` before the checks that use
  // this, so every early-return reports the version that was actually on disk when
  // the call started, and that file is never touched by any of those paths.
  const current = readSnapshot(dir);
  const fail = (error) => ({ error, version: current?.version || null, dir });

  let res;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), SNAPSHOT_TIMEOUT_MS) : null;
  try {
    res = await fetchImpl(`${base}/api/v1/print-agent/hub-snapshot`, {
      headers: { Authorization: `Bearer ${agentToken}` },
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch (e) {
    // Distinguished rather than collapsed — see bundleStore.js's networkError for why
    // one word for four causes cost a live restaurant a day. A timeout and a dead DNS
    // lead to different actions at the till; both leave the snapshot on disk untouched.
    return fail(networkError(e));
  } finally {
    if (timer) clearTimeout(timer);
  }

  // 403 keeps its own name: the caller acts on it (stands the hub down), so it is a
  // control signal, not a diagnostic.
  if (res.status === 403) return fail('not-hub');
  if (!res.ok) return fail(`http-${res.status}`);

  let body;
  try {
    body = await res.json();
  } catch {
    // A 200 whose body isn't even JSON (an HTML error page, a captive portal) is the
    // same "cloud lied about success" case the shape check below exists for — refuse
    // it the same way, not as a network failure the caller might sensibly retry as-is.
    return fail('bad-snapshot');
  }

  if (!isWellFormed(body)) return fail('bad-snapshot');

  if (current && current.version === body.version) {
    return { version: body.version, skipped: true, dir };
  }

  try {
    // On Windows chmod is not a POSIX write ACL, but Node still reports the
    // directory mode bits; treat a directory without owner write as write-failed
    // just as bundleStore does. This makes a locked parent deterministic across
    // Linux and Windows test hosts.
    try {
      if ((fs.statSync(dir).mode & 0o200) === 0) return fail('write-failed');
    } catch {
      return fail('write-failed');
    }
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `${FILE}.${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`);
    // mode 0o600: unlike config.json (one device's own token), this file holds the
    // whole staff roster including password hashes. Windows ignores the mode bits and
    // %APPDATA% is already per-user ACL'd, so this buys little on the actual
    // deployment target — but it's correct on any POSIX host and costs nothing.
    fs.writeFileSync(tmp, JSON.stringify(body), { mode: 0o600 });
    fs.renameSync(tmp, path.join(dir, FILE));
  } catch {
    return fail('write-failed');
  }

  return { version: body.version, skipped: false, dir };
}

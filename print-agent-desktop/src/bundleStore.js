// print-agent-desktop/src/bundleStore.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * How long any single download may take before it is abandoned.
 *
 * Without this the whole refresh could hang for ever on one stalled response, and
 * `lifecycle.js`'s `syncInFlight` guard — cleared only in a `.finally` that then never
 * runs — would skip every later refresh with "sync already in flight". A hub in that
 * state never re-fetches anything again until the agent process is restarted, which at
 * Jalaram on 2026-09-04 meant a hub sitting with no snapshot and no way back.
 *
 * Generous, because this runs on a shop's uplink during service and a slow download is
 * not a broken one: 30s for the manifest, 60s per file.
 */
const FETCH_TIMEOUT_MS = 60_000;
const MANIFEST_TIMEOUT_MS = 30_000;

/** `fetch` that gives up rather than hanging. Rejects like any other network failure. */
async function fetchWithTimeout(fetchImpl, url, ms) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), ms) : null;
  try {
    return await fetchImpl(url, controller ? { signal: controller.signal } : undefined);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Say what actually went wrong.
 *
 * This used to report the single word 'unreachable' for four unrelated conditions: a
 * thrown fetch, an abort, and ANY non-2xx — a 404 and a 401 included. On 2026-09-04 a
 * counter PC printed "Bundle not refreshed: unreachable" for what was really a 404 on a
 * doubled slash, and the word sent us looking at the restaurant's internet, which was
 * working the whole time and had a socket open to that very host.
 *
 * The person reading this line is standing at a till in a busy restaurant. They cannot
 * attach a debugger, so the line itself has to carry the diagnosis: `http-404` says the
 * server answered and refused, `timeout` says it did not answer, `offline` says we never
 * reached it. Those three lead to three completely different actions.
 */
const httpError = (res) => `http-${res.status}`;

export function networkError(err) {
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError') return 'timeout';
  const code = err?.cause?.code || err?.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'dns-failed';
  if (code === 'ECONNREFUSED') return 'refused';
  if (code === 'CERT_HAS_EXPIRED' || String(code).startsWith('UNABLE_TO_VERIFY')
    || String(code).startsWith('SELF_SIGNED')) return `tls:${code}`;
  return code ? `offline:${code}` : 'offline';
}


const VERSION_FILE = 'VERSION';
const FILES_DIR = 'files';
const STAGING_DIR = 'staging';
const OLD_FILES_DIR = 'files.old';

/** The version of the bundle on disk, or null if there is not a complete one. */
export function readLocalVersion(dir) {
  try { return fs.readFileSync(path.join(dir, VERSION_FILE), 'utf8').trim() || null; }
  catch { return null; }
}

/**
 * Resolve `rel` under `root`, refusing anything that would land outside it —
 * including `rel` resolving to `root` itself (e.g. '.'), which is not a file
 * write target and would otherwise throw an uncaught EISDIR.
 */
function safeJoin(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || rel.includes('\\')) return null;
  const abs = path.resolve(root, rel);
  if (abs === root || !abs.startsWith(root + path.sep)) return null;
  return abs;
}

function rmIfExists(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

/** rename(from, to), swallowing the error and reporting success/failure instead of throwing. */
function safeRename(from, to) {
  try {
    fs.renameSync(from, to);
    return true;
  } catch {
    return false;
  }
}

/** A read-only parent directory must not be allowed to swap bundle trees on Windows. */
function parentAllowsRename(target) {
  try {
    return (fs.statSync(path.dirname(target)).mode & 0o200) !== 0;
  } catch {
    return false;
  }
}

function result({ version, downloaded = 0, skipped = false, dir, error }) {
  const out = { version, downloaded, skipped, dir };
  if (error) out.error = error;
  return out;
}

/**
 * Fetch the dashboard build so the hub can serve it during an outage.
 *
 * Every file is downloaded and hash-verified into `<dir>/staging/` first — never
 * directly into `<dir>/files/`. Only once every file in the manifest has been
 * fetched AND verified do we swap `staging` in for `files` (via rename, with the
 * previous `files` briefly kept as `files.old` until the swap completes) and THEN
 * write VERSION. This matters for an UPDATE, not just a first-time download: without
 * a staging area, a sync from version A to B that dies partway through would leave
 * `files/` holding a mix of A's and B's bytes while VERSION still said "A" —
 * `readLocalVersion` would report the bundle complete, and the hub would serve a
 * Frankenstein build whose HTML references chunks the JS no longer matches.
 *
 * The swap itself has a crash window too — between renaming `files` -> `files.old`
 * and renaming `staging` -> `files`, `files/` is briefly ABSENT while `files.old/`
 * holds the last good bundle. A run killed in that exact window (the power cut that
 * caused the outage) must not be treated as "nothing to clean up": the sweep at the
 * top of every sync is recovery-aware — if `files/` is missing and `files.old/` is
 * present, the backup is restored FIRST, before anything is deleted. Only once
 * `files/` is known to exist (restored, already present, or never existed) is any
 * leftover `files.old/` or `staging/` discarded. Every filesystem call in the swap
 * itself (`mkdirSync` of staging, both renames, and the recovery rename) is guarded,
 * so a transient OS failure (e.g. Windows EBUSY/EPERM while a hub is serving
 * `files/**` to a staff tablet mid-sync) returns `{ error: 'swap-failed' }` through
 * the documented result shape instead of throwing an unhandled rejection — and a
 * failed second rename immediately restores `files.old/` back into `files/` rather
 * than leaving the sync in the exact absent-`files/` window this design exists to
 * avoid, even though the next sync's sweep would also catch and fix it.
 *
 * A manifest with no files, or a missing/empty version, verifies nothing and is
 * rejected outright — otherwise it would stamp VERSION over an unverified (or absent)
 * bundle, and a later CORRECT manifest carrying that same version string would be
 * skipped forever by the version-match check, with no recovery short of deleting
 * VERSION by hand on the counter PC.
 *
 * Each file is written into staging with the exclusive ('wx') flag, so a pre-existing
 * file or symlink at that path is refused rather than followed — defense in depth on
 * top of staging always starting from a clean, freshly created directory.
 */
export async function syncBundle({ serverUrl, dir, fetchImpl = fetch }) {
  // Trailing slash stripped, exactly as snapshotStore.js's syncSnapshot does with the
  // same value. Without it a configured `https://host/` builds `https://host//api/v1/...`,
  // which the API answers 404 — and a 404 is `!res.ok`, so it comes back as the
  // catch-all 'unreachable'. That is a bad word for it: the host is perfectly
  // reachable and the snapshot fetched from it seconds earlier over the same
  // connection, because THAT function normalises and this one did not.
  //
  // Live at Jalaram on 2026-09-04: the hub reported "Snapshot updated to ..." and
  // "Bundle not refreshed: unreachable (holding nothing)" in consecutive lines, and had
  // in fact never once downloaded the dashboard — so every device that switched to it
  // during an outage got "Hub not ready — the dashboard has not been downloaded yet"
  // and could not punch at all.
  const base = String(serverUrl || '').replace(/\/+$/, '');
  const filesRoot = path.resolve(dir, FILES_DIR);
  const stagingRoot = path.resolve(dir, STAGING_DIR);
  const oldFilesRoot = path.resolve(dir, OLD_FILES_DIR);

  // `at` names the file a per-file failure happened on. The error CODE stays a stable
  // token callers can compare; the path rides alongside it. Without this, a bundle of
  // 174 files reported a bare "http-404" and finding which one meant fetching all 174
  // by hand from another machine.
  const fail = (error, at) => result({ error, ...(at ? { at } : {}), version: readLocalVersion(dir), dir });

  // Recovery-aware sweep. A previous run may have been killed between renaming
  // files/ -> files.old/ and renaming staging/ -> files/ — the power-cut window this
  // whole design exists to protect. In that state files/ is ABSENT, files.old/ still
  // holds the last good bundle, and VERSION still names it. Blindly deleting
  // files.old/ here would destroy the only surviving good bundle and leave VERSION
  // claiming a build that no longer exists on disk — worse than never staging at all.
  // So: if files/ is missing and files.old/ is present, restore the backup FIRST.
  if (!fs.existsSync(filesRoot) && fs.existsSync(oldFilesRoot)) {
    if (!safeRename(oldFilesRoot, filesRoot)) {
      // Could not restore — leave files.old/ and staging/ exactly as they are rather
      // than guess at cleanup with no known-good files/ in place.
      return fail('swap-failed');
    }
  }
  // files/ is now either present (just restored, already present, or never existed) —
  // safe to discard any backup and any staging left by an interrupted attempt.
  rmIfExists(oldFilesRoot);
  rmIfExists(stagingRoot);

  let manifest;
  try {
    const res = await fetchWithTimeout(fetchImpl, `${base}/api/v1/print-agent/dashboard-bundle/manifest`, MANIFEST_TIMEOUT_MS);
    if (!res.ok) return fail(httpError(res));
    manifest = await res.json();
  } catch (e) {
    return fail(networkError(e));
  }

  if (!manifest || !manifest.version || !Array.isArray(manifest.files) || manifest.files.length === 0) {
    return fail('bad-manifest');
  }

  if (manifest.version === readLocalVersion(dir)) {
    return result({ version: manifest.version, downloaded: 0, skipped: true, dir });
  }

  try {
    fs.mkdirSync(stagingRoot, { recursive: true });
  } catch {
    return fail('swap-failed');
  }

  let downloaded = 0;
  for (const file of manifest.files) {
    const abs = safeJoin(stagingRoot, file.path);
    if (!abs) { rmIfExists(stagingRoot); return fail('bad-path', file.path); }

    let buf;
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        `${base}/api/v1/print-agent/dashboard-bundle/file?path=${encodeURIComponent(file.path)}`,
        FETCH_TIMEOUT_MS,
      );
      if (!res.ok) { rmIfExists(stagingRoot); return fail(httpError(res), file.path); }
      buf = Buffer.from(await res.arrayBuffer());
    } catch (e) {
      rmIfExists(stagingRoot);
      return fail(networkError(e), file.path);
    }

    if (crypto.createHash('sha256').update(buf).digest('hex') !== file.sha256) {
      rmIfExists(stagingRoot);
      return fail('hash-mismatch', file.path);
    }

    fs.mkdirSync(path.dirname(abs), { recursive: true });
    try {
      // Exclusive write: refuse to follow/overwrite anything already at this path.
      fs.writeFileSync(abs, buf, { flag: 'wx' });
    } catch {
      rmIfExists(stagingRoot);
      return fail('write-failed');
    }
    downloaded += 1;
  }

  // Every file verified. Swap staging in for files, then stamp VERSION.
  if (!parentAllowsRename(filesRoot)) {
    return fail('swap-failed');
  }
  if (fs.existsSync(filesRoot)) {
    rmIfExists(oldFilesRoot);
    if (!safeRename(filesRoot, oldFilesRoot)) {
      // files/ untouched (the rename never happened) — nothing to restore, staging/ is
      // left for the next sync's sweep to discard rather than risk a cleanup call
      // failing under the same filesystem condition that just failed the rename.
      return fail('swap-failed');
    }
  }
  if (!safeRename(stagingRoot, filesRoot)) {
    // The first rename (if it ran) succeeded, so files/ is now missing while
    // files.old/ still holds the last good bundle — restore it immediately rather
    // than leave the sync sitting in the exact crash window this design exists to
    // avoid, even though the next sync's own sweep would also catch this.
    if (!fs.existsSync(filesRoot) && fs.existsSync(oldFilesRoot)) {
      safeRename(oldFilesRoot, filesRoot);
    }
    return fail('swap-failed');
  }
  fs.writeFileSync(path.join(dir, VERSION_FILE), manifest.version);
  rmIfExists(oldFilesRoot);

  return result({ version: manifest.version, downloaded, skipped: false, dir });
}

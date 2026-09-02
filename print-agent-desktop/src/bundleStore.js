// print-agent-desktop/src/bundleStore.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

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
 * Frankenstein build whose HTML references chunks the JS no longer matches. Writing
 * into a throwaway staging directory means an interrupted sync (the same power cut
 * that caused the outage) leaves the previous good `files/` + VERSION completely
 * untouched.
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
  const filesRoot = path.resolve(dir, FILES_DIR);
  const stagingRoot = path.resolve(dir, STAGING_DIR);
  const oldFilesRoot = path.resolve(dir, OLD_FILES_DIR);

  // Sweep up anything an earlier, interrupted run left behind before doing anything else.
  rmIfExists(stagingRoot);
  rmIfExists(oldFilesRoot);

  const fail = (error) => result({ error, version: readLocalVersion(dir), dir });

  let manifest;
  try {
    const res = await fetchImpl(`${serverUrl}/api/v1/print-agent/dashboard-bundle/manifest`);
    if (!res.ok) return fail('unreachable');
    manifest = await res.json();
  } catch {
    return fail('unreachable');
  }

  if (!manifest || !manifest.version || !Array.isArray(manifest.files) || manifest.files.length === 0) {
    return fail('bad-manifest');
  }

  if (manifest.version === readLocalVersion(dir)) {
    return result({ version: manifest.version, downloaded: 0, skipped: true, dir });
  }

  fs.mkdirSync(stagingRoot, { recursive: true });
  let downloaded = 0;
  for (const file of manifest.files) {
    const abs = safeJoin(stagingRoot, file.path);
    if (!abs) { rmIfExists(stagingRoot); return fail('bad-path'); }

    let buf;
    try {
      const res = await fetchImpl(
        `${serverUrl}/api/v1/print-agent/dashboard-bundle/file?path=${encodeURIComponent(file.path)}`
      );
      if (!res.ok) { rmIfExists(stagingRoot); return fail('unreachable'); }
      buf = Buffer.from(await res.arrayBuffer());
    } catch {
      rmIfExists(stagingRoot);
      return fail('unreachable');
    }

    if (crypto.createHash('sha256').update(buf).digest('hex') !== file.sha256) {
      rmIfExists(stagingRoot);
      return fail('hash-mismatch');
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

  // Every file verified. Swap staging in for files, then stamp VERSION — in that
  // order, so a crash between the two leaves either the old bundle (VERSION still
  // reads the old version, and files/ is the fully-swapped-in new tree, re-downloaded
  // harmlessly next sync) or, at worst, a missing VERSION that readLocalVersion
  // reports as absent. Either way, never a VERSION describing a tree that isn't there.
  if (fs.existsSync(filesRoot)) {
    rmIfExists(oldFilesRoot);
    fs.renameSync(filesRoot, oldFilesRoot);
  }
  fs.renameSync(stagingRoot, filesRoot);
  fs.writeFileSync(path.join(dir, VERSION_FILE), manifest.version);
  rmIfExists(oldFilesRoot);

  return result({ version: manifest.version, downloaded, skipped: false, dir });
}

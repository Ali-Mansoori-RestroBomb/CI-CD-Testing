// print-agent-desktop/src/bundleStore.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const VERSION_FILE = 'VERSION';
const FILES_DIR = 'files';

/** The version of the bundle on disk, or null if there is not a complete one. */
export function readLocalVersion(dir) {
  try { return fs.readFileSync(path.join(dir, VERSION_FILE), 'utf8').trim() || null; }
  catch { return null; }
}

function safeJoin(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || rel.includes('\\')) return null;
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

/**
 * Fetch the dashboard build so the hub can serve it during an outage.
 *
 * The VERSION file is written LAST and only after every file has been verified, so a
 * download interrupted by the power cut that caused the outage leaves an incomplete
 * bundle that readLocalVersion reports as absent. A hub would rather serve nothing
 * than serve half a POS.
 *
 * Every file is checked against the hash in the manifest. The bundle is what staff
 * will be running the till on for the length of an outage; a corrupted or substituted
 * asset is not something to discover mid-service.
 */
export async function syncBundle({ serverUrl, dir, fetchImpl = fetch }) {
  const filesRoot = path.resolve(dir, FILES_DIR);
  let manifest;
  try {
    const res = await fetchImpl(`${serverUrl}/api/v1/print-agent/dashboard-bundle/manifest`);
    if (!res.ok) return { error: 'unreachable', version: readLocalVersion(dir) };
    manifest = await res.json();
  } catch {
    return { error: 'unreachable', version: readLocalVersion(dir) };
  }

  if (manifest.version && manifest.version === readLocalVersion(dir)) {
    return { version: manifest.version, downloaded: 0, skipped: true, dir };
  }

  fs.mkdirSync(filesRoot, { recursive: true });
  let downloaded = 0;
  for (const file of manifest.files || []) {
    const abs = safeJoin(filesRoot, file.path);
    if (!abs) return { error: 'bad-path', version: readLocalVersion(dir) };
    let buf;
    try {
      const res = await fetchImpl(
        `${serverUrl}/api/v1/print-agent/dashboard-bundle/file?path=${encodeURIComponent(file.path)}`
      );
      if (!res.ok) return { error: 'unreachable', version: readLocalVersion(dir) };
      buf = Buffer.from(await res.arrayBuffer());
    } catch {
      return { error: 'unreachable', version: readLocalVersion(dir) };
    }
    if (crypto.createHash('sha256').update(buf).digest('hex') !== file.sha256) {
      return { error: 'hash-mismatch', version: readLocalVersion(dir) };
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
    downloaded += 1;
  }

  // Last, and only now: this is what makes the bundle count as complete.
  fs.writeFileSync(path.join(dir, VERSION_FILE), manifest.version);
  return { version: manifest.version, downloaded, skipped: false, dir };
}

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Where the built dashboard lives on this server. Configurable because the API and
 * the static site are not always deployed side by side.
 */
export const BUNDLE_DIR = process.env.DASHBOARD_BUNDLE_DIR
  || path.resolve(process.cwd(), '../client/dist');

function walk(root, dir = root, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(root, full, out);
    else if (e.isFile()) out.push(full);
  }
  return out;
}

/**
 * Every file in the built dashboard, with a hash so the agent can fetch only what
 * changed, and one version over the whole set so a hub can tell it is stale.
 *
 * A manifest plus per-file GETs rather than a tarball: the agent is packaged with
 * `pkg` and cannot take an archive dependency, and 175 files over keep-alive once
 * per deploy is cheap. It also makes each file individually verifiable and the
 * download resumable.
 */
export function buildManifest(dir = BUNDLE_DIR) {
  const files = walk(dir).map((full) => {
    const buf = fs.readFileSync(full);
    return {
      path: path.relative(dir, full).split(path.sep).join('/'),
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      size: buf.length,
    };
  }).sort((a, b) => a.path.localeCompare(b.path));

  const version = crypto.createHash('sha256')
    .update(files.map((f) => `${f.path}:${f.sha256}`).join('\n'))
    .digest('hex').slice(0, 16);

  return { version, files };
}

/**
 * Turn a requested relative path into an absolute one, or null if it tries to leave
 * the bundle. This endpoint is unauthenticated, so path traversal here would read
 * arbitrary files off the API server.
 */
export function resolveBundleFile(dir, rel) {
  if (typeof rel !== 'string' || !rel) return null;
  if (rel.includes('\0') || rel.includes('\\')) return null;
  const abs = path.resolve(dir, rel);
  const root = path.resolve(dir);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

export function getBundleManifest(_req, res) {
  res.json(buildManifest());
}

export function getBundleFile(req, res) {
  const abs = resolveBundleFile(BUNDLE_DIR, req.query.path);
  if (!abs) return res.status(400).json({ error: 'bad path' });
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return res.status(404).json({ error: 'not found' });
  res.sendFile(abs);
}

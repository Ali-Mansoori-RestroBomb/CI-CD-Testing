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
 * A file the manifest must not advertise, because `getBundleFile` cannot serve it.
 *
 * `res.sendFile` refuses dotfiles by default ("dotfiles: serve dotfiles, defaulting to
 * false" — express/lib/response.js), so a dot-prefixed FILENAME comes back 404 even
 * though it is really there and passes the existsSync check right above the send. The
 * manifest, scanning the same tree with a plain readdir, happily listed it.
 *
 * That disagreement bricked the offline hub. `client/public/icons/.gitkeep` — a
 * zero-byte placeholder — is copied into dist by Vite, so every manifest advertised a
 * file the file route would always refuse. syncBundle fails the WHOLE sync on any bad
 * file and discards its staging directory, so Jalaram's hub logged "holding nothing" on
 * every cycle from the day it was set up: it had never once downloaded the dashboard,
 * and an outage would have left every tablet with no page to load.
 *
 * Only the BASENAME is tested, never the whole path: `.well-known/assetlinks.json` is a
 * dot-DIRECTORY, serves fine, and is needed for Android app links. Dot-prefixed
 * filenames (.gitkeep, .DS_Store, .gitignore) are VCS and OS leftovers the dashboard
 * never loads, so dropping them from the manifest costs nothing.
 */
export function isUnservable(rel) {
  return rel.split('/').pop().startsWith('.');
}

/**
 * Stats every file in the tree once — NO content reads — producing both a cheap
 * fingerprint (path + mtime + size, sorted and joined) to decide whether a
 * previously hashed manifest is still valid, and the file list to hash if it isn't.
 * A file that vanishes between readdir and stat is silently dropped, same spirit as
 * walk()'s own best-effort readdir.
 */
function scanTree(root) {
  const statPairs = walk(root).map((full) => {
    let st;
    try { st = fs.statSync(full); } catch { return null; }
    return { full, rel: path.relative(root, full).split(path.sep).join('/'), st };
  }).filter(Boolean).filter(({ rel }) => !isUnservable(rel));
  const signature = statPairs.map((p) => `${p.rel}:${p.st.mtimeMs}:${p.st.size}`).sort().join('|');
  return { statPairs, signature };
}

/**
 * One cached manifest per bundle directory. Production only ever serves one
 * (BUNDLE_DIR), but tests build manifests for several distinct temp directories in
 * the same process, so this is keyed rather than a single slot.
 */
const manifestCache = new Map();

/**
 * Every file in the built dashboard, with a hash so the agent can fetch only what
 * changed, and one version over the whole set so a hub can tell it is stale.
 *
 * A manifest plus per-file GETs rather than a tarball: the agent is packaged with
 * `pkg` and cannot take an archive dependency, and 175 files over keep-alive once
 * per deploy is cheap. It also makes each file individually verifiable and the
 * download resumable.
 *
 * This endpoint is unauthenticated and shared by every tenant on this process, and
 * hashing the whole bundle (175 files, ~5.2MB) synchronously blocks the event loop
 * for tens of milliseconds — fine once, not fine on every request from every IP
 * that asks. So: re-hash only when a stat-only scan of the tree (no content reads)
 * shows it actually changed; otherwise reuse the cached manifest untouched. See
 * also the dedicated rate limiters on these routes in pairing.routes.js.
 */
export function buildManifest(dir = BUNDLE_DIR) {
  const root = path.resolve(dir);
  const { statPairs, signature } = scanTree(root);

  const cached = manifestCache.get(root);
  if (cached && cached.signature === signature) return cached.manifest;

  const files = statPairs.map(({ full, rel }) => {
    const buf = fs.readFileSync(full);
    return {
      path: rel,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      size: buf.length,
    };
  }).sort((a, b) => a.path.localeCompare(b.path));

  const version = crypto.createHash('sha256')
    .update(files.map((f) => `${f.path}:${f.sha256}`).join('\n'))
    .digest('hex').slice(0, 16);

  const manifest = { version, files };
  manifestCache.set(root, { signature, manifest });
  return manifest;
}

/**
 * Turn a requested relative path into an absolute one, or null if it tries to leave
 * the bundle. This endpoint is unauthenticated, so path traversal here would read
 * arbitrary files off the API server.
 *
 * Two gates:
 *  1. A cheap LEXICAL check (path.resolve + `root + path.sep` prefix match) that
 *     rejects the obvious cases — '..' segments, an absolute override — without
 *     touching the filesystem. The `+ path.sep` matters: without it a sibling
 *     directory that merely shares a string prefix (`dist-secrets` vs `dist`) would
 *     incorrectly pass.
 *  2. A REAL-path check. path.resolve is purely lexical and does not follow
 *     symlinks, so a symlink that lives inside the bundle dir but points outside it
 *     (e.g. dist/evil -> /etc/passwd) sails through gate 1 — it's lexically inside
 *     root, and fs.statSync/res.sendFile both follow it straight to the real
 *     target. fs.realpathSync resolves the actual, symlink-free target and we
 *     re-apply the same containment test against it. If the bundle dir or the
 *     target doesn't exist, there is nothing a symlink could leak through, so we
 *     fall back to the lexical result and let the caller's existsSync/statSync
 *     report 404 as before, rather than throwing.
 */
export function resolveBundleFile(dir, rel) {
  if (typeof rel !== 'string' || !rel) return null;
  if (rel.includes('\0') || rel.includes('\\')) return null;

  const root = path.resolve(dir);
  const abs = path.resolve(dir, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;

  let realRoot;
  try { realRoot = fs.realpathSync(root); } catch { return abs; }
  let realAbs;
  try { realAbs = fs.realpathSync(abs); } catch { return abs; }
  if (realAbs !== realRoot && !realAbs.startsWith(realRoot + path.sep)) return null;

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

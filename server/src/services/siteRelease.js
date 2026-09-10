/**
 * Release directories and the symlink swap.
 *
 * Nginx serves `website/current`, a symlink into `website/releases/<name>`.
 * A build that fails never reaches this module, so the live site keeps serving
 * the previous release. The swap itself is `ln -sfn` — one atomic syscall,
 * with no moment where `current` points at nothing.
 */

import { rename, mkdir, readdir, rm, symlink, stat, readlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { randomUUID } from 'node:crypto';

const DEFAULT_KEEP = 3;

/** Sortable, second-resolution: 20260910-120000. */
export function releaseName(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
  ].join('') + '-' + [
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
  ].join('');
}

/** Release directory names, newest first. Missing directory reads as none. */
export async function listReleases(releasesDir) {
  try {
    const entries = await readdir(releasesDir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse();
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

/**
 * `ln -sfn target link` — create or repoint atomically. Writing a temporary
 * link and renaming it over the old one means the link is never absent, which
 * a plain unlink-then-symlink cannot promise.
 *
 * The temp name is per-call (randomUUID), not per-process (pid). Node is
 * single-process, so two repoints racing in the same process — e.g. a publish
 * and a rollback overlapping once a rollback endpoint exists — would
 * otherwise share one temp path: whichever finishes `rm(temp)` second could
 * delete the other's freshly-written symlink out from under it, or its
 * `rename` could move the OTHER call's temp link into place. Silent
 * corruption, not an error.
 */
async function repoint(link, target) {
  const temp = `${link}.swap-${randomUUID()}`;
  await rm(temp, { force: true });
  await symlink(target, temp);
  await rename(temp, link);
}

/**
 * Delete everything beyond the newest `keep` releases, except whatever
 * `currentLink` actually resolves to right now. Trusting name-sort alone to
 * stand in for "not live" only holds as long as nothing but this same publish
 * ever repoints `current` — once rollback can point it at an old release, a
 * differently-timed publish's prune has no other way to know that release is
 * live, and could delete it out from under the site.
 *
 * readlink's failure modes are not interchangeable: ENOENT means there is no
 * live release yet (first publish ever) — safe to prune normally, nothing to
 * protect. Any OTHER error (EINVAL because `current` exists but is not a
 * symlink, EACCES, ...) means we genuinely cannot tell what is live, and the
 * only safe move is to prune nothing at all rather than guess. This never
 * throws: it runs after the swap has already happened, so a throw here would
 * report a failed publish for a site that actually published; a skipped
 * prune just leaves an extra release on disk until the next one.
 */
export async function pruneReleases({ releasesDir, currentLink, keep }) {
  const releases = await listReleases(releasesDir);
  const candidates = releases.slice(keep);
  if (candidates.length === 0) return;

  let liveName = null;
  try {
    const live = await readlink(currentLink);
    liveName = basename(live);
  } catch (err) {
    if (err.code !== 'ENOENT') return;
  }

  for (const old of candidates) {
    if (old === liveName) continue;
    await rm(join(releasesDir, old), { recursive: true, force: true });
  }
}

const LOCK_STALE_MS = 60 * 1000;
const LOCK_RETRY_MS = 100;
const LOCK_MAX_WAIT_MS = 5000;

/**
 * Kept as a sibling of `releasesDir`, not inside it — `listReleases` would
 * otherwise report the lock directory itself as a release.
 */
function lockDir(releasesDir) {
  return join(releasesDir, '..', '.release-lock');
}

/**
 * `mkdir` (no `recursive`) is atomic across processes: exactly one caller's
 * call can succeed when the directory does not yet exist, which is what
 * makes this usable as a lock between the API server (rollback) and the PM2
 * runner (publish) — two different processes, so an in-memory mutex cannot
 * see across them.
 */
async function acquireLock(releasesDir) {
  const lock = lockDir(releasesDir);
  const deadline = Date.now() + LOCK_MAX_WAIT_MS;

  for (;;) {
    try {
      await mkdir(lock);
      return lock;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;

      // A holder that crashed without releasing would otherwise wedge every
      // future publish/rollback forever. Treat an old-enough lock as
      // abandoned and break it.
      const stats = await stat(lock).catch(() => null);
      if (stats && Date.now() - stats.mtimeMs > LOCK_STALE_MS) {
        await rm(lock, { recursive: true, force: true }).catch(() => {});
        continue;
      }

      if (Date.now() >= deadline) {
        throw new Error(`release lock at ${lock} is held — timed out waiting for it`);
      }
      await new Promise((r) => setTimeout(r, LOCK_RETRY_MS));
    }
  }
}

/**
 * Serializes the release-mutating critical sections (publish's rename +
 * repoint + prune; rollback's stat + repoint) across processes. Without this,
 * rollback's stat-then-repoint has an await gap a concurrent publish's prune
 * can land in: prune deletes the release rollback just confirmed exists, and
 * rollback repoints `current` at a directory that is no longer there — a
 * dangling symlink, a total outage, and the exact moment an operator is most
 * likely to be rolling back because of an incident.
 */
export async function withReleaseLock(releasesDir, fn) {
  const lock = await acquireLock(releasesDir);
  try {
    return await fn();
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

export async function publishRelease({ outDir, releasesDir, currentLink, name, keep = DEFAULT_KEEP }) {
  // A build that produced no index.html produced nothing worth serving.
  // Checked before the lock: no reason to make anyone wait for a publish
  // that was always going to refuse.
  if (!existsSync(join(outDir, 'index.html'))) {
    throw new Error(`Build output at ${outDir} has no index.html — refusing to publish an empty release`);
  }

  return withReleaseLock(releasesDir, async () => {
    await mkdir(releasesDir, { recursive: true });
    const releasePath = join(releasesDir, name);
    await rename(outDir, releasePath);
    await repoint(currentLink, releasePath);

    await pruneReleases({ releasesDir, currentLink, keep });

    return releasePath;
  });
}

export async function rollbackTo({ releasesDir, currentLink, name }) {
  return withReleaseLock(releasesDir, async () => {
    const releasePath = join(releasesDir, name);
    const stats = await stat(releasePath).catch(() => null);
    if (!stats?.isDirectory()) throw new Error(`Release "${name}" not found`);
    await repoint(currentLink, releasePath);
    return releasePath;
  });
}

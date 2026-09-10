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
 * live, and could delete it out from under the site. A failed readlink (no
 * `current` yet) must not abort the publish — treat it as "nothing to spare".
 */
async function pruneReleases({ releasesDir, currentLink, keep }) {
  const releases = await listReleases(releasesDir);
  const candidates = releases.slice(keep);
  if (candidates.length === 0) return;

  const live = await readlink(currentLink).catch(() => null);
  const liveName = live ? basename(live) : null;

  for (const old of candidates) {
    if (old === liveName) continue;
    await rm(join(releasesDir, old), { recursive: true, force: true });
  }
}

export async function publishRelease({ outDir, releasesDir, currentLink, name, keep = DEFAULT_KEEP }) {
  // A build that produced no index.html produced nothing worth serving.
  if (!existsSync(join(outDir, 'index.html'))) {
    throw new Error(`Build output at ${outDir} has no index.html — refusing to publish an empty release`);
  }

  await mkdir(releasesDir, { recursive: true });
  const releasePath = join(releasesDir, name);
  await rename(outDir, releasePath);
  await repoint(currentLink, releasePath);

  await pruneReleases({ releasesDir, currentLink, keep });

  return releasePath;
}

export async function rollbackTo({ releasesDir, currentLink, name }) {
  const releasePath = join(releasesDir, name);
  const stats = await stat(releasePath).catch(() => null);
  if (!stats?.isDirectory()) throw new Error(`Release "${name}" not found`);
  await repoint(currentLink, releasePath);
  return releasePath;
}

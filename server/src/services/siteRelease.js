/**
 * Release directories and the symlink swap.
 *
 * Nginx serves `website/current`, a symlink into `website/releases/<name>`.
 * A build that fails never reaches this module, so the live site keeps serving
 * the previous release. The swap itself is `ln -sfn` — one atomic syscall,
 * with no moment where `current` points at nothing.
 */

import { rename, mkdir, readdir, rm, symlink, unlink, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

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
 */
async function repoint(link, target) {
  const temp = `${link}.swap-${process.pid}`;
  await rm(temp, { force: true });
  await symlink(target, temp);
  await rename(temp, link);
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

  const releases = await listReleases(releasesDir);
  for (const old of releases.slice(keep)) {
    await rm(join(releasesDir, old), { recursive: true, force: true });
  }

  return releasePath;
}

export async function rollbackTo({ releasesDir, currentLink, name }) {
  const releasePath = join(releasesDir, name);
  const stats = await stat(releasePath).catch(() => null);
  if (!stats?.isDirectory()) throw new Error(`Release "${name}" not found`);
  await repoint(currentLink, releasePath);
  return releasePath;
}

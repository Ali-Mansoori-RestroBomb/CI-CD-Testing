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

import ReleaseLock from '../models/ReleaseLock.js';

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

/**
 * The release lock is a MongoDB lease, not a filesystem lock. Both processes
 * that take it (the PM2 runner and the API server) already hold a Mongo
 * connection, and a lease is claimed in ONE `findOneAndUpdate` whose filter is
 * "free or expired": the check and the claim are a single atomic operation on
 * a single document, so there is no gap for a second acquirer to land in. A
 * filesystem lock that breaks stale holders cannot offer that — its "is it
 * still stale?" check and its `rm` are always two separate steps.
 *
 * Accepted residual: a lease cannot fence a holder that pauses for longer
 * than LEASE_TTL_MS (GC pause, SIGSTOP, VM suspend) and then resumes. Its
 * lease will have expired, another process may have taken it, and the paused
 * holder carries on with its critical section anyway; it only finds out at
 * release time (see the warning in `releaseLease`). The critical sections
 * guarded here are sub-second filesystem work under a 60s TTL, so this needs
 * a pathological stall. The lock provides mutual exclusion only for holders
 * that finish within their TTL, and claims nothing beyond that.
 *
 * Expiry is judged against this process's clock, which is sound while both
 * processes share one host (the single VPS in DEPLOYMENT-STEPS.md).
 */
const LOCK_ID = 'site-release';
const LEASE_TTL_MS = 60 * 1000;
const LOCK_RETRY_MS = 100;
const LOCK_MAX_WAIT_MS = 5000;

/** Thrown when the lease stays held past the wait deadline. Task 9 maps it to 409. */
export class ReleaseLockHeldError extends Error {
  constructor(waitedMs) {
    super(`The site release lock is held by another publish or rollback — gave up after waiting ${waitedMs}ms`);
    this.name = 'ReleaseLockHeldError';
    this.code = 'RELEASE_LOCK_HELD';
    this.status = 409;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Claim the lease, waiting up to `maxWaitMs`. When the document exists and is
 * held, the filter matches nothing and the upsert tries to insert a second
 * document with the same `_id`: E11000 is the "held" signal. Any other error
 * is real and propagates.
 */
async function acquireLease({ maxWaitMs, retryMs }) {
  const deadline = Date.now() + maxWaitMs;
  const token = randomUUID();

  for (;;) {
    const now = new Date();
    try {
      await ReleaseLock.findOneAndUpdate(
        { _id: LOCK_ID, $or: [{ holder: null }, { expiresAt: { $lte: now } }] },
        {
          $set: {
            holder: token,
            holderPid: process.pid,
            acquiredAt: now,
            expiresAt: new Date(now.getTime() + LEASE_TTL_MS),
          },
        },
        { upsert: true, new: true }
      );
      return token;
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }

    if (Date.now() >= deadline) throw new ReleaseLockHeldError(maxWaitMs);
    await sleep(retryMs);
  }
}

/**
 * Free the lease only if this token still holds it. If nothing matched, the
 * lease expired while we held it and another process may own it now; clearing
 * it would hand a live holder's lock to whoever asks next.
 */
async function releaseLease(token) {
  const res = await ReleaseLock.updateOne(
    { _id: LOCK_ID, holder: token },
    { $set: { holder: null, expiresAt: null } }
  );
  if (res.matchedCount === 0) {
    console.warn(
      `[siteRelease] release lock lease ${token} expired before release and is now held by someone else (or nobody); leaving it alone`
    );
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
 *
 * Requires an open mongoose connection. `maxWaitMs`/`retryMs` exist for tests;
 * production callers use the defaults.
 */
export async function withReleaseLock(fn, { maxWaitMs = LOCK_MAX_WAIT_MS, retryMs = LOCK_RETRY_MS } = {}) {
  const token = await acquireLease({ maxWaitMs, retryMs });
  try {
    return await fn();
  } finally {
    // A failed release must not replace fn's own result or error. The lease
    // then simply expires after LEASE_TTL_MS.
    await releaseLease(token).catch((err) => {
      console.error(`[siteRelease] failed to release lock lease ${token}: ${err.message}`);
    });
  }
}

export async function publishRelease({ outDir, releasesDir, currentLink, name, keep = DEFAULT_KEEP }) {
  // A build that produced no index.html produced nothing worth serving.
  // Checked before the lock: no reason to make anyone wait for a publish
  // that was always going to refuse.
  if (!existsSync(join(outDir, 'index.html'))) {
    throw new Error(`Build output at ${outDir} has no index.html — refusing to publish an empty release`);
  }

  return withReleaseLock(async () => {
    await mkdir(releasesDir, { recursive: true });
    const releasePath = join(releasesDir, name);
    await rename(outDir, releasePath);
    await repoint(currentLink, releasePath);

    await pruneReleases({ releasesDir, currentLink, keep });

    return releasePath;
  });
}

export async function rollbackTo({ releasesDir, currentLink, name }) {
  return withReleaseLock(async () => {
    const releasePath = join(releasesDir, name);
    const stats = await stat(releasePath).catch(() => null);
    if (!stats?.isDirectory()) {
      const err = new Error(`Release "${name}" not found`);
      err.status = 404;
      throw err;
    }
    await repoint(currentLink, releasePath);
    return releasePath;
  });
}

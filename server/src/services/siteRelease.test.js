// The symlink swap is the only thing standing between a bad build and a blank
// marketing site, so it gets tested against a real temp filesystem.

import { test, beforeEach, afterEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, readlink, symlink, utimes } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

import {
  releaseName,
  publishRelease,
  rollbackTo,
  listReleases,
  pruneReleases,
  withReleaseLock,
} from './siteRelease.js';

describe('siteRelease', () => {
  let root, outDir, releasesDir, currentLink;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'siterelease-'));
    outDir = join(root, 'out');
    releasesDir = join(root, 'releases');
    currentLink = join(root, 'current');
    await mkdir(outDir, { recursive: true });
    await mkdir(releasesDir, { recursive: true });
  });

  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  async function buildOutput(marker) {
    await writeFile(join(outDir, 'index.html'), marker);
  }

  /** A pid that is guaranteed dead: spawn a process and wait for it to exit. */
  async function deadPid() {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', 'process.exit(0)']);
      const pid = child.pid;
      child.on('error', reject);
      child.on('close', () => resolve(pid));
    });
  }

  test('releaseName is sortable and second-resolution', () => {
    assert.equal(releaseName(new Date('2026-09-10T12:00:00Z')), '20260910-120000');
    assert.ok(releaseName(new Date('2026-09-10T12:00:01Z')) > releaseName(new Date('2026-09-10T12:00:00Z')));
  });

  test('publishing moves the build in and points current at it', async () => {
    await buildOutput('v1');
    const path = await publishRelease({ outDir, releasesDir, currentLink, name: 'r1' });

    assert.equal(path, join(releasesDir, 'r1'));
    assert.equal(await readlink(currentLink), path);
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'v1');
    assert.equal(existsSync(outDir), false, 'the build output was moved, not copied');
  });

  test('a second publish repoints an EXISTING symlink', async () => {
    // ln -sfn over a live symlink is the whole atomicity story; if this needed
    // an unlink first there would be a window with no site at all.
    await buildOutput('v1');
    await publishRelease({ outDir, releasesDir, currentLink, name: 'r1' });

    await mkdir(outDir, { recursive: true });
    await buildOutput('v2');
    await publishRelease({ outDir, releasesDir, currentLink, name: 'r2' });

    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'v2');
  });

  test('old releases are pruned but the live one never is', async () => {
    for (const name of ['r1', 'r2', 'r3', 'r4']) {
      await mkdir(outDir, { recursive: true });
      await buildOutput(name);
      await publishRelease({ outDir, releasesDir, currentLink, name, keep: 3 });
    }
    const kept = await listReleases(releasesDir);
    assert.deepEqual(kept, ['r4', 'r3', 'r2']);
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'r4');
  });

  test('pruning protects the live release even when it does not sort as newest', async () => {
    // A release's name is not a reliable stand-in for "is it live" — rollback
    // can point `current` at an old one, and a build's own name need not sort
    // as "newest" either. Prune must trust readlink(current), not name order,
    // or it can delete what is actually serving the site.
    for (const name of ['r1', 'r2', 'r3']) {
      await mkdir(outDir, { recursive: true });
      await buildOutput(name);
      await publishRelease({ outDir, releasesDir, currentLink, name, keep: 10 });
    }
    // Point current at an old release, as a rollback would.
    await rollbackTo({ releasesDir, currentLink, name: 'r1' });

    // Publish a release whose name sorts BEFORE the existing ones (as if this
    // build's clock lagged) with a tight keep-window. Name-sort alone would
    // rank 'a-new' as the oldest of the bunch and prune it — even though it
    // is the one 'current' now points at, being the release this very call
    // just published.
    await mkdir(outDir, { recursive: true });
    await buildOutput('a-new');
    await publishRelease({ outDir, releasesDir, currentLink, name: 'a-new', keep: 1 });

    const live = await readlink(currentLink);
    assert.equal(live, join(releasesDir, 'a-new'));
    assert.equal(existsSync(live), true, 'the live release must survive its own publish\'s prune');
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'a-new');

    // r1 and r2 are neither live nor within the sorted top-keep bucket, so
    // normal pruning still removes them.
    assert.equal(existsSync(join(releasesDir, 'r1')), false, 'non-live releases are still pruned');
    assert.equal(existsSync(join(releasesDir, 'r2')), false, 'non-live releases are still pruned');
  });

  test('rollback repoints current without rebuilding', async () => {
    for (const name of ['r1', 'r2']) {
      await mkdir(outDir, { recursive: true });
      await buildOutput(name);
      await publishRelease({ outDir, releasesDir, currentLink, name });
    }
    await rollbackTo({ releasesDir, currentLink, name: 'r1' });
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'r1');
  });

  test('rolling back to a release that is gone refuses and leaves current alone', async () => {
    await buildOutput('v1');
    await publishRelease({ outDir, releasesDir, currentLink, name: 'r1' });
    await assert.rejects(() => rollbackTo({ releasesDir, currentLink, name: 'nope' }), /not found/i);
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'v1');
  });

  test('publishing an empty build output refuses before touching current', async () => {
    // An empty out/ means the build produced nothing. Swapping to it would
    // serve a blank site, which is exactly the failure this design forbids.
    await buildOutput('v1');
    await publishRelease({ outDir, releasesDir, currentLink, name: 'r1' });

    await mkdir(outDir, { recursive: true });
    await assert.rejects(
      () => publishRelease({ outDir, releasesDir, currentLink, name: 'r2' }),
      /empty|index\.html/i
    );
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'v1');
  });

  test('listReleases on a fresh install is empty rather than an error', async () => {
    assert.deepEqual(await listReleases(join(root, 'nothing-here')), []);
  });

  test('pruneReleases skips entirely when current cannot be read as a symlink — never guess what is live', async () => {
    // Seeded directly on disk: publishRelease's own repoint would immediately
    // turn `current` back into a valid symlink before prune ever ran, so an
    // unreadable-current corruption can only be observed below the public API.
    for (const name of ['r1', 'r2', 'r3', 'r4']) {
      await mkdir(join(releasesDir, name), { recursive: true });
      await writeFile(join(releasesDir, name, 'index.html'), name);
    }
    // A regular file where a symlink is expected: readlink throws EINVAL, not
    // ENOENT — the branch that must refuse to prune rather than guess.
    await writeFile(currentLink, 'not a symlink');

    await pruneReleases({ releasesDir, currentLink, keep: 1 });

    for (const name of ['r1', 'r2', 'r3', 'r4']) {
      assert.equal(existsSync(join(releasesDir, name)), true, `${name} must survive when current is unreadable`);
    }
  });

  test('withReleaseLock: a second acquirer waits for the first to release', async () => {
    const order = [];
    const first = withReleaseLock(releasesDir, async () => {
      order.push('first-start');
      await new Promise((r) => setTimeout(r, 300));
      order.push('first-end');
    });
    // Let `first` actually win the lock before `second` tries.
    await new Promise((r) => setTimeout(r, 20));
    const second = withReleaseLock(releasesDir, async () => {
      order.push('second-start');
    });

    await Promise.all([first, second]);
    assert.deepEqual(order, ['first-start', 'first-end', 'second-start']);
  });

  test('withReleaseLock: a lock owned by a dead pid is broken and acquired', async () => {
    const pid = await deadPid();
    const lockPath = join(releasesDir, '..', '.release-lock');
    await mkdir(lockPath); // simulates a lock abandoned by a crashed holder
    await writeFile(join(lockPath, 'owner.json'), JSON.stringify({ token: 'stale-token', pid }));

    const start = Date.now();
    await withReleaseLock(releasesDir, async () => {});
    const elapsed = Date.now() - start;

    // Breaking a dead-pid lock is immediate; only an unbroken lock would fall
    // through to the ~5s bounded wait-and-timeout path.
    assert.ok(elapsed < 2000, `dead-pid lock should be broken immediately, took ${elapsed}ms`);
    assert.equal(existsSync(lockPath), false, 'the lock is released after use');
  });

  test('withReleaseLock: a lock owned by a LIVE pid is not broken, even backdated past the old threshold', async () => {
    // This is the test that proves the earlier mtime-only staleness bug is
    // closed: a lock this old used to be broken purely on age. Now it must
    // survive as long as its owning pid is actually alive.
    const lockPath = join(releasesDir, '..', '.release-lock');
    await mkdir(lockPath);
    await writeFile(join(lockPath, 'owner.json'), JSON.stringify({ token: 'someone-elses-token', pid: process.pid }));
    const longAgo = new Date(Date.now() - 5 * 60 * 1000); // well past the old 60s mtime threshold
    await utimes(lockPath, longAgo, longAgo);

    await assert.rejects(
      () => withReleaseLock(releasesDir, async () => {}),
      /held|timed out/i
    );
    // Never broken — still there, still owned by someone else's token.
    assert.equal(existsSync(lockPath), true, 'a live holder\'s lock must never be broken, however long it has been held');
    const owner = JSON.parse(await readFile(join(lockPath, 'owner.json'), 'utf8'));
    assert.equal(owner.token, 'someone-elses-token');
  });

  test('withReleaseLock: release does not remove a lock whose token is not its own', async () => {
    const lockPath = join(releasesDir, '..', '.release-lock');
    const ownerPath = join(lockPath, 'owner.json');

    // Inside the critical section, simulate another process having broken
    // this holder's lock and re-acquired it under a different token.
    await withReleaseLock(releasesDir, async () => {
      await writeFile(ownerPath, JSON.stringify({ token: 'not-mine', pid: process.pid }));
    });

    // Release must see the token mismatch and leave the (successor's) lock
    // alone rather than deleting it.
    assert.equal(existsSync(lockPath), true, 'a lock whose token changed under us must not be deleted on release');
    const owner = JSON.parse(await readFile(ownerPath, 'utf8'));
    assert.equal(owner.token, 'not-mine');
  });

  test('withReleaseLock: releases the lock even when fn throws', async () => {
    const lockPath = join(releasesDir, '..', '.release-lock');
    await assert.rejects(
      () => withReleaseLock(releasesDir, async () => { throw new Error('boom'); }),
      /boom/
    );
    assert.equal(existsSync(lockPath), false, 'the lock must not be left behind after a throw');

    // A prompt second acquire proves the lock was actually released, not just
    // eventually broken as stale after the multi-second wait.
    const start = Date.now();
    await withReleaseLock(releasesDir, async () => {});
    assert.ok(Date.now() - start < 1000, 'lock was released promptly, not left for the stale-timeout path');
  });
});

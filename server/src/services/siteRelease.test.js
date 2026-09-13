// The symlink swap is the only thing standing between a bad build and a blank
// marketing site, so it gets tested against a real temp filesystem. The
// release lock is a MongoDB lease, so publish/rollback/lock tests also need a
// real (in-memory) database.

import { test, before, after, beforeEach, afterEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, readlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('siteRelease', () => {
  let mongoServer, ReleaseLock;
  let releaseName, publishRelease, rollbackTo, listReleases, pruneReleases, withReleaseLock, ReleaseLockHeldError;
  let root, outDir, releasesDir, currentLink;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    ReleaseLock = (await import('../models/ReleaseLock.js')).default;
    ({
      releaseName, publishRelease, rollbackTo, listReleases, pruneReleases, withReleaseLock, ReleaseLockHeldError,
    } = await import('./siteRelease.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await ReleaseLock.deleteMany({});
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

  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  const lockDoc = () => ReleaseLock.findById('site-release').lean();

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

  test('withReleaseLock: two concurrent acquirers never run their critical sections at the same time', async () => {
    // Without this test a lock that excludes nobody passes every other test.
    let active = 0;
    let maxActive = 0;
    const ran = [];
    const critical = (label) => async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      assert.equal(active, 1, `${label} entered while another holder was inside`);
      await delay(150); // long enough that an unserialized pair would overlap
      ran.push(label);
      active -= 1;
    };

    await Promise.all([withReleaseLock(critical('a')), withReleaseLock(critical('b'))]);

    assert.deepEqual([...ran].sort(), ['a', 'b'], 'both callers ran');
    assert.equal(maxActive, 1, 'never more than one holder inside at once');
    assert.equal((await lockDoc()).holder, null, 'the lease is free afterwards');
  });

  test('withReleaseLock: a second acquirer waits for the first to release', async () => {
    const order = [];
    const first = withReleaseLock(async () => {
      order.push('first-start');
      await delay(300);
      order.push('first-end');
    });
    // Let `first` actually win the lock before `second` tries.
    await delay(20);
    const second = withReleaseLock(async () => {
      order.push('second-start');
    });

    await Promise.all([first, second]);
    assert.deepEqual(order, ['first-start', 'first-end', 'second-start']);
  });

  test('withReleaseLock: an expired lease is taken over', async () => {
    // Simulates a holder that crashed mid-critical-section and never released.
    await ReleaseLock.create({
      _id: 'site-release',
      holder: 'crashed-holder',
      holderPid: 999999,
      acquiredAt: new Date(Date.now() - 120000),
      expiresAt: new Date(Date.now() - 60000),
    });

    let holderInside;
    const start = Date.now();
    await withReleaseLock(async () => { holderInside = (await lockDoc()).holder; });

    assert.ok(Date.now() - start < 1000, 'an expired lease is taken at once, not after the wait deadline');
    assert.ok(holderInside && holderInside !== 'crashed-holder', 'the new acquirer held the lease under its own token');
    assert.equal((await lockDoc()).holder, null, 'and released it afterwards');
  });

  test('withReleaseLock: an unexpired lease held by another token is not taken over', async () => {
    const expiresAt = new Date(Date.now() + 60000);
    await ReleaseLock.create({ _id: 'site-release', holder: 'someone-elses-token', expiresAt });

    let ran = false;
    await assert.rejects(
      () => withReleaseLock(async () => { ran = true; }, { maxWaitMs: 300, retryMs: 50 }),
      (err) => err instanceof ReleaseLockHeldError && err.code === 'RELEASE_LOCK_HELD' && /held/i.test(err.message)
    );

    assert.equal(ran, false, 'the waiter never entered the critical section');
    const doc = await lockDoc();
    assert.equal(doc.holder, 'someone-elses-token', 'the live lease is untouched');
    assert.equal(doc.expiresAt.getTime(), expiresAt.getTime());
  });

  test('withReleaseLock: release does not clear a lease now held by a different token', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const theirExpiry = new Date(Date.now() + 60000);

    // Inside the critical section, simulate this holder's lease having expired
    // and another process having taken it under its own token.
    await withReleaseLock(async () => {
      await ReleaseLock.updateOne(
        { _id: 'site-release' },
        { $set: { holder: 'not-mine', expiresAt: theirExpiry } }
      );
    });

    const doc = await lockDoc();
    assert.equal(doc.holder, 'not-mine', 'the successor still holds its lease');
    assert.equal(doc.expiresAt.getTime(), theirExpiry.getTime());
    assert.equal(warn.mock.callCount(), 1, 'the lost lease is reported');
    assert.match(warn.mock.calls[0].arguments[0], /expired before release/);
  });

  test('withReleaseLock: releases the lease when fn throws, and the throw propagates', async () => {
    await assert.rejects(
      () => withReleaseLock(async () => { throw new Error('boom'); }),
      /boom/
    );
    assert.equal((await lockDoc()).holder, null, 'the lease must not be left held after a throw');

    // A prompt second acquire proves it was released, not left to expire.
    const start = Date.now();
    await withReleaseLock(async () => {});
    assert.ok(Date.now() - start < 1000, 'lease was released promptly');
  });
});

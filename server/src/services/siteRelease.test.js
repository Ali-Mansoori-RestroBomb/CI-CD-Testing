// The symlink swap is the only thing standing between a bad build and a blank
// marketing site, so it gets tested against a real temp filesystem.

import { test, beforeEach, afterEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, readlink, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { releaseName, publishRelease, rollbackTo, listReleases } from './siteRelease.js';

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
});

// Controller-level rollback tests, matching the style of
// dynoToken.middleware.test.js / siteRelease.test.js. rollbackTo now needs an
// open mongoose connection for its MongoDB release lease, so this suite spins
// up mongodb-memory-server and imports every module that touches a model
// inside `before`, after `mongoose.connect` — never at module top level.

import { test, before, after, beforeEach, afterEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('cms rollback', () => {
  let mongoServer, ReleaseLock, publishRelease, ctrl;
  let root, releasesDir, currentLink;

  const editor = { id: 'e1', role: 'root', permissions: [] };
  const writer = { id: 'w1', role: 'support', permissions: ['content'] };

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    ReleaseLock = (await import('../models/ReleaseLock.js')).default;
    ({ publishRelease } = await import('../services/siteRelease.js'));
    ctrl = await import('./cms.controller.js');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await ReleaseLock.deleteMany({});
    root = await mkdtemp(join(tmpdir(), 'cmsrollback-'));
    releasesDir = join(root, 'releases');
    currentLink = join(root, 'current');
    process.env.WEBSITE_RELEASES_DIR = releasesDir;
    process.env.WEBSITE_CURRENT_LINK = currentLink;

    for (const name of ['r1', 'r2']) {
      const outDir = join(root, 'out');
      await mkdir(outDir, { recursive: true });
      await writeFile(join(outDir, 'index.html'), name);
      await publishRelease({ outDir, releasesDir, currentLink, name });
    }
  });

  afterEach(async () => {
    delete process.env.WEBSITE_RELEASES_DIR;
    delete process.env.WEBSITE_CURRENT_LINK;
    await rm(root, { recursive: true, force: true });
  });

  function fakeRes() {
    return {
      _status: 200, _body: undefined,
      status(s) { this._status = s; return this; },
      json(b) { this._body = b; return this; },
    };
  }

  test('releases are listed newest first with the live one marked', async () => {
    const res = fakeRes();
    await ctrl.listReleases({ user: editor }, res, () => {});
    assert.deepEqual(res._body.releases.map((r) => r.name), ['r2', 'r1']);
    assert.equal(res._body.releases[0].current, true);
    assert.equal(res._body.releases[1].current, false);
  });

  test('an editor can roll back, and the served content changes', async () => {
    const res = fakeRes();
    await ctrl.rollback({ params: { name: 'r1' }, user: editor }, res, () => {});
    assert.equal(res._status, 200);
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'r1');
  });

  test('a writer cannot roll back the site', async () => {
    const res = fakeRes();
    await ctrl.rollback({ params: { name: 'r1' }, user: writer }, res, () => {});
    assert.equal(res._status, 403);
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'r2', 'nothing moved');
  });

  test('rolling back to a name that does not exist is 404', async () => {
    const res = fakeRes();
    await ctrl.rollback({ params: { name: 'r99' }, user: editor }, res, () => {});
    assert.equal(res._status, 404);
  });

  test('a name with path traversal in it is refused', async () => {
    const res = fakeRes();
    await ctrl.rollback({ params: { name: '../../etc' }, user: editor }, res, () => {});
    assert.equal(res._status, 400);
  });

  test('rollback hits a held lease and returns 409', async () => {
    // Hold the lease with a foreign token so rollbackTo's own attempt to
    // acquire it waits the production default (~5s) and gives up. That wait
    // is intentional per the addendum — no shortened lock path for tests.
    await ReleaseLock.updateOne(
      { _id: 'site-release' },
      { $set: { holder: 'someone-elses-token', expiresAt: new Date(Date.now() + 60000) } },
      { upsert: true }
    );
    const res = fakeRes();
    await ctrl.rollback({ params: { name: 'r1' }, user: editor }, res, () => {});
    assert.equal(res._status, 409);
    assert.equal(await readFile(join(currentLink, 'index.html'), 'utf8'), 'r2', 'nothing moved');
  });
});

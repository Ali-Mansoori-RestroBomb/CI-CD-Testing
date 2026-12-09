// Two properties matter here. One build runs at a time, and a run of publishes
// collapses into a single rebuild rather than a queue of identical ones.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('siteBuild.service', () => {
  let mongoServer, SiteBuild, svc;
  const adminId = new mongoose.Types.ObjectId();

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SiteBuild = (await import('../models/SiteBuild.js')).default;
    svc = await import('./siteBuild.service.js');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await SiteBuild.deleteMany({});
  });

  test('enqueue creates a pending build', async () => {
    const build = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'published wrong-orders' });
    assert.equal(build.status, 'pending');
    assert.equal(build.reason, 'published wrong-orders');
  });

  test('publishes during a pending build coalesce into one', async () => {
    const first = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const second = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'two' });
    assert.equal(String(first._id), String(second._id));
    assert.equal(await SiteBuild.countDocuments({ status: 'pending' }), 1);
  });

  test('a publish during a RUNNING build queues a fresh one', async () => {
    // The running build already read its content. A publish after that read
    // needs its own rebuild or the post never reaches the site.
    const first = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    await svc.claimNextBuild({ runnerId: 'runner-a' });
    const second = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'two' });
    assert.notEqual(String(first._id), String(second._id));
  });

  test('exactly one of two racing runners claims a build', async () => {
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const [a, b] = await Promise.all([
      svc.claimNextBuild({ runnerId: 'runner-a' }),
      svc.claimNextBuild({ runnerId: 'runner-b' }),
    ]);
    const winners = [a, b].filter(Boolean);
    assert.equal(winners.length, 1);
    assert.equal(winners[0].status, 'running');
    assert.ok(winners[0].startedAt instanceof Date);
  });

  test('claiming an empty queue returns null rather than throwing', async () => {
    assert.equal(await svc.claimNextBuild({ runnerId: 'runner-a' }), null);
  });

  test('a failed build records its log and never reports success', async () => {
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const claimed = await svc.claimNextBuild({ runnerId: 'runner-a' });
    const done = await svc.finishBuild({
      buildId: claimed._id,
      status: 'failed',
      log: 'Error: Module not found',
    });
    assert.equal(done.status, 'failed');
    assert.match(done.log, /Module not found/);
    assert.equal(done.releasePath, '');
    assert.ok(done.finishedAt instanceof Date);
  });

  test('a successful build records the release it swapped to', async () => {
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const claimed = await svc.claimNextBuild({ runnerId: 'runner-a' });
    const done = await svc.finishBuild({
      buildId: claimed._id,
      status: 'succeeded',
      log: 'ok',
      releasePath: '/var/www/restrobomb/website/releases/20260910-120000',
    });
    assert.equal(done.status, 'succeeded');
    assert.match(done.releasePath, /releases\/20260910-120000$/);
  });

  test('the log is truncated so one broken build cannot bloat the document', async () => {
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const claimed = await svc.claimNextBuild({ runnerId: 'runner-a' });
    const done = await svc.finishBuild({ buildId: claimed._id, status: 'failed', log: 'x'.repeat(100000) });
    assert.ok(done.log.length <= 20000, `log kept at ${done.log.length} chars`);
  });

  test('latestBuild returns the newest build whatever its status', async () => {
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const claimed = await svc.claimNextBuild({ runnerId: 'runner-a' });
    await svc.finishBuild({ buildId: claimed._id, status: 'failed', log: 'boom' });
    const newest = await svc.latestBuild();
    assert.equal(newest.status, 'failed');
  });

  test('recordBuildPgid stores the process-group id on the build', async () => {
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const claimed = await svc.claimNextBuild({ runnerId: 'runner-a' });
    const updated = await svc.recordBuildPgid({ buildId: claimed._id, pgid: 999999999 });
    assert.equal(updated.pgid, 999999999);
  });

  test('reclaimOrphanedBuilds fails a build stranded in running and explains why', async () => {
    // Simulates a runner that died mid-build: the build was claimed (status
    // 'running') but nothing ever called finishBuild on it.
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    const claimed = await svc.claimNextBuild({ runnerId: 'runner-a' });
    // A sentinel far past any real pid_max, not a "plausible" pid like 4242 —
    // reclaimOrphanedBuilds sends SIGKILL to -pgid for real, and this must
    // not risk hitting an actual process group on whatever machine runs this.
    await svc.recordBuildPgid({ buildId: claimed._id, pgid: 999999999 });

    const count = await svc.reclaimOrphanedBuilds();
    assert.equal(count, 1);

    const after = await SiteBuild.findById(claimed._id);
    assert.equal(after.status, 'failed');
    assert.ok(after.finishedAt instanceof Date);
    assert.match(after.log, /reclaimed after a runner restart/i);
  });

  test('reclaimOrphanedBuilds is a no-op when nothing is stranded', async () => {
    await svc.enqueueBuild({ triggeredBy: adminId, reason: 'one' });
    // Left pending, never claimed — reclaim only touches 'running' builds.
    assert.equal(await svc.reclaimOrphanedBuilds(), 0);
    assert.equal(await SiteBuild.countDocuments({ status: 'pending' }), 1);
  });

  test('a preview never coalesces into a pending live build; previews coalesce with each other', async () => {
    const live = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'applied /faq' });
    const preview = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'preview /faq', kind: 'preview' });
    const again = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'preview /glossary', kind: 'preview' });
    assert.notEqual(String(live._id), String(preview._id));
    assert.equal(String(preview._id), String(again._id));
    assert.equal(live.kind, 'live');
    assert.equal(preview.kind, 'preview');
  });

  test('a pending live build is claimed before an older pending preview', async () => {
    await svc.enqueueBuild({ reason: 'preview first', kind: 'preview' });
    await new Promise((r) => setTimeout(r, 5));
    await svc.enqueueBuild({ reason: 'live second' });
    assert.equal((await svc.claimNextBuild({ runnerId: 'runner-a' })).kind, 'live');
    assert.equal((await svc.claimNextBuild({ runnerId: 'runner-a' })).kind, 'preview');
    assert.equal(await svc.claimNextBuild({ runnerId: 'runner-a' }), null);
  });

  test('a build written before kinds existed counts as live', async () => {
    const now = new Date();
    await SiteBuild.collection.insertOne({ status: 'pending', reason: 'legacy', createdAt: now, updatedAt: now });
    const coalesced = await svc.enqueueBuild({ reason: 'new publish' });
    assert.equal(coalesced.reason, 'legacy');
    assert.equal(await SiteBuild.countDocuments({}), 1);
    assert.equal((await svc.claimNextBuild({ runnerId: 'runner-a' })).reason, 'legacy');
  });

  test('latestBuild can be asked for one kind', async () => {
    await svc.enqueueBuild({ reason: 'live' });
    await new Promise((r) => setTimeout(r, 5));
    await svc.enqueueBuild({ reason: 'preview', kind: 'preview', pageId: new mongoose.Types.ObjectId() });
    assert.equal((await svc.latestBuild()).reason, 'preview');
    assert.equal((await svc.latestBuild({ kind: 'live' })).reason, 'live');
    assert.equal((await svc.latestBuild({ kind: 'preview' })).reason, 'preview');
  });

  test('an unknown build kind is refused', async () => {
    await assert.rejects(() => svc.enqueueBuild({ kind: 'staging' }), /unknown build kind/);
  });
});

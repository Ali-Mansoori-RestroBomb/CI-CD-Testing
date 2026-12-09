import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('menu extraction runner', () => {
  let mongoServer, MenuExtraction, runner, deps;
  const rid = new mongoose.Types.ObjectId();
  const ok = (cost = 0.002) => ({ ok: true, page_quality: { legible: true, issues: [] }, categories: [],
    items: [{ ref: 'i1', name: 'Tikka' }], usage: { cost_usd: cost, tokens_in: 10, tokens_out: 5 } });

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    MenuExtraction = (await import('../../models/MenuExtraction.js')).default;
    runner = await import('./runner.js');
    ({ deps } = await import('./deps.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await MenuExtraction.deleteMany({}); });

  const makeJob = (n = 1, over = {}) => MenuExtraction.create({
    restaurantId: rid,
    files: Array.from({ length: n }, (_, i) => ({ name: `p${i}.jpg`, mime: 'image/jpeg', queuedAt: new Date() })),
    ...over,
  });

  test('success stores result, usage, totals and moves the job to review', async () => {
    const calls = [];
    deps.extract = async (body) => { calls.push(body); return ok(); };
    const job = await makeJob(2);
    await runner.runJob(job._id, [Buffer.from('a'), Buffer.from('b')]);
    const after = await MenuExtraction.findById(job._id).lean();
    assert.equal(after.status, 'review');
    assert.deepEqual(after.files.map((f) => f.status), ['done', 'done']);
    assert.equal(after.files[0].result.items[0].name, 'Tikka');
    assert.equal(after.files[0].attempts, 1);
    assert.ok(Math.abs(after.totals.costUsd - 0.004) < 1e-9);
    calls.sort((a, b) => a.file_index - b.file_index); // workers run concurrently; call order is not file order
    assert.equal(calls[0].data_b64, Buffer.from('a').toString('base64'));
    assert.equal(calls[0].mime_type, 'image/jpeg');
    assert.equal(calls[1].file_index, 1);
  });

  test('brain failure codes and unreachable brain become failed files', async () => {
    const answers = [{ ok: false, error_code: 'unreadable', issues: ['blur'] }, null];
    deps.extract = async (body) => answers[body.file_index];
    const job = await makeJob(2);
    await runner.runJob(job._id, [Buffer.from('a'), Buffer.from('b')]);
    const after = await MenuExtraction.findById(job._id).lean();
    assert.deepEqual(after.files.map((f) => [f.status, f.error]), [['failed', 'unreadable'], ['failed', 'brain_unreachable']]);
    assert.deepEqual(after.files[0].issues, ['blur']);
    assert.equal(after.status, 'review');
  });

  test('a thrown extract is brain_unreachable, not a crash', async () => {
    deps.extract = async () => { throw new Error('boom'); };
    const job = await makeJob(1);
    await runner.runJob(job._id, [Buffer.from('a')]);
    assert.equal((await MenuExtraction.findById(job._id).lean()).files[0].error, 'brain_unreachable');
  });

  test('per-job cap: files after the job reaches $0.50 fail with budget, no call made', async () => {
    let n = 0;
    deps.extract = async () => { n++; return ok(); };
    const job = await makeJob(1, { totals: { costUsd: 0.5 } });
    await runner.runJob(job._id, [Buffer.from('a')]);
    const after = await MenuExtraction.findById(job._id).lean();
    assert.equal(n, 0);
    assert.equal(after.files[0].error, 'budget');
  });

  test('at most 3 files in flight', async () => {
    let inFlight = 0; let peak = 0;
    deps.extract = async () => { inFlight++; peak = Math.max(peak, inFlight); await new Promise((r) => setTimeout(r, 20)); inFlight--; return ok(); };
    const job = await makeJob(7);
    await runner.runJob(job._id, Array.from({ length: 7 }, () => Buffer.from('x')));
    assert.equal(peak, 3);
  });

  test('sweepStale fails old extracting and queued files and finalizes', async () => {
    const old = new Date(Date.now() - 11 * 60 * 1000);
    const job = await MenuExtraction.create({ restaurantId: rid, files: [
      { name: 'a', status: 'extracting', startedAt: old },
      { name: 'b', status: 'queued', queuedAt: old },
      { name: 'c', status: 'done', result: { items: [] } },
    ] });
    const fresh = await MenuExtraction.create({ restaurantId: rid, files: [{ name: 'd', status: 'extracting', startedAt: new Date() }] });
    const n = await runner.sweepStale();
    assert.equal(n, 2);
    const after = await MenuExtraction.findById(job._id).lean();
    assert.deepEqual(after.files.map((f) => f.error), ['interrupted', 'interrupted', null]);
    assert.equal(after.status, 'review');
    assert.equal((await MenuExtraction.findById(fresh._id).lean()).status, 'extracting');
  });

  test('sweepStale finalizes an extracting job whose files are all terminal', async () => {
    const orphan = await MenuExtraction.create({ restaurantId: rid, files: [
      { name: 'a', status: 'done', result: { items: [] } },
      { name: 'b', status: 'failed', error: 'unreadable' },
    ] });
    const running = await MenuExtraction.create({ restaurantId: rid, files: [
      { name: 'c', status: 'done', result: { items: [] } },
      { name: 'd', status: 'extracting', startedAt: new Date() },
    ] });
    await runner.sweepStale();
    assert.equal((await MenuExtraction.findById(orphan._id).lean()).status, 'review');
    assert.equal((await MenuExtraction.findById(running._id).lean()).status, 'extracting');
  });

  test('sweepStale reverts stale committing (with cleanup) and stale undoing jobs, leaves fresh ones', async () => {
    const MenuItem = (await import('../../models/MenuItem.js')).default;
    const ConnectImport = (await import('../../models/ConnectImport.js')).default;
    const ci = await ConnectImport.create({ restaurantId: rid, posSource: 'photo', status: 'ingesting' });
    await MenuItem.create({ restaurantId: rid, name: 'Orphan', category: 'X', price: 1, dataOrigin: { kind: 'photo', importId: ci._id, importedAt: new Date() } });
    const stale = await makeJob(1, { status: 'committing', 'commit.connectImportId': ci._id });
    const undoing = await makeJob(1, { status: 'undoing' });
    const fresh = await makeJob(1, { status: 'committing' });
    const old = new Date(Date.now() - 11 * 60 * 1000);
    await MenuExtraction.collection.updateMany({ _id: { $in: [stale._id, undoing._id] } }, { $set: { updatedAt: old } });
    await runner.sweepStale();
    const s = await MenuExtraction.findById(stale._id).lean();
    assert.equal(s.status, 'review');
    assert.equal(s.commit?.connectImportId, undefined);
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid }), 0);
    assert.equal((await ConnectImport.findById(ci._id).lean()).status, 'failed');
    assert.equal((await MenuExtraction.findById(undoing._id).lean()).status, 'committed');
    assert.equal((await MenuExtraction.findById(fresh._id).lean()).status, 'committing');
  });
});

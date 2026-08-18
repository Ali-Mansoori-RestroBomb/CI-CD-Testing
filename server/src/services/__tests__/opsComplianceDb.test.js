import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('loadComplianceItems', () => {
  let mongod, OpsRun, OpsTask, loadComplianceItems, mine, theirs;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    OpsRun = (await import('../../models/OpsRun.js')).default;
    OpsTask = (await import('../../models/OpsTask.js')).default;
    ({ loadComplianceItems } = await import('../opsCompliance.service.js'));
    mine = new mongoose.Types.ObjectId();
    theirs = new mongoose.Types.ObjectId();

    await OpsRun.create([
      { restaurantId: mine, processId: new mongoose.Types.ObjectId(), date: '2026-08-17', entries: [
        { taskId: new mongoose.Types.ObjectId(), label: 'Mine A', status: 'done' },
        { taskId: new mongoose.Types.ObjectId(), label: 'Mine B', status: 'pending' },
      ] },
      // Another outlet, same day — must MISS the query, not be filtered after.
      { restaurantId: theirs, processId: new mongoose.Types.ObjectId(), date: '2026-08-17', entries: [
        { taskId: new mongoose.Types.ObjectId(), label: 'Theirs', status: 'done' },
      ] },
      // Mine, but outside the range.
      { restaurantId: mine, processId: new mongoose.Types.ObjectId(), date: '2026-07-01', entries: [
        { taskId: new mongoose.Types.ObjectId(), label: 'Too old', status: 'done' },
      ] },
    ]);

    await OpsTask.create([
      { restaurantId: mine, title: 'My task', dueYmd: '2026-08-17', status: 'submitted' },
      { restaurantId: theirs, title: 'Their task', dueYmd: '2026-08-17', status: 'submitted' },
      { restaurantId: mine, title: 'Out of range', dueYmd: '2026-09-30', status: 'open' },
    ]);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  test('loads both sources for one outlet, inside the range only', async () => {
    const items = await loadComplianceItems(mine, '2026-08-01', '2026-08-31', '2026-08-18');
    const labels = items.map((i) => i.label).sort();
    // 3 items from 2 sources across 1 day — different numbers on purpose.
    assert.deepEqual(labels, ['Mine A', 'Mine B', 'My task']);
    assert.equal(items.filter((i) => i.source === 'checklist').length, 2);
    assert.equal(items.filter((i) => i.source === 'task').length, 1);
  });

  test("another outlet's work never appears", async () => {
    const items = await loadComplianceItems(mine, '2026-08-01', '2026-08-31', '2026-08-18');
    assert.ok(!items.some((i) => i.label.startsWith('Their')), 'cross-tenant leak');
  });

  test('the other outlet sees only its own', async () => {
    // The contrast case: without it, a query that returned nothing at all
    // would satisfy the test above.
    const items = await loadComplianceItems(theirs, '2026-08-01', '2026-08-31', '2026-08-18');
    assert.deepEqual(items.map((i) => i.label).sort(), ['Their task', 'Theirs']);
  });
});

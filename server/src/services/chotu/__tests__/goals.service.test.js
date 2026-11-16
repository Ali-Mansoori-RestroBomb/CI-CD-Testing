
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
let ChotuGoal;
let svc;

const restaurantId = new mongoose.Types.ObjectId();
const ownerId = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    instance: { launchTimeout: 60000 },
  });
  await mongoose.connect(mongod.getUri());

  ChotuGoal = (await import('../../../models/ChotuGoal.js')).default;
  svc = await import('../goals.service.js');

  await ChotuGoal.init();
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await ChotuGoal.deleteMany({});
});

const validGoal = (overrides = {}) => ({
  type: 'revenue',
  title: 'Reach monthly revenue target',
  target: 100000,
  unit: 'INR',
  startDay: '2026-10-01',
  endDay: '2026-10-31',
  ...overrides,
});

describe('goals.service', () => {
  test('creates and lists a goal for the restaurant', async () => {
    const created = await svc.createGoal({
      restaurantId,
      createdBy: ownerId,
      ...validGoal(),
    });

    assert.equal(created.title, 'Reach monthly revenue target');
    assert.equal(created.status, 'active');
    assert.equal(created.progress.value, 0);

    const goals = await svc.listGoals({ restaurantId });
    assert.equal(goals.length, 1);
    assert.equal(goals[0].id, created.id);
  });

  test('rejects unsupported goal types', async () => {
    await assert.rejects(
      svc.createGoal({
        restaurantId,
        createdBy: ownerId,
        ...validGoal({ type: 'unknown' }),
      }),
      /Unsupported goal type/,
    );
  });

  test('rejects invalid calendar dates', async () => {
    await assert.rejects(
      svc.createGoal({
        restaurantId,
        createdBy: ownerId,
        ...validGoal({ startDay: '2026-02-30' }),
      }),
      /valid calendar day/,
    );
  });

  test('rejects an end date before the start date', async () => {
    await assert.rejects(
      svc.createGoal({
        restaurantId,
        createdBy: ownerId,
        ...validGoal({
          startDay: '2026-10-20',
          endDay: '2026-10-10',
        }),
      }),
      /endDay must be on or after startDay/,
    );
  });

  test('allows at most three active goals', async () => {
    for (let i = 1; i <= 3; i++) {
      await svc.createGoal({
        restaurantId,
        createdBy: ownerId,
        ...validGoal({ title: `Goal ${i}` }),
      });
    }

    await assert.rejects(
      svc.createGoal({
        restaurantId,
        createdBy: ownerId,
        ...validGoal({ title: 'Goal 4' }),
      }),
      (err) => err.statusCode === 409,
    );

    assert.equal(
      await ChotuGoal.countDocuments({ restaurantId, status: 'active' }),
      3,
    );
  });

  test('updates an active goal', async () => {
    const created = await svc.createGoal({
      restaurantId,
      createdBy: ownerId,
      ...validGoal(),
    });

    const updated = await svc.updateGoal({
      restaurantId,
      goalId: created.id,
      title: 'Updated target',
      target: 150000,
    });

    assert.equal(updated.title, 'Updated target');
    assert.equal(updated.target, 150000);
  });

  test('rejects edits that produce an invalid date range', async () => {
    const created = await svc.createGoal({
      restaurantId,
      createdBy: ownerId,
      ...validGoal(),
    });

    await assert.rejects(
      svc.updateGoal({
        restaurantId,
        goalId: created.id,
        startDay: '2026-11-01',
      }),
      /endDay must be on or after startDay/,
    );
  });

  test('archives a goal and frees an active slot', async () => {
    const created = await svc.createGoal({
      restaurantId,
      createdBy: ownerId,
      ...validGoal(),
    });

    const archived = await svc.archiveGoal({
      restaurantId,
      goalId: created.id,
    });

    assert.equal(archived.status, 'archived');

    const next = await svc.createGoal({
      restaurantId,
      createdBy: ownerId,
      ...validGoal({ title: 'Replacement goal' }),
    });

    assert.equal(next.status, 'active');
  });

  test('does not update a goal belonging to another restaurant', async () => {
    const created = await svc.createGoal({
      restaurantId,
      createdBy: ownerId,
      ...validGoal(),
    });

    const otherRestaurantId = new mongoose.Types.ObjectId();

    const result = await svc.updateGoal({
      restaurantId: otherRestaurantId,
      goalId: created.id,
      title: 'Should not update',
    });

    assert.equal(result, null);
  });
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import mongoose from 'mongoose';
import ChotuGoal from '../../../models/ChotuGoal.js';
import Order from '../../../models/Order.js';
import Restaurant from '../../../models/Restaurant.js';
import { recomputeGoalProgress } from '../goalProgress.service.js';

const restaurantId = '507f1f77bcf86cd799439011';
const goalId = '507f1f77bcf86cd799439012';

const restaurant = {
  _id: new mongoose.Types.ObjectId(restaurantId),
  settings: {
    timezone: 'Asia/Kolkata',
    businessDayStart: '00:00',
  },
};

function businessToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );

  return `${values.year}-${values.month}-${values.day}`;
}

function mockDatabase(t, goals, orderResponses = []) {
  const updates = [];
  let orderCall = 0;

  t.mock.method(Restaurant, 'findById', () => ({
    select() {
      return {
        lean: async () => restaurant,
      };
    },
  }));

  t.mock.method(ChotuGoal, 'find', () => ({
    lean: async () => goals,
  }));

  t.mock.method(ChotuGoal, 'updateOne', async (filter, update) => {
    updates.push({ filter, update });
    return { matchedCount: 1, modifiedCount: 1 };
  });

  t.mock.method(Order, 'find', () => {
    const response = orderResponses[orderCall] ?? [];
    orderCall += 1;

    return {
      select() {
        return {
          lean: async () => response,
        };
      },
    };
  });

  return { updates };
}

describe('goalProgress.service', () => {
  it('exports the recomputation function', () => {
    assert.equal(typeof recomputeGoalProgress, 'function');
  });

  it('rejects an invalid restaurant ID', async () => {
    await assert.rejects(
      recomputeGoalProgress('invalid-id'),
      /Invalid restaurantId/,
    );
  });

  it('returns zero processed when the restaurant does not exist', async (t) => {
    t.mock.method(Restaurant, 'findById', () => ({
      select() {
        return { lean: async () => null };
      },
    }));

    assert.deepEqual(
      await recomputeGoalProgress(restaurantId),
      { processed: 0 },
    );
  });

  it('calculates revenue and the required daily pace', async (t) => {
    const today = businessToday();

    const goal = {
      _id: goalId,
      restaurantId,
      type: 'revenue',
      target: 300000,
      startDay: '2026-10-01',
      endDay: '2026-10-31',
      status: 'active',
      params: {},
    };

    const { updates } = mockDatabase(t, [goal], [[
      {
        total: 100000,
        status: 'served',
        internal: { isInternal: false },
        payment: { status: 'paid' },
        tokenMintedAt: new Date(`${today}T06:00:00Z`),
      },
      {
        total: 110000,
        status: 'delivered',
        internal: { isInternal: false },
        payment: { status: 'paid' },
        tokenMintedAt: new Date(`${today}T07:00:00Z`),
      },
    ]]);

    await recomputeGoalProgress(restaurantId);

    assert.equal(updates.length, 1);

    const set = updates[0].update.$set;
    assert.equal(set['progress.value'], 210000);

    const remainingDays = Math.max(
      0,
      Math.floor(
        (Date.parse('2026-10-31T00:00:00Z') -
          Date.parse(`${today}T00:00:00Z`)) / 86400000,
      ) + 1,
    );

    assert.equal(
      set['progress.pace'],
      remainingDays > 0 ? 90000 / remainingDays : 0,
    );

    assert.ok(set['progress.computedAt'] instanceof Date);
  });

  it('does not assign numeric progress to custom goals', async (t) => {
    const goal = {
      _id: goalId,
      restaurantId,
      type: 'custom',
      startDay: '2026-10-01',
      endDay: '2026-10-31',
      status: 'active',
      params: {},
    };

    const { updates } = mockDatabase(t, [goal]);

    const result = await recomputeGoalProgress(restaurantId);

    assert.equal(result.processed, 0);
    assert.equal(updates.length, 0);
  });

  it('counts improved weeks for a configured weak weekday', async (t) => {
    const goal = {
      _id: goalId,
      restaurantId,
      type: 'weak_period',
      target: 100,
      startDay: '2026-10-01',
      endDay: '2026-12-31',
      status: 'active',
      params: {
        weekday: 'monday',
        baselineRevenue: 100,
      },
    };

    const orders = [
      ['2026-10-05', 150],
      ['2026-10-12', 120],
      ['2026-10-19', 80],
      ['2026-10-26', 130],
    ].map(([day, total]) => ({
      total,
      status: 'served',
      internal: { isInternal: false },
      payment: { status: 'paid' },
      tokenMintedAt: new Date(`${day}T06:00:00Z`),
    }));

    const { updates } = mockDatabase(t, [goal], [orders]);

    await recomputeGoalProgress(restaurantId);

    assert.equal(updates.length, 1);
    assert.equal(updates[0].update.$set['progress.value'], 3);
    assert.equal(updates[0].update.$set['progress.pace'], null);
  });

  it('counts an at-risk regular who returns during the goal period', async (t) => {
    const today = businessToday();

    const goal = {
      _id: goalId,
      restaurantId,
      type: 'regulars',
      startDay: '2026-10-01',
      endDay: '2026-12-31',
      status: 'active',
      params: { lookbackDays: 90 },
    };

    const historicalOrders = [
      {
        customerPhone: '9876543210',
        customerId: null,
        total: 500,
        status: 'served',
        internal: { isInternal: false },
        payment: { status: 'paid' },
        tokenMintedAt: new Date('2026-07-10T06:00:00Z'),
      },
      {
        customerPhone: '9876543210',
        customerId: null,
        total: 600,
        status: 'served',
        internal: { isInternal: false },
        payment: { status: 'paid' },
        tokenMintedAt: new Date('2026-07-25T06:00:00Z'),
      },
    ];

    const returnedOrders = [
      {
        customerPhone: '9876543210',
        customerId: null,
        total: 700,
        status: 'served',
        internal: { isInternal: false },
        payment: { status: 'paid' },
        tokenMintedAt: new Date(`${today}T06:00:00Z`),
      },
    ];

    const { updates } = mockDatabase(
      t,
      [goal],
      [historicalOrders, returnedOrders],
    );

    await recomputeGoalProgress(restaurantId);

    assert.equal(updates.length, 1);
    assert.equal(updates[0].update.$set['progress.value'], 1);
    assert.equal(updates[0].update.$set['progress.pace'], null);
  });
});
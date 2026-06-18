// server/src/config/plans.pnl.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasPlanFeature } from './plans.js';

describe('pnl plan feature', () => {
  test('growth tier has pnl', () => {
    assert.equal(hasPlanFeature({ plan: { tier: 'growth', isActive: true } }, 'pnl'), true);
  });
  test('starter tier does NOT have pnl', () => {
    assert.equal(hasPlanFeature({ plan: { tier: 'starter', isActive: true } }, 'pnl'), false);
  });
});

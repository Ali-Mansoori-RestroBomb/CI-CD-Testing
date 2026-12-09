import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

describe('Restaurant expense settings', () => {
  let Restaurant;
  before(async () => { ({ default: Restaurant } = await import('./Restaurant.js')); });

  it('defaults settings.expenses.approvalThreshold to 2000', () => {
    const r = new Restaurant({});
    assert.equal(r.settings.expenses.approvalThreshold, 2000);
  });

  it('accepts a custom threshold', () => {
    const r = new Restaurant({ settings: { expenses: { approvalThreshold: 5000 } } });
    assert.equal(r.settings.expenses.approvalThreshold, 5000);
  });
});

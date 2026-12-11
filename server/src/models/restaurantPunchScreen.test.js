import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

describe('Restaurant fastPos.punchScreen', () => {
  let Restaurant;
  before(async () => { ({ default: Restaurant } = await import('./Restaurant.js')); });

  it('defaults to standard', () => {
    const r = new Restaurant({});
    assert.equal(r.settings.fastPos.punchScreen, 'standard');
  });

  it('accepts super', () => {
    const r = new Restaurant({ settings: { fastPos: { punchScreen: 'super' } } });
    assert.equal(r.settings.fastPos.punchScreen, 'super');
  });

  it('rejects an unknown value', () => {
    assert.throws(() => {
      const r = new Restaurant({ settings: { fastPos: { punchScreen: 'ultra' } } });
      r.validateSync();
      if (r.errors) throw new Error('invalid');
    });
  });

  it('leaves sibling fastPos fields at their own defaults', () => {
    const r = new Restaurant({ settings: { fastPos: { punchScreen: 'super' } } });
    assert.equal(r.settings.fastPos.captureCustomer, true);
    assert.equal(r.settings.fastPos.showOffersOnSettle, true);
  });
});

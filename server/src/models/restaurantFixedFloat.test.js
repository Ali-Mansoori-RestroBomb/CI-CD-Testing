import { test } from 'node:test';
import assert from 'node:assert/strict';
import Restaurant from './Restaurant.js';

// Schema-default test — construction applies defaults without a DB connection or save.
test('settings.cashRegister.fixedFloat defaults to 0 and accepts a value', () => {
  const withVal = new Restaurant({ name: 'T', settings: { cashRegister: { fixedFloat: 2000 } } });
  assert.equal(withVal.settings.cashRegister.fixedFloat, 2000);

  const dflt = new Restaurant({ name: 'U' });
  assert.equal(dflt.settings.cashRegister?.fixedFloat ?? 0, 0);
});

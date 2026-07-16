// client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { isAffirmative, isNegative, resolveAddAction } from '../posVoiceLogic.js';

const MENU = [
  { _id: 'm3', name: 'Masala Chai' },
  { _id: 'm4', name: 'Veg Pizza', priceVariants: [{ key: 'reg', label: 'Regular', price: 100 }] },
];

describe('confirm words', () => {
  it('affirmatives', () => { for (const t of ['haan', 'haan ji', 'yes', 'confirm', 'theek hai', 'kar do']) assert.equal(isAffirmative(t), true, t); });
  it('negatives', () => { for (const t of ['nahi', 'no', 'cancel', 'ruko', 'rehne do']) assert.equal(isNegative(t), true, t); });
  it('neither for an item phrase', () => { assert.equal(isAffirmative('do cutting'), false); assert.equal(isNegative('do cutting'), false); });
});

describe('resolveAddAction', () => {
  it('add_line without variants → add', () => {
    const r = resolveAddAction(MENU, { action: 'add_line', itemId: 'm3', qty: 2 });
    assert.equal(r.kind, 'add'); assert.equal(r.item._id, 'm3'); assert.equal(r.qty, 2);
  });
  it('add_line WITH variants → variant (needs a tap)', () => {
    const r = resolveAddAction(MENU, { action: 'add_line', itemId: 'm4', qty: 1 });
    assert.equal(r.kind, 'variant'); assert.equal(r.item._id, 'm4');
  });
  it('clarify → clarify with candidates', () => {
    const r = resolveAddAction(MENU, { action: 'clarify', reason: 'ambiguous_item', candidates: [{ itemId: 'm3', name: 'Masala Chai' }] });
    assert.equal(r.kind, 'clarify'); assert.equal(r.candidates.length, 1);
  });
  it('unknown itemId → miss', () => {
    assert.equal(resolveAddAction(MENU, { action: 'add_line', itemId: 'zzz', qty: 1 }).kind, 'miss');
  });
});

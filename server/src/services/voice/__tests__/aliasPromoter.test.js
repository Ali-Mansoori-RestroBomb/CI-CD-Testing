import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAliasPromoter } from '../aliasPromoter.js';

function mocks({ count = 0, item = { name: 'BBQ Chicken', aliases: [] } } = {}) {
  const updates = [];
  return {
    updates,
    VoiceMiss: { countDocuments: async () => count },
    MenuItem: {
      findOne: () => ({ select: () => ({ lean: async () => item }) }),
      updateOne: async (q, u) => { updates.push(u); },
    },
  };
}

test('promotes after the threshold is reached', async () => {
  const m = mocks({ count: 2 });
  const p = createAliasPromoter({ ...m, threshold: 2 });
  const out = await p.maybePromote('r1', 'i1', 'barbeque wala chicken');
  assert.equal(out, 'barbeque wala chicken');
  assert.deepEqual(m.updates[0], { $addToSet: { aliases: 'barbeque wala chicken' } });
});

test('below threshold / filler / long phrases / existing alias never promote', async () => {
  const below = createAliasPromoter({ ...mocks({ count: 1 }), threshold: 2 });
  assert.equal(await below.maybePromote('r1', 'i1', 'barbeque chicken'), null);
  const p = createAliasPromoter({ ...mocks({ count: 5 }), threshold: 2 });
  assert.equal(await p.maybePromote('r1', 'i1', 'haan'), null);
  assert.equal(await p.maybePromote('r1', 'i1', 'ek do teen char paanch che saat'), null);
  const dup = createAliasPromoter({ ...mocks({ count: 5, item: { name: 'X', aliases: ['cutting'] } }), threshold: 2 });
  assert.equal(await dup.maybePromote('r1', 'i1', 'Cutting'), null);
});

test('never promotes the item name itself', async () => {
  const p = createAliasPromoter({ ...mocks({ count: 9, item: { name: 'BBQ Chicken', aliases: [] } }), threshold: 2 });
  assert.equal(await p.maybePromote('r1', 'i1', 'bbq chicken'), null);
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseOrderStatusQuery, answerOrderStatus } from '../orderStatusAnswer.js';

describe('parseOrderStatusQuery', () => {
  const yes = [
    ['table 4 ka order kahan hai', 4],
    ['table number 4 ka order kitna time lagega', 4],
    ['table 12 kitna time', 12],
    ['table no 7 ka status', 7],
    ['table 3 ka order ready hai kya', 3],
  ];
  for (const [text, table] of yes) {
    it(`"${text}" -> table ${table}`, () => {
      assert.equal(parseOrderStatusQuery(text)?.tableNumber, table);
    });
  }

  it('an order-taking command is not a status query', () => {
    assert.equal(parseOrderStatusQuery('table 4 ka order lena hai'), null);
  });

  it('a question with no table is not a table query', () => {
    assert.equal(parseOrderStatusQuery('kitna time lagega'), null);
  });

  it('ignores empty or nonsense input', () => {
    assert.equal(parseOrderStatusQuery(''), null);
    assert.equal(parseOrderStatusQuery(null), null);
  });
});

describe('answerOrderStatus', () => {
  it('reports remaining minutes, rounded up so we never promise early', () => {
    const out = answerOrderStatus({ order: { items: [{ name: 'Naan' }] }, remainingSec: 310 });
    assert.equal(out.lineId, 'eta_answer');
    assert.equal(out.params.minutes, 6);
  });

  it('a finished order says ready rather than a time', () => {
    const out = answerOrderStatus({
      order: { items: [{ name: 'Naan' }], status: 'ready', tableNumber: 4 }, remainingSec: 0,
    });
    assert.equal(out.lineId, 'order_ready');
    assert.equal(out.params.tableNumber, 4);
  });

  it('a non-positive remaining time reads as ready, not "0 minute mein"', () => {
    const out = answerOrderStatus({ order: { items: [{ name: 'Naan' }] }, remainingSec: -5 });
    assert.equal(out.lineId, 'order_ready');
  });

  it('never says "undefined" when the order has no items', () => {
    const out = answerOrderStatus({ order: {}, remainingSec: 120 });
    assert.equal(out.params.itemName, 'Order');
  });
});

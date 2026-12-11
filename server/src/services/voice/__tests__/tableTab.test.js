import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseTableReadQuery, describeTab, describeFloor, tabLines, makeTableTab } from '../tableTab.js';
import { routeUtterance } from '../voiceRouter.js';

describe('parseTableReadQuery (#267)', () => {
  const cases = [
    ['table 4 ka total kitna hai', { tableNumber: 4, want: 'total' }],
    ['Table 4 ka bill kitna hua?', { tableNumber: 4, want: 'total' }],
    ['table chaar pe kya order hai', { tableNumber: 4, want: 'order' }],
    ['table 12 ka order dikhao', { tableNumber: 12, want: 'order' }],
    ['table 4 mein kya kya hai', { tableNumber: 4, want: 'order' }],
    // Not reads: the status question, order taking, and bill actions keep their routes.
    ['table 4 ka order kahan hai', null],
    ['table 4 ka order le lo', null],
    ['table 4 ka bill nikaalo', null],
    ['table 4 pe do cappuccino', null],
    ['total kitna hua', null],
  ];
  for (const [text, want] of cases) {
    it(text, () => assert.deepEqual(parseTableReadQuery(text), want));
  }

  it('routes ahead of the status check, which read "kitna" as cooking time', () => {
    assert.deepEqual(routeUtterance('table 4 ka total kitna hai', { surface: 'floor' }),
      { kind: 'command', intent: 'query_total', table: 4 });
    assert.equal(routeUtterance('table 4 ka order kahan hai', { surface: 'floor' }).kind, 'order_status');
  });

  it('leaves the kitchen surface alone', () => {
    assert.notEqual(routeUtterance('table 4 ka total kitna hai', { surface: 'kitchen' }).intent, 'query_total');
  });
});

describe('describeTab / describeFloor', () => {
  const orders = [
    { total: 300, items: [{ name: 'Cappuccino', quantity: 2 }, { name: 'Brownie', quantity: 1, voided: true }] },
    { total: 240.4, items: [{ name: 'Cappuccino', quantity: 1 }, { name: 'Sandwich', quantity: 1 }] },
  ];

  it('merges rounds and drops voided lines', () => {
    assert.deepEqual(tabLines(orders), [{ name: 'Cappuccino', qty: 3 }, { name: 'Sandwich', qty: 1 }]);
  });

  it('speaks the total', () => {
    assert.equal(describeTab({ tableNumber: 4, open: true, orders }, 'total'), 'Table 4 ka bill ₹540 hai.');
  });

  it('speaks what is on the table, with the total', () => {
    assert.equal(describeTab({ tableNumber: 4, open: true, orders }, 'order'),
      'Table 4 pe 3 Cappuccino aur 1 Sandwich hai. Total ₹540.');
  });

  it('says a free table is free', () => {
    assert.match(describeTab({ tableNumber: 7, open: false }, 'total'), /Table 7 abhi khali hai/);
  });

  it('summarises the floor, biggest bills first', () => {
    const text = describeFloor({ tables: [{ tableNumber: 2, total: 200 }, { tableNumber: 5, total: 900 }] });
    assert.match(text, /^Abhi 2 table chal rahe hain, running bill ₹1,100\. table 5 ₹900 aur table 2 ₹200\./);
  });

  it('says so when nothing is running', () => {
    assert.equal(describeFloor({ tables: [] }), 'Abhi koi table chalu nahi hai.');
  });

  it('says an unknown table was not found', async () => {
    const t = makeTableTab({ loadTab: async () => ({ found: false }), loadFloor: async () => [] });
    assert.equal(await t.forTable('r1', 99, 'total'), 'Table 99 nahi mila.');
  });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeSalesByType } from '../salesMerge.js';

test('summary: sums fields across branches and recomputes aov', () => {
  const combined = mergeSalesByType('summary', [
    { orders: 3, itemSales: 300, discounts: 10, netSales: 290, cancelled: 1, cancelledAmount: 50 },
    { orders: 2, itemSales: 200, discounts: 0, netSales: 200, cancelled: 0, cancelledAmount: 0 },
  ]);
  assert.equal(combined.orders, 5);
  assert.equal(combined.itemSales, 500);
  assert.equal(combined.discounts, 10);
  assert.equal(combined.netSales, 490);
  assert.equal(combined.cancelled, 1);
  assert.equal(combined.cancelledAmount, 50);
  assert.equal(combined.aov, 98);
});

test('items: merges by name summing qty and revenue, sorted by revenue desc', () => {
  const combined = mergeSalesByType('items', [
    { items: [{ name: 'Tea', qty: 2, revenue: 300 }, { name: 'Coffee', qty: 1, revenue: 150 }] },
    { items: [{ name: 'Tea', qty: 1, revenue: 200 }] },
  ]);
  const tea = combined.items.find((i) => i.name === 'Tea');
  const coffee = combined.items.find((i) => i.name === 'Coffee');
  assert.equal(tea.qty, 3);
  assert.equal(tea.revenue, 500);
  assert.equal(coffee.qty, 1);
  assert.equal(combined.items[0].name, 'Tea');
});

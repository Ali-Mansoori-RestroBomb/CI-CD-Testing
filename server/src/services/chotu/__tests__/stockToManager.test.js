// B9.8 (#226): which stock is worth telling the manager about, and in what order.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { pickAlerts, MAX_PER_SLOT } from '../sources/stockToManager.js';

const ing = (name, currentStock, minimumStock, over = {}) =>
  ({ _id: name, name, unit: 'kg', currentStock, minimumStock, ...over });

describe('pickAlerts', () => {
  test('at or below par is an alert; above it is not', () => {
    const rows = pickAlerts([ing('paneer', 2, 5), ing('rice', 50, 10), ing('dahi', 4, 4)]);
    assert.deepEqual(rows.map((r) => r.ingredient.name), ['paneer', 'dahi']);
  });

  test('out of stock beats merely low, however low', () => {
    const rows = pickAlerts([ing('rice', 0.1, 100), ing('paneer', 0, 5)]);
    assert.equal(rows[0].ingredient.name, 'paneer');
    assert.equal(rows[0].out, true);
  });

  test('negative stock is out of stock, not a very small amount', () => {
    assert.equal(pickAlerts([ing('paneer', -3, 5)])[0].out, true);
  });

  test('among the low, the one furthest below its own par comes first', () => {
    // 2g of saffron short of 10g is a worse day than 2kg of rice short of 100kg.
    const rows = pickAlerts([ing('rice', 98, 100), ing('saffron', 2, 10)]);
    assert.deepEqual(rows.map((r) => r.ingredient.name), ['saffron', 'rice']);
  });

  test('an ingredient with no par set is not "below par" — the shop never said', () => {
    assert.deepEqual(pickAlerts([ing('salt', 0, 0), ing('pepper', 0, null)]), []);
  });

  test('three at a time: eleven alerts is a stock-take, and nobody reads it', () => {
    const many = Array.from({ length: 11 }, (_, i) => ing(`i${i}`, 0, 5));
    assert.equal(pickAlerts(many).length, MAX_PER_SLOT);
  });

  test('a shorter limit is honoured', () => {
    const many = Array.from({ length: 5 }, (_, i) => ing(`i${i}`, 0, 5));
    assert.equal(pickAlerts(many, 1).length, 1);
  });

  test('nothing to report is an empty list, never a throw', () => {
    for (const v of [[], null, undefined]) assert.deepEqual(pickAlerts(v), []);
    assert.deepEqual(pickAlerts([{}, { name: 'x' }, null]), []);
  });

  test('a missing currentStock reads as zero — an ingredient nobody counted is not full', () => {
    const rows = pickAlerts([ing('paneer', undefined, 5)]);
    assert.equal(rows[0].out, true);
  });
});

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parsePagination, paginated } from './pagination.js';

describe('parsePagination', () => {
  test('defaults to page 1, limit 50, newest first', () => {
    const p = parsePagination({});
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
    assert.equal(p.skip, 0);
    assert.deepEqual(p.sort, { createdAt: -1 });
  });

  test('computes skip from page and limit', () => {
    assert.equal(parsePagination({ page: '3', limit: '20' }).skip, 40);
  });

  test('clamps limit to the 200 hard cap', () => {
    assert.equal(parsePagination({ limit: '5000' }).limit, 200);
  });

  test('clamps page to the 1000 hard cap', () => {
    const p = parsePagination({ page: '5000' });
    assert.equal(p.page, 1000);
    assert.equal(p.skip, 49950); // (1000 - 1) * 50
  });

  test('rejects junk page and limit values', () => {
    const p = parsePagination({ page: '-4', limit: 'abc' });
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
  });

  test('parses a descending sort field', () => {
    assert.deepEqual(parsePagination({ sort: '-name' }).sort, { name: -1 });
  });

  test('parses an ascending sort field', () => {
    assert.deepEqual(parsePagination({ sort: 'name' }).sort, { name: 1 });
  });

  test('parses a dotted sort field', () => {
    assert.deepEqual(parsePagination({ sort: 'user.name' }).sort, { 'user.name': 1 });
  });

  test('ignores a sort field containing anything unexpected', () => {
    assert.deepEqual(parsePagination({ sort: 'name; drop' }).sort, { createdAt: -1 });
  });

  test('rejects sort field with bare __proto__', () => {
    assert.deepEqual(parsePagination({ sort: '__proto__' }).sort, { createdAt: -1 });
  });

  test('rejects sort field with bare constructor', () => {
    assert.deepEqual(parsePagination({ sort: 'constructor' }).sort, { createdAt: -1 });
  });

  test('rejects sort field with bare prototype', () => {
    assert.deepEqual(parsePagination({ sort: 'prototype' }).sort, { createdAt: -1 });
  });

  test('rejects sort field with __proto__ in a dotted path', () => {
    assert.deepEqual(parsePagination({ sort: 'a.__proto__.polluted' }).sort, { createdAt: -1 });
  });

  test('rejects sort field with constructor in a dotted path', () => {
    assert.deepEqual(parsePagination({ sort: 'a.constructor.prototype.polluted' }).sort, { createdAt: -1 });
  });

  test('rejects sort field exceeding 64 characters', () => {
    const longSort = 'a.' + 'b'.repeat(100);
    assert.deepEqual(parsePagination({ sort: longSort }).sort, { createdAt: -1 });
  });

  test('handles non-string sort (array)', () => {
    assert.deepEqual(parsePagination({ sort: ['name', 'date'] }).sort, { createdAt: -1 });
  });

  test('handles non-string sort (object)', () => {
    assert.deepEqual(parsePagination({ sort: { $ne: 1 } }).sort, { createdAt: -1 });
  });

  test('handles non-string sort (number)', () => {
    assert.deepEqual(parsePagination({ sort: 123 }).sort, { createdAt: -1 });
  });

  test('handles non-string sort (null)', () => {
    assert.deepEqual(parsePagination({ sort: null }).sort, { createdAt: -1 });
  });

  test('accepts sort field of exactly 64 characters', () => {
    const sixtyFourCharSort = 'a'.repeat(64);
    assert.deepEqual(parsePagination({ sort: sixtyFourCharSort }).sort, { [sixtyFourCharSort]: 1 });
  });

  test('handles non-string page (array)', () => {
    const p = parsePagination({ page: [] });
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
  });

  test('handles non-string page (object)', () => {
    const p = parsePagination({ page: { $gt: 1 } });
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
  });

  test('handles non-string page (null)', () => {
    const p = parsePagination({ page: null });
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
  });

  test('handles non-string limit (array)', () => {
    const p = parsePagination({ limit: [] });
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
  });

  test('handles non-string limit (object)', () => {
    const p = parsePagination({ limit: { $lte: 100 } });
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
  });

  test('handles non-string limit (null)', () => {
    const p = parsePagination({ limit: null });
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
  });

  test('handles null query gracefully', () => {
    const p = parsePagination(null);
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
    assert.equal(p.skip, 0);
    assert.deepEqual(p.sort, { createdAt: -1 });
  });

  test('handles undefined query gracefully', () => {
    const p = parsePagination(undefined);
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
    assert.equal(p.skip, 0);
    assert.deepEqual(p.sort, { createdAt: -1 });
  });

  test('handles non-object query gracefully', () => {
    const p = parsePagination('invalid');
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
    assert.equal(p.skip, 0);
    assert.deepEqual(p.sort, { createdAt: -1 });
  });

  test('rejects sort field with leading dash and reserved name', () => {
    assert.deepEqual(parsePagination({ sort: '-constructor' }).sort, { createdAt: -1 });
  });
});

describe('paginated', () => {
  test('wraps items in the standard envelope', () => {
    const out = paginated([{ a: 1 }], 97, { page: 2, limit: 50 });
    assert.deepEqual(out, { items: [{ a: 1 }], total: 97, page: 2, limit: 50 });
  });
});

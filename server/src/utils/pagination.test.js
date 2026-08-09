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

  test('ignores a sort field containing anything unexpected', () => {
    assert.deepEqual(parsePagination({ sort: 'name; drop' }).sort, { createdAt: -1 });
  });
});

describe('paginated', () => {
  test('wraps items in the standard envelope', () => {
    const out = paginated([{ a: 1 }], 97, { page: 2, limit: 50 });
    assert.deepEqual(out, { items: [{ a: 1 }], total: 97, page: 2, limit: 50 });
  });
});

// server/src/controllers/finderInsights.controller.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler } from './finderInsights.controller.js';

function res() {
  return { code: 0, body: null, status(c){ this.code=c; return this; }, json(b){ this.body=b; return this; } };
}

test('handler returns brain data on success', async () => {
  const h = makeHandler(async (path) => ({ ok: true, path }));
  const r = res();
  await h({ query: { days: '7' } }, r, () => {});
  assert.deepEqual(r.body, { ok: true, path: '/finder/admin/overview?days=7' });
});

test('handler returns 502 when brain returns null', async () => {
  const h = makeHandler(async () => null);
  const r = res();
  await h({ query: {} }, r, () => {});
  assert.equal(r.code, 502);
});

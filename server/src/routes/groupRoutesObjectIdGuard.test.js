import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateObjectId } from '../middleware/validateObjectId.js';

/**
 * `router.use(validateObjectId(...))` at the top of group.routes.js is a
 * single middleware shared by every route in that router — it does not show
 * up in `routeHandlerNames`'s per-route chain (that walks `route.stack`,
 * which only holds handlers attached directly to one `.get/.post/...` call,
 * never a sibling `.use()` layer in the same router). So the only honest way
 * to pin "a malformed :id 400s instead of a Mongoose CastError 500" for
 * PATCH /group/finance/chain-suppliers/:id, GET .../:id/statement and
 * POST /group/finance/supplier-payments/:id/void is: (1) prove the exact
 * middleware instance used there refuses a bad id, and (2) prove the source
 * actually wires it with 'id' in its param list, so a later edit that drops
 * 'id' from that call fails the build instead of 500ing in prod.
 */
describe('group router validateObjectId covers :id', () => {
  test('the group router wires validateObjectId with rid, mid, tid AND id', () => {
    const src = readFileSync(new URL('./group.routes.js', import.meta.url), 'utf8');
    const line = src.split('\n').find((l) => l.includes('router.use(validateObjectId('));
    assert.ok(line, 'expected a router.use(validateObjectId(...)) line in group.routes.js');
    for (const param of ['rid', 'mid', 'tid', 'id']) {
      assert.ok(line.includes(`'${param}'`), `validateObjectId(...) is missing '${param}': ${line}`);
    }
  });

  test('validateObjectId(\'id\') 400s a malformed id rather than letting it reach Mongoose', () => {
    const mw = validateObjectId('id');
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } };
    let nextCalled = false;
    mw({ params: { id: 'not-an-id' } }, res, () => { nextCalled = true; });
    assert.equal(res.statusCode, 400);
    assert.equal(nextCalled, false);
  });

  test('a valid id passes validateObjectId(\'id\') through to the handler', () => {
    const mw = validateObjectId('id');
    const res = { statusCode: 200, status() { return this; }, json() { return this; } };
    let nextCalled = false;
    mw({ params: { id: '605c5f4e8f1b2c3d4e5f6a7b' } }, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
  });
});

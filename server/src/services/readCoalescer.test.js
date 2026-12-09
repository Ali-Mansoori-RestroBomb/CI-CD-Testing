// Perf Batch A2: identical board reads (the Spot Map's /orders pair, N tills
// polling the same restaurant) share one computation. These tests pin the rules
// that keep that safe: a write to the restaurant invalidates at once, a failed
// computation is never shared, and nothing is shared across restaurants.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  coalesceRead,
  bumpRestaurant,
  bumpAll,
  readVersion,
  readCoalescerStats,
  _sweep,
  _resetReadCoalescer,
} from './readCoalescer.js';

function mkReq(rid, query = {}, userRid = rid) {
  return { params: { restaurantId: rid }, query, method: 'GET', user: userRid == null ? undefined : { restaurantId: userRid } };
}

/** Minimal Express-like res: records what reached the client. */
function mkRes() {
  const listeners = {};
  const res = {
    statusCode: 200,
    headers: {},
    sent: null,
    finished: false,
    status(c) { this.statusCode = c; return this; },
    set(k, v) { this.headers[k.toLowerCase()] = v; return this; },
    type(t) { this.headers['content-type'] = t; return this; },
    json(body) { this.sent = JSON.stringify(body); this._finish(); return this; },
    send(body) { this.sent = body; this._finish(); return this; },
    on(ev, fn) { (listeners[ev] ||= []).push(fn); return this; },
    once(ev, fn) { return this.on(ev, fn); },
    _finish() { this.finished = true; (listeners.finish || []).forEach((f) => f()); },
  };
  return res;
}

/** A handler that counts computations and answers after `delayMs`. */
function mkHandler({ delayMs = 0, status = 200, body = (n) => ({ n }) } = {}) {
  const h = {
    calls: 0,
    run(req, res) {
      h.calls += 1;
      const n = h.calls;
      const reply = () => {
        if (status !== 200) return res.status(status).json({ error: 'nope' });
        return res.json(body(n));
      };
      if (delayMs) setTimeout(reply, delayMs); else reply();
    },
  };
  return h;
}

/** Run middleware then handler (as Express would when the middleware calls next()). */
function call(mw, handler, req) {
  const res = mkRes();
  return new Promise((resolve) => {
    res.on('finish', () => resolve(res));
    mw(req, res, () => handler.run(req, res));
  });
}

describe('readCoalescer', () => {
  beforeEach(() => _resetReadCoalescer({ disabled: false }));

  test('a repeat read inside the TTL is served from the first computation', async () => {
    const mw = coalesceRead('orders', { ttlMs: 2000 });
    const h = mkHandler();
    const a = await call(mw, h, mkReq('r1', { scope: 'counter' }));
    const b = await call(mw, h, mkReq('r1', { scope: 'counter' }));
    assert.equal(h.calls, 1);
    assert.equal(a.sent, b.sent);
    assert.equal(b.headers['x-read-cache'], 'hit');
    assert.match(b.headers['content-type'], /json/);
  });

  test('simultaneous identical reads share one in-flight computation', async () => {
    const mw = coalesceRead('orders', { ttlMs: 2000 });
    const h = mkHandler({ delayMs: 20 });
    const [a, b, c] = await Promise.all([
      call(mw, h, mkReq('r1', { scope: 'counter' })),
      call(mw, h, mkReq('r1', { scope: 'counter' })),
      call(mw, h, mkReq('r1', { scope: 'counter' })),
    ]);
    assert.equal(h.calls, 1);
    assert.equal(a.sent, b.sent);
    assert.equal(b.sent, c.sent);
  });

  test('query key ignores parameter order but not parameter values', async () => {
    const mw = coalesceRead('orders', { ttlMs: 2000 });
    const h = mkHandler();
    await call(mw, h, mkReq('r1', { scope: 'counter', limit: '50' }));
    await call(mw, h, mkReq('r1', { limit: '50', scope: 'counter' }));
    assert.equal(h.calls, 1);
    await call(mw, h, mkReq('r1', { scope: 'delivery', limit: '50' }));
    assert.equal(h.calls, 2);
  });

  test('different restaurants never share an answer', async () => {
    const mw = coalesceRead('orders', { ttlMs: 2000 });
    const h = mkHandler();
    await call(mw, h, mkReq('r1'));
    await call(mw, h, mkReq('r2'));
    assert.equal(h.calls, 2);
  });

  test('different endpoints never share an answer', async () => {
    const h = mkHandler();
    await call(coalesceRead('orders', { ttlMs: 2000 }), h, mkReq('r1'));
    await call(coalesceRead('active-by-table', { ttlMs: 2000 }), h, mkReq('r1'));
    assert.equal(h.calls, 2);
  });

  test('a write to the restaurant invalidates immediately; other restaurants keep their entry', async () => {
    const mw = coalesceRead('orders', { ttlMs: 60000 });
    const h = mkHandler();
    await call(mw, h, mkReq('r1'));
    await call(mw, h, mkReq('r2'));
    bumpRestaurant('r1');
    await call(mw, h, mkReq('r1'));
    assert.equal(h.calls, 3, 'r1 recomputed after its write');
    await call(mw, h, mkReq('r2'));
    assert.equal(h.calls, 3, 'r2 unaffected');
  });

  test('bumpAll invalidates every restaurant', async () => {
    const mw = coalesceRead('orders', { ttlMs: 60000 });
    const h = mkHandler();
    await call(mw, h, mkReq('r1'));
    await call(mw, h, mkReq('r2'));
    bumpAll();
    await call(mw, h, mkReq('r1'));
    await call(mw, h, mkReq('r2'));
    assert.equal(h.calls, 4);
  });

  test('a read that arrives after a write does not join a computation started before it', async () => {
    const mw = coalesceRead('orders', { ttlMs: 60000 });
    const h = mkHandler({ delayMs: 30 });
    const first = call(mw, h, mkReq('r1'));
    await new Promise((r) => setTimeout(r, 5));
    bumpRestaurant('r1'); // write lands while the first read is still computing
    const second = call(mw, h, mkReq('r1'));
    await Promise.all([first, second]);
    assert.equal(h.calls, 2);
    // …and the pre-write result is not served afterwards either.
    await call(mw, h, mkReq('r1'));
    assert.equal(h.calls, 2, 'post-write result (version current) is cached');
  });

  test('a result computed across a write is not cached', async () => {
    const mw = coalesceRead('orders', { ttlMs: 60000 });
    const h = mkHandler({ delayMs: 20 });
    const first = call(mw, h, mkReq('r1'));
    await new Promise((r) => setTimeout(r, 5));
    bumpRestaurant('r1');
    await first;
    await call(mw, h, mkReq('r1'));
    assert.equal(h.calls, 2);
  });

  test('entries expire after the TTL', async () => {
    const mw = coalesceRead('orders', { ttlMs: 30 });
    const h = mkHandler();
    await call(mw, h, mkReq('r1'));
    await new Promise((r) => setTimeout(r, 45));
    await call(mw, h, mkReq('r1'));
    assert.equal(h.calls, 2);
  });

  test('an error response is never cached, and waiting readers compute their own', async () => {
    const mw = coalesceRead('orders', { ttlMs: 60000 });
    const failing = mkHandler({ delayMs: 20, status: 500 });
    const [a, b] = await Promise.all([
      call(mw, failing, mkReq('r1')),
      call(mw, failing, mkReq('r1')),
    ]);
    assert.equal(a.statusCode, 500);
    assert.equal(b.statusCode, 500);
    assert.equal(failing.calls, 2, 'the waiter ran the handler itself');
    await call(mw, failing, mkReq('r1'));
    assert.equal(failing.calls, 3, 'nothing was cached');
  });

  test('a handler that errors via next() releases waiting readers', async () => {
    const mw = coalesceRead('orders', { ttlMs: 60000 });
    let calls = 0;
    const handler = {
      run(req, res) {
        calls += 1;
        if (calls === 1) {
          // Leader never calls res.json — Express's error handler answers instead.
          setTimeout(() => res.status(500).send('{"error":"boom"}'), 20);
          return;
        }
        res.json({ ok: true });
      },
    };
    const [a, b] = await Promise.all([call(mw, handler, mkReq('r1')), call(mw, handler, mkReq('r1'))]);
    assert.equal(a.statusCode, 500);
    assert.equal(b.statusCode, 200);
    assert.equal(calls, 2);
  });

  // The handlers' own assertRestaurantMatch is the only tenant check on these
  // routes, and a cache hit skips the handler — so the coalescer must never
  // answer a caller whose token belongs to another restaurant.
  test('a caller from another restaurant is never served the cached answer', async () => {
    const mw = coalesceRead('orders', { ttlMs: 60000 });
    const h = mkHandler();
    await call(mw, h, mkReq('r1'));
    const intruder = await call(mw, h, mkReq('r1', {}, 'r2'));
    assert.equal(h.calls, 2, 'the handler ran (and would 403) for the foreign caller');
    assert.equal(intruder.headers['x-read-cache'], undefined);
  });

  test('a caller with no user is passed straight to the handler', async () => {
    const mw = coalesceRead('orders', { ttlMs: 60000 });
    const h = mkHandler();
    await call(mw, h, mkReq('r1'));
    await call(mw, h, mkReq('r1', {}, null));
    assert.equal(h.calls, 2);
  });

  test('an ObjectId-typed user restaurantId still matches', async () => {
    const mw = coalesceRead('orders', { ttlMs: 60000 });
    const h = mkHandler();
    const oid = { toString: () => 'r1' };
    await call(mw, h, mkReq('r1', {}, oid));
    await call(mw, h, mkReq('r1', {}, oid));
    assert.equal(h.calls, 1);
  });

  test('disabled (kill switch / cluster worker) is a pure pass-through', async () => {
    _resetReadCoalescer({ disabled: true });
    const mw = coalesceRead('orders', { ttlMs: 60000 });
    const h = mkHandler();
    await call(mw, h, mkReq('r1'));
    await call(mw, h, mkReq('r1'));
    assert.equal(h.calls, 2);
  });

  test('a query whose key/value contains = or & cannot collide with another query', async () => {
    const mw = coalesceRead('orders', { ttlMs: 60000 });
    const h = mkHandler();
    await call(mw, h, mkReq('r1', { status: 'ready', view: 'kitchen' }));
    await call(mw, h, mkReq('r1', { 'status="ready"&view': 'kitchen' }));
    assert.equal(h.calls, 2);
  });

  test('the sweep drops expired and superseded entries', async () => {
    const mw = coalesceRead('orders', { ttlMs: 30 });
    const long = coalesceRead('bill-requests', { ttlMs: 60000 });
    const h = mkHandler();
    await call(mw, h, mkReq('r1', { q: '1' }));
    await call(long, h, mkReq('r2'));
    await call(long, h, mkReq('r3'));
    assert.equal(readCoalescerStats().entries, 3);
    bumpRestaurant('r3'); // superseded
    await new Promise((r) => setTimeout(r, 45)); // r1 entry expired
    _sweep();
    assert.equal(readCoalescerStats().entries, 1, 'only the live, current r2 entry remains');
  });

  test('readVersion reflects restaurant and global bumps', () => {
    const v0 = readVersion('r1');
    bumpRestaurant('r1');
    const v1 = readVersion('r1');
    assert.notEqual(v0, v1);
    bumpAll();
    assert.notEqual(readVersion('r1'), v1);
  });
});

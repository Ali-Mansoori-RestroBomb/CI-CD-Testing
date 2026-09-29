/**
 * The global per-IP limiter keys on IP, and a restaurant is ONE IP.
 *
 * A dozen tablets, the KDS and the counter PC all sit behind the same NAT, so they
 * share a single 300/min budget. That makes a burst from any one device an outage for
 * every other device in the shop.
 *
 * The offline hub's bundle sync is exactly such a burst: 174 files back to back. It
 * carries its own dedicated per-IP limiters, so counting it a second time against the
 * shared bucket bought nothing and cost the shop its tills. On 2026-09-04 Jalaram's hub
 * logged "Bundle not refreshed: http-429" on every cycle and had never once downloaded
 * the dashboard — so an outage would have left every tablet with no page to load —
 * while staff separately reported tablets flipping to "Offline" at random. One
 * exhausted bucket, seen from both ends.
 *
 * These tests drive the limiter directly rather than booting the app, because app.js
 * opens a DB connection and mounts every route. What matters is the predicate.
 *
 * Run: cd server && node --test src/globalRateLimitExemptions.test.js
 */
import { describe, test, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import rateLimit from 'express-rate-limit';

/**
 * The exemption list and predicate exactly as app.js builds them. Kept in step by the
 * last test in this file, which reads app.js and fails if the two drift apart.
 */
const GLOBAL_LIMIT_EXEMPT = [
  '/api/v1/health',
  '/api/v1/print-agent/hub-snapshot',
  '/api/v1/print-agent/dashboard-bundle/manifest',
  '/api/v1/print-agent/dashboard-bundle/file',
];

/** A limiter with a tiny budget, so exhausting it in a test takes 3 requests, not 300. */
function appWithLimiter(max) {
  const app = express();
  app.use(rateLimit({
    windowMs: 60 * 1000,
    max,
    message: { error: 'Too many requests' },
    skip: (req) => GLOBAL_LIMIT_EXEMPT.includes(req.path),
  }));
  app.use((req, res) => res.json({ ok: true, path: req.path }));
  return app;
}

describe('the global per-IP limiter does not count a hub sync', () => {
  let supertest;
  before(async () => { supertest = (await import('supertest')).default; });

  test('a bundle file download never consumes the budget, however many are fetched', async () => {
    // The failure this prevents: one hub sync eats the whole restaurant's per-minute
    // allowance and every tablet starts getting 429s mid-service.
    const app = appWithLimiter(3);

    for (let i = 0; i < 25; i++) {
      const res = await supertest(app).get('/api/v1/print-agent/dashboard-bundle/file?path=assets/x.js');
      assert.equal(res.status, 200, `file #${i + 1} must not be limited`);
    }

    // And the till's budget is untouched: 3 requests still available.
    for (let i = 0; i < 3; i++) {
      assert.equal((await supertest(app).get('/api/v1/restaurants/me/tables')).status, 200);
    }
  });

  test('the manifest and the snapshot are exempt too — one sync is 3 route kinds', async () => {
    const app = appWithLimiter(1);
    for (const p of ['/api/v1/print-agent/dashboard-bundle/manifest', '/api/v1/print-agent/hub-snapshot']) {
      for (let i = 0; i < 5; i++) {
        assert.equal((await supertest(app).get(p)).status, 200, `${p} must not be limited`);
      }
    }
  });

  test('/health stays exempt — limiting the offline probe makes a working shop look down', async () => {
    const app = appWithLimiter(1);
    for (let i = 0; i < 5; i++) {
      assert.equal((await supertest(app).get('/api/v1/health')).status, 200);
    }
  });

  test('ordinary API traffic is STILL limited — the exemption is a list, not a hole', async () => {
    // The risk of the fix: exempting too much and losing the protection entirely.
    const app = appWithLimiter(2);
    assert.equal((await supertest(app).get('/api/v1/restaurants/me/orders')).status, 200);
    assert.equal((await supertest(app).get('/api/v1/restaurants/me/orders')).status, 200);

    const third = await supertest(app).get('/api/v1/restaurants/me/orders');
    assert.equal(third.status, 429, 'the third request must be refused');
    assert.deepEqual(third.body, { error: 'Too many requests' });
  });

  test('a path that merely LOOKS like the bundle route is still limited', async () => {
    // Exact match, not a prefix: `/dashboard-bundle/file/../../something` or a
    // lookalike must not buy free requests.
    const app = appWithLimiter(1);
    assert.equal((await supertest(app).get('/api/v1/print-agent/dashboard-bundle/fileX')).status, 200);
    assert.equal((await supertest(app).get('/api/v1/print-agent/dashboard-bundle/fileX')).status, 429);
  });

  test('app.js exempts exactly this list — the two must not drift', async () => {
    // This file hard-codes the predicate so it can be tested without booting the app.
    // That copy is only worth having if it is kept honest against the real one.
    const fs = await import('node:fs');
    const url = await import('node:url');
    const path = await import('node:path');
    const here = path.dirname(url.fileURLToPath(import.meta.url));
    const src = fs.readFileSync(path.join(here, 'app.js'), 'utf-8');

    const block = src.match(/const GLOBAL_LIMIT_EXEMPT = \[([\s\S]*?)\];/);
    assert.ok(block, 'app.js must still define GLOBAL_LIMIT_EXEMPT');
    const paths = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(paths.sort(), [...GLOBAL_LIMIT_EXEMPT].sort());
    assert.match(src, /skip: \(req\) => GLOBAL_LIMIT_EXEMPT\.includes\(req\.path\)/);
  });
});

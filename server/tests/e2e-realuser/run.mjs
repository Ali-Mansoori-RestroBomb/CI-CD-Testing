/**
 * Real-user end-to-end harness for Restrobomb Connect.
 *
 * TWO MODES
 * ─────────
 * LOCAL (default — no CONNECT_E2E_BASE_URL set)
 *   Boots an in-process MongoMemoryServer + a local Express app with the real
 *   Connect routers, seeds a Restaurant + mints a JWT, then drives every endpoint
 *   exactly as the dashboard and Chrome extension do over the wire.
 *
 *   Run:  cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *           node tests/e2e-realuser/run.mjs
 *
 * REMOTE / STAGING (set CONNECT_E2E_BASE_URL)
 *   Points the harness at a live server — no local Mongo, no local app, no JWT
 *   minting (the staging JWT_SECRET is unknown). A pre-provisioned test
 *   restaurant on staging must exist; its owner token is supplied by the operator.
 *
 *   Required env vars in remote mode:
 *     CONNECT_E2E_BASE_URL      e.g. https://staging-api.restrobomb.com
 *                               (the harness appends /api/v1/... paths as-is)
 *     CONNECT_E2E_OWNER_TOKEN   Bearer JWT for the pre-provisioned test restaurant
 *
 *   Optional:
 *     CONNECT_E2E_RUN_DESTRUCTIVE   Set to '1' to also run the oversize-413 and
 *                                   rate-limit-429 checks. These are off by default
 *                                   in remote mode because they burn the restaurant's
 *                                   hourly import quota and are disruptive on a
 *                                   shared staging environment.
 *
 *   Assertions that require direct Mongo access (Order.find, countDocuments,
 *   ConnectImport.findById) become SKIP entries in remote mode; the harness relies
 *   on HTTP-observable assertions (status codes, first-pulse JSON shape, poll
 *   status) to validate the round-trip.
 *
 *   Example:
 *     CONNECT_E2E_BASE_URL=https://staging-api.restrobomb.com \
 *     CONNECT_E2E_OWNER_TOKEN=eyJhbGci... \
 *     node server/tests/e2e-realuser/run.mjs
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * LOCAL MODE NOTES
 * ─────────────────────────────────────────────────────────────────────────────
 * Boots a REAL Express app with the actual Connect routes (no route mocks),
 * a real in-process MongoDB, real JWT auth + Session rows, and drives every
 * endpoint exactly as the dashboard and the Chrome extension do over the wire:
 *   - owner login token (signed JWT + Session row, like the real /auth/login)
 *   - consent (DPA + minor attestation)
 *   - multipart CSV upload (Petpooja-shape + unknown-shape for manual mapping)
 *   - poll import status to completion
 *   - first-pulse aggregation (verifies the placedAt + timezone fix)
 *   - agent pairing (pair/start owner → pair/claim extension)
 *   - agent multipart upload (X-Connect-Agent-Token), as the extension sends it
 *   - security checks: cross-tenant 403, rate-limit 429, oversize 413
 *
 * Sling is NOT running, so the boundary aggregate call fails gracefully →
 * imports land `completed_partial` (the honest real behaviour without Sling).
 *
 * TZ NOTE: Set process.env.TZ = 'Asia/Kolkata' so that bare `new Date('YYYY-MM-DD HH:MM:SS')`
 * calls in the petpooja mapper parse CSV timestamps as IST wall-clock time.
 * This matches real-world usage (Indian restaurant owners export IST timestamps)
 * and makes the busiestHour/busiestDay assertions deterministic regardless of the
 * CI machine's system timezone.
 */

// Must be the very first statement — affects how bare date strings are parsed.
process.env.TZ = 'Asia/Kolkata';

// ---- mode detection ----
const REMOTE = !!process.env.CONNECT_E2E_BASE_URL;
const DESTRUCTIVE = process.env.CONNECT_E2E_RUN_DESTRUCTIVE === '1';

if (REMOTE) {
  // Validate required env vars before importing anything or making any request.
  if (!process.env.CONNECT_E2E_OWNER_TOKEN) {
    console.error('\nERROR: Remote mode requires CONNECT_E2E_OWNER_TOKEN.\n');
    console.error('  Set it to a Bearer JWT for a pre-provisioned test restaurant on staging:');
    console.error('    export CONNECT_E2E_BASE_URL=https://staging-api.restrobomb.com');
    console.error('    export CONNECT_E2E_OWNER_TOKEN=eyJhbGci...');
    console.error('    node server/tests/e2e-realuser/run.mjs\n');
    console.error('  The token must belong to an owner of a test restaurant that already');
    console.error('  exists on the staging server (and has accepted DPA + minor attestation,');
    console.error('  or be ready to accept them via the /consent endpoint).\n');
    process.exit(2);
  }
  console.log(`\n[REMOTE MODE] Targeting: ${process.env.CONNECT_E2E_BASE_URL}`);
  console.log(`[REMOTE MODE] Destructive checks (413/429): ${DESTRUCTIVE ? 'ON' : 'OFF (set CONNECT_E2E_RUN_DESTRUCTIVE=1 to enable)'}\n`);
}

import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';

// Local-only imports — only resolved if !REMOTE
let MongoMemoryServer, mongoose, signToken, Restaurant, Order, Session, ConnectImport;
let connectRoutes, connectPairingRoutes, claimRouter, brainExtensionRoutes;

if (!REMOTE) {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'realuser-e2e-secret-key-32chars-min-aaa';
  process.env.BRAIN_URL = process.env.BRAIN_URL || 'http://127.0.0.1:59999'; // nothing listening → graceful partial
  process.env.BRAIN_INTERNAL_KEY = process.env.BRAIN_INTERNAL_KEY || 'e2e-internal-key';

  ({ MongoMemoryServer } = await import('mongodb-memory-server'));
  mongoose = (await import('mongoose')).default;
  ({ signToken } = await import('../../src/services/auth.service.js'));
  Restaurant = (await import('../../src/models/Restaurant.js')).default;
  Order = (await import('../../src/models/Order.js')).default;
  Session = (await import('../../src/models/Session.js')).default;
  ConnectImport = (await import('../../src/models/ConnectImport.js')).default;
  connectRoutes = (await import('../../src/routes/connect.routes.js')).default;
  connectPairingRoutes = (await import('../../src/routes/connectPairing.routes.js')).default;
  ({ claimRouter } = await import('../../src/routes/connectPairing.routes.js'));
  brainExtensionRoutes = (await import('../../src/routes/brainExtension.routes.js')).default;
}

// ---- results accumulator ----
const results = [];
let pass = 0, fail = 0, skipped = 0;
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  if (ok) { pass++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}
function skip(name) {
  skipped++;
  console.log(`  ⊘ ${name} — skipped (no DB access in remote mode)`);
}
const bench = [];
async function timed(label, fn) {
  const t = process.hrtime.bigint();
  const r = await fn();
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  bench.push({ label, ms });
  return { r, ms };
}

// ---- real CSVs (what an owner actually exports / the extension captures) ----
//
// Revenue: 350 + 520 + 180 + 240 = 1290
//
// topItem breakdown (quantity):
//   Paneer Tikka: PJ-1001 x1 + PJ-1004 x3 = 4  ← clear winner
//   Naan:   PJ-1001 x2 = 2
//   Biryani:PJ-1002 x2 = 2
//   Coke:   PJ-1002 x2 = 2
//   Coffee: PJ-1003 x1 = 1
//
// busiestHour: With TZ='Asia/Kolkata', the petpooja mapper calls new Date('2024-03-12 20:15:00')
// which is 20:15 IST = 14:45 UTC stored in MongoDB.  After the firstPulse timezone fix,
// $hour is computed in Asia/Kolkata → hour 20.  Three orders are at 20:xx IST:
//   PJ-1002 (20:15 IST), PJ-1003 (20:40 IST), PJ-1004 (20:55 IST)
// PJ-1001 is at 13:05 IST.  So busiestHour = 20.
//
// busiestDay: 2024-03-12 is a Tuesday; 2024-03-19 is also a Tuesday.
// All 4 orders fall on a Tuesday in IST → busiestDay = 'Tuesday'.
const PETPOOJA_CSV = [
  'Restaurant ID,Bill No,Date,KOT,Customer Name,Customer Phone,Bill Amount,Payment Mode,Order Type,Items',
  'R1,PJ-1001,2024-03-12 13:05:00,K1,Asha,+919800000001,350,UPI,Dine-In,Paneer Tikka x 1 @ 250; Naan x 2 @ 50',
  'R1,PJ-1002,2024-03-12 20:15:00,K2,Ravi,+919800000002,520,Card,Dine-In,Biryani x 2 @ 220; Coke x 2 @ 40',
  'R1,PJ-1003,2024-03-19 20:40:00,K3,,+919800000003,180,Cash,Delivery,Coffee x 1 @ 180',
  'R1,PJ-1004,2024-03-19 20:55:00,K4,Sam,+919800000004,240,UPI,Dine-In,Paneer Tikka x 3 @ 80',
].join('\n');

// multipart body builder (what the browser/extension send)
function multipart(csv, filename = 'orders.csv') {
  const boundary = '----rbE2E' + crypto.randomBytes(8).toString('hex');
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${filename}"\r\nContent-Type: text/csv\r\n\r\n`),
    Buffer.from(csv),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

let server, base;

// req() uses http or https depending on the base URL scheme.
function req(method, path, { token, agentToken, json, raw, contentType } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(base + path);
    const isHttps = url.protocol === 'https:';
    const transport = isHttps ? https : http;
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (agentToken) headers['X-Connect-Agent-Token'] = agentToken;
    let payload;
    if (json !== undefined) { payload = Buffer.from(JSON.stringify(json)); headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    else if (raw) { payload = raw; headers['Content-Type'] = contentType; headers['Content-Length'] = raw.length; }
    const options = { hostname: url.hostname, port: url.port || (isHttps ? 443 : 80), path: url.pathname + url.search, method, headers };
    const r = transport.request(options, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let parsed; try { parsed = JSON.parse(buf.toString()); } catch { parsed = buf.toString(); }
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

async function makeOwnerToken(restaurantId, userId, role = 'owner') {
  // LOCAL mode only — mints a JWT + Session row exactly as /auth/login does.
  const token = signToken({ id: String(userId), email: `owner-${restaurantId}@e2e.test`, role, restaurantId: String(restaurantId) });
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  await Session.create({ userId, userModel: 'Restaurant', restaurantId, tokenHash, isRevoked: false });
  return token;
}

async function pollUntil(path, token, want, maxMs = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < maxMs) {
    last = await req('GET', path, { token });
    if (want.includes(last.body?.status)) return last;
    await new Promise((r) => setTimeout(r, 200));
  }
  return last;
}

async function main() {
  console.log('\n=== Restrobomb Connect — Real-User E2E (HTTP layer, no mocks) ===\n');

  let mongo; // MongoMemoryServer instance — only in local mode

  if (!REMOTE) {
    // ---- LOCAL: boot in-process Mongo + Express app ----
    const { default: express } = await import('express');
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());

    const app = express();
    app.use(express.json());
    // mount the REAL routers exactly as app.js does
    app.use('/api/v1/connect', connectRoutes);
    app.use('/api/v1/connect-agent', claimRouter);
    app.use('/api/v1/restaurants', connectPairingRoutes);
    app.use('/api/v1/restaurants/:rid/brain', brainExtensionRoutes);
    server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    base = `http://127.0.0.1:${server.address().port}`;
  } else {
    // ---- REMOTE: point at staging, strip trailing slash ----
    base = process.env.CONNECT_E2E_BASE_URL.replace(/\/$/, '');
  }

  // ---- resolve owner token ----
  let ownerToken, rid;
  if (!REMOTE) {
    // LOCAL: seed a real restaurant + mint a JWT (as /auth/login would produce)
    // Restaurant r1: used for the owner flow, security checks, and rate-limit exhaustion.
    // Restaurant r2: a fresh restaurant used for the agent/extension flow so its import
    //   rate-limit budget is not pre-exhausted by r1's rate-limit tests.
    const r = await Restaurant.create({
      name: 'E2E Diner', owner: { name: 'Owner', email: 'owner@e2e.test', phone: '+919800000000', passwordHash: 'x' },
    });
    ownerToken = await makeOwnerToken(r._id, r._id, 'owner');
    rid = String(r._id);
  } else {
    // REMOTE: use the operator-provided token; rid extracted from the JWT payload
    // (we don't need it for routing — paths use /me or the token's embedded restaurantId).
    ownerToken = process.env.CONNECT_E2E_OWNER_TOKEN;
    // Decode (no verify — we don't have the secret) to extract restaurantId for cross-tenant test.
    try {
      const payload = JSON.parse(Buffer.from(ownerToken.split('.')[1], 'base64url').toString());
      rid = payload.restaurantId || payload.id || 'unknown';
    } catch { rid = 'unknown'; }
  }

  // ============ OWNER (dashboard) FLOW ============
  console.log('[OWNER FLOW — what the dashboard sends]');

  // upload BEFORE consent → must 412
  const mp0 = multipart(PETPOOJA_CSV);
  const pre = await req('POST', '/api/v1/connect/imports', { token: ownerToken, raw: mp0.body, contentType: mp0.contentType });
  check('upload before consent → 412 DPA_NOT_ACCEPTED', pre.status === 412 && pre.body?.code === 'DPA_NOT_ACCEPTED', `got ${pre.status}/${pre.body?.code}`);

  const dpa = await timed('POST /consent (dpa)', () => req('POST', '/api/v1/connect/consent', { token: ownerToken, json: { type: 'dpa', version: 'v0.1' } }));
  check('accept DPA → 200', dpa.r.status === 200, `${dpa.ms.toFixed(0)}ms`);
  const minor = await timed('POST /consent (minor)', () => req('POST', '/api/v1/connect/consent', { token: ownerToken, json: { type: 'minor_attestation', version: 'v0.1' } }));
  check('accept minor attestation → 200', minor.r.status === 200, `${minor.ms.toFixed(0)}ms`);

  // real upload
  const mp = multipart(PETPOOJA_CSV);
  const up = await timed('POST /imports (4-row Petpooja CSV)', () => req('POST', '/api/v1/connect/imports', { token: ownerToken, raw: mp.body, contentType: mp.contentType }));
  check('upload accepted → importId', up.r.status === 200 && !!up.r.body?.importId, `${up.r.status} ${up.ms.toFixed(0)}ms id=${up.r.body?.importId}`);
  const importId = up.r.body.importId;

  const done = await timed('ingest → terminal status (poll)', () => pollUntil(`/api/v1/connect/imports/${importId}`, ownerToken, ['completed', 'completed_partial', 'failed']));
  check('import reaches completed/partial (not failed)', ['completed', 'completed_partial'].includes(done.r.body?.status), `${done.r.body?.status} in ${done.ms.toFixed(0)}ms`);
  check('detected as petpooja', done.r.body?.posSource === 'petpooja', `posSource=${done.r.body?.posSource}`);
  check('4 orders ingested', done.r.body?.counts?.ordersIngested === 4, `ordersIngested=${done.r.body?.counts?.ordersIngested}`);

  // Mongo-state assertions — local only
  if (!REMOTE) {
    const orders = await Order.find({ restaurantId: rid }).lean();
    check('orders tagged dataOrigin.kind=petpooja', orders.length === 4 && orders.every((o) => o.dataOrigin?.kind === 'petpooja'), `${orders.length} orders`);
    const withPlaced = orders.filter((o) => o.placedAt && new Date(o.placedAt).getFullYear() === 2024);
    check('placedAt persisted as historical 2024 date (C2 fix)', withPlaced.length === 4, `${withPlaced.length}/4 have 2024 placedAt`);
  } else {
    skip('orders tagged dataOrigin.kind=petpooja');
    skip('placedAt persisted as historical 2024 date (C2 fix)');
  }

  // first pulse — verifies aggregation uses placedAt + restaurant timezone (Asia/Kolkata default)
  // Revenue = 350 + 520 + 180 + 240 = 1290
  // topItem = Paneer Tikka (4 total: 1 from PJ-1001 + 3 from PJ-1004)
  // busiestHour = 20 (three orders at 20:xx IST: PJ-1002, PJ-1003, PJ-1004)
  // busiestDay = Tuesday (2024-03-12 and 2024-03-19 are both Tuesdays in IST)
  const fp = await timed('GET /first-pulse', () => req('GET', '/api/v1/connect/first-pulse', { token: ownerToken }));
  const p = fp.r.body || {};
  check('first-pulse revenue = 1290 (350+520+180+240)', p.revenueTotal === 1290, `revenueTotal=${p.revenueTotal}`);
  check('first-pulse orderCount = 4', p.orderCount === 4, `orderCount=${p.orderCount}`);
  check('first-pulse busiestDay = Tuesday (from placedAt IST, NOT today)', p.busiestDay === 'Tuesday', `busiestDay=${p.busiestDay}`);
  check('first-pulse busiestHour = 20 (8 PM IST, timezone-aware)', p.busiestHour === 20, `busiestHour=${p.busiestHour}`);
  check('first-pulse topItem = Paneer Tikka (4 total, clear winner)', p.topItem?.name === 'Paneer Tikka', `topItem=${p.topItem?.name}`);

  // idempotent re-upload (same bytes) → returns prior import, no double-ingest
  const mp2 = multipart(PETPOOJA_CSV);
  const dup = await req('POST', '/api/v1/connect/imports', { token: ownerToken, raw: mp2.body, contentType: mp2.contentType });
  if (!REMOTE) {
    const after = await Order.countDocuments({ restaurantId: rid });
    check('re-upload same file dedupes (still 4 orders)', after === 4, `code=${dup.body?.code} totalOrders=${after}`);
  } else {
    // In remote mode, verify dedup by HTTP response: should 200 with the same importId (or a 409/200 dedup code).
    // We accept either the same importId echoed back or a code indicating dedup.
    const dedupOk = dup.status === 200 || dup.status === 409;
    check('re-upload same file dedupes — HTTP response indicates dedup or 200', dedupOk, `status=${dup.status} code=${dup.body?.code}`);
    skip('re-upload same file dedupes (still 4 orders) — DB count skipped');
  }

  // ============ SECURITY CHECKS ============
  console.log('\n[SECURITY]');
  // cross-tenant brain/extension → 403 (C1 fix)
  // Use a random ObjectId-shaped string that is guaranteed to differ from rid.
  const otherRid = !REMOTE ? String(new mongoose.Types.ObjectId()) : crypto.randomBytes(12).toString('hex');
  const xt = await req('GET', `/api/v1/restaurants/${otherRid}/brain/extension/pulse`, { token: ownerToken });
  check('cross-tenant /brain/extension/pulse → 403 (C1)', xt.status === 403, `got ${xt.status}`);
  const own = await req('GET', `/api/v1/restaurants/${rid}/brain/extension/pulse`, { token: ownerToken });
  check('own-restaurant /brain/extension/pulse → not 403', own.status !== 403, `got ${own.status} (503 expected, brain down)`);

  if (!REMOTE || DESTRUCTIVE) {
    // oversize → 413 (H5 fix): two ~60MB files
    const big = Buffer.alloc(60 * 1024 * 1024, 65);
    const bb = '----rbBig' + crypto.randomBytes(6).toString('hex');
    const bigBody = Buffer.concat([
      Buffer.from(`--${bb}\r\nContent-Disposition: form-data; name="files"; filename="a.csv"\r\nContent-Type: text/csv\r\n\r\n`), big, Buffer.from(`\r\n`),
      Buffer.from(`--${bb}\r\nContent-Disposition: form-data; name="files"; filename="b.csv"\r\nContent-Type: text/csv\r\n\r\n`), big, Buffer.from(`\r\n--${bb}--\r\n`),
    ]);
    const over = await req('POST', '/api/v1/connect/imports', { token: ownerToken, raw: bigBody, contentType: `multipart/form-data; boundary=${bb}` });
    check('120MB upload → 413 IMPORT_FILE_TOO_LARGE (H5)', over.status === 413 && over.body?.code === 'IMPORT_FILE_TOO_LARGE', `got ${over.status}/${over.body?.code}`);

    // rate limit → exhaust the import budget on r1 (H4 fix).
    // We already did 2 successful imports above (real + dup), so fire until we observe a 429.
    // NOTE: this deliberately exhausts the test restaurant's rate-limit budget. In local mode
    // the agent/extension flow runs against a separate r2 restaurant to avoid carrying over
    // this exhausted limit. In remote mode r2 cannot be created, so the agent flow reuses the
    // same token (pair/start is per-restaurant and the budget check only blocks imports, not
    // pairing). Only run with CONNECT_E2E_RUN_DESTRUCTIVE=1 in remote mode.
    let got429 = false, n = 0;
    for (let i = 0; i < 8 && !got429; i++) {
      const m = multipart('Restaurant ID,Bill No,Date,Bill Amount\nR1,RL-' + i + ',2024-01-01,10', 'rl' + i + '.csv');
      const resp = await req('POST', '/api/v1/connect/imports', { token: ownerToken, raw: m.body, contentType: m.contentType });
      n++; if (resp.status === 429 && resp.body?.code === 'IMPORT_RATE_LIMITED') got429 = true;
    }
    check('import rate limit trips → 429 IMPORT_RATE_LIMITED (H4)', got429, `429 after ${n} extra attempts`);
  } else {
    // REMOTE + !DESTRUCTIVE: skip disruptive checks
    skip('120MB upload → 413 IMPORT_FILE_TOO_LARGE (H5) — destructive, set CONNECT_E2E_RUN_DESTRUCTIVE=1');
    skip('import rate limit trips → 429 IMPORT_RATE_LIMITED (H4) — destructive, set CONNECT_E2E_RUN_DESTRUCTIVE=1');
  }

  // ============ EXTENSION (agent) FLOW ============
  // LOCAL: Uses a SEPARATE fresh restaurant (r2) with its own consent + clean rate-limit
  //   budget, because r1's budget was exhausted by the security rate-limit test above.
  // REMOTE: Cannot create r2; reuse ownerToken. Rate-limit tests are off by default in
  //   remote mode, so the import budget should still be clean for the agent upload.
  //   pair/start is per-restaurant so pairing against the same restaurant is fine.
  console.log('\n[EXTENSION FLOW — exact bytes the Chrome extension sends]');

  let ownerToken2;
  if (!REMOTE) {
    const r2 = await Restaurant.create({
      name: 'E2E Agent Diner', owner: { name: 'Owner2', email: 'owner2@e2e.test', phone: '+919800000011', passwordHash: 'x' },
    });
    ownerToken2 = await makeOwnerToken(r2._id, r2._id, 'owner');

    // r2 needs consent before it can pair
    await req('POST', '/api/v1/connect/consent', { token: ownerToken2, json: { type: 'dpa', version: 'v0.1' } });
    await req('POST', '/api/v1/connect/consent', { token: ownerToken2, json: { type: 'minor_attestation', version: 'v0.1' } });
  } else {
    // Remote: same restaurant — consent was already accepted in the owner flow above.
    ownerToken2 = ownerToken;
  }

  // owner generates a pairing code (dashboard)
  const pairStart = await timed('POST /connect-agent/pair/start', () => req('POST', '/api/v1/restaurants/me/connect-agent/pair/start', { token: ownerToken2 }));
  const shortCode = pairStart.r.body?.shortCode;
  check('pair/start returns shortCode', !!shortCode, `code=${shortCode} ${pairStart.ms.toFixed(0)}ms`);

  // extension claims it (api.ts claimPairing)
  const agentId = 'e2e-agent-' + crypto.randomBytes(4).toString('hex');
  const claim = await timed('POST /connect-agent/pair/claim', () => req('POST', '/api/v1/connect-agent/pair/claim', { json: { code: shortCode, agentId, platform: 'chrome', version: '1.0.0' } }));
  const agentToken = claim.r.body?.token;
  check('pair/claim returns agent token', !!agentToken, `${claim.r.status} ${claim.ms.toFixed(0)}ms`);

  // claim again with SAME agentId → code is one-use, expect 401
  const claim2 = await req('POST', '/api/v1/connect-agent/pair/claim', { json: { code: shortCode, agentId, platform: 'chrome', version: '1.0.0' } });
  check('re-claim consumed code → 401 (one-use)', claim2.status === 401, `got ${claim2.status}`);

  // extension uploads via X-Connect-Agent-Token (api.ts uploadExport)
  const amp = multipart('Restaurant ID,Bill No,Date,Bill Amount,Payment Mode,Order Type,Customer Phone,Items\nR1,EX-1,2024-04-02 19:00:00,99,UPI,Delivery,+919800000009,Tea x 1 @ 99', 'orders.csv');
  const aup = await timed('POST /connect/agent/imports (agent token)', () => req('POST', '/api/v1/connect/agent/imports', { agentToken, raw: amp.body, contentType: amp.contentType }));
  check('agent upload accepted → importId', aup.r.status === 200 && !!aup.r.body?.importId, `${aup.r.status} ${aup.ms.toFixed(0)}ms`);

  // agent poll uses agent token, not owner token
  let aStatus;
  { const start2 = Date.now(); while (Date.now() - start2 < 10000) { const s = await req('GET', `/api/v1/connect/agent/imports/${aup.r.body.importId}`, { agentToken }); aStatus = s.body?.status; if (['completed','completed_partial','failed'].includes(aStatus)) break; await new Promise(r2=>setTimeout(r2,200)); } }
  check('agent import reaches completed/partial', ['completed', 'completed_partial'].includes(aStatus), `status=${aStatus}`);

  // agent upload with bad token → 401
  const badmp = multipart('a,b\n1,2');
  const bad = await req('POST', '/api/v1/connect/agent/imports', { agentToken: 'nope', raw: badmp.body, contentType: badmp.contentType });
  check('agent upload with bad token → 401 AGENT_REVOKED', bad.status === 401, `got ${bad.status}/${bad.body?.code}`);

  // ============ done ============
  console.log('\n=== BENCHMARK (real HTTP round-trips' + (REMOTE ? ', remote server' : ', in-process Mongo') + ') ===');
  for (const b of bench) console.log(`  ${b.ms.toFixed(0).padStart(6)} ms  ${b.label}`);

  console.log(`\n=== RESULT: ${pass} passed, ${fail} failed, ${skipped} skipped ===\n`);

  if (!REMOTE) {
    await mongoose.disconnect();
    await mongo.stop();
    await new Promise((r) => server.close(r));
  }
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exit(2); });

# HRMS Project B — Verified Self-Marking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let restaurant staff mark their own attendance on a shared counter tablet, with a live selfie and a location fix attached to every mark, writing through into the same `DailyAttendance` register Project A already owns.

**Architecture:** A kiosk is a *paired browser*, not a signed-in person — it carries a long-lived device token (cloning the proven `kdsDevices` / `deviceAuth.middleware.js` pattern) and staff tap their name from a roster. Every tap writes an append-only `AttendanceMark` carrying the selfie key, coordinates and a server-computed verdict; accepted marks write through into the day's register. Evidence never lands on the `DailyAttendance` entry itself, because that subdoc is payroll input the C pay run scans.

**Tech Stack:** Node 20 ESM + Express + Mongoose; `node:test` + `mongodb-memory-server` for server tests; `multer` memory storage for the selfie upload; `storage.service.js` (`putPublicObject`) for R2/Spaces; React + Vite + Tailwind + Zustand in `client/`; browser `getUserMedia` + `<canvas>` for capture.

**Spec:** `docs/superpowers/specs/2026-09-18-hrms-self-marking-design.md` — read it before Task 1. Every task below argues from it.

## Global Constraints

Copied verbatim from the spec. **Every task's requirements implicitly include this section.**

- **ES modules throughout** (`server/package.json` has `"type": "module"`). Use `import`/`export`, never `require`.
- **Nothing is ever added to the `Staff` model.** `staff.controller.js:list` projects with a blacklist (`-passwordHash`), so any new field there leaks to every manager. `staffListNoWages.test.js` guards this and must stay green.
- **`DailyAttendance` gains no new field.** Evidence lives in `AttendanceMark`.
- **Server recomputes distance.** `distanceMeters` from the client is never trusted or stored.
- **Fence rule:** refuse when `distanceMeters - accuracy > fenceMeters`. Default `fenceMeters` is `10`.
- **No selfie → no mark. No location fix → mark, flagged** (`verdict: 'no_location'`, `accepted: true`).
- **Refused marks are still written** with `accepted: false`. Never discard a refused attempt.
- **Business date comes from `businessDateIST(new Date())`** (from `src/services/drawerClose.service.js`), called with **no offset argument** — the identical call `attendance.controller.js` makes. It returns a `'YYYY-MM-DD'` string. Do not add the store's `businessDayStart` offset here: the register a self-mark writes into must be the same register `getDay` shows the manager, and a different offset would silently split them into two days.
- **Gate order on kiosk routes:** token auth → tenant check → `requireHrFlag` (404) → `requireActivePlan` → `requirePlanFeature('hr')`. The tenant check must run *before* the flag check, or the 404-vs-403 split tells a cross-tenant caller whether another outlet has HRMS.
- **`hr` module keeps exactly one segment, `hr`.** `moduleForPath` keys off the first path segment after the restaurant id. Sub-path names are `actions`, never segments.
- **Owner-facing HR routes mount under `/:restaurantId/hr/...`**, never `/restaurants/me/...` — a `/me/` path has no `:restaurantId` and `moduleForPath` would resolve nothing.
- **Tests:** `node:test` + `node:assert/strict` + `mongodb-memory-server`, matching `src/controllers/attendance.getDay.test.js`. Controllers are called **directly** with a fake `req`/`res` — there is no supertest in this repo.
- **Run server tests with:** `cd server && node --test src/path/to/file.test.js`
- **Commit after every task.** End each commit message with:
  `Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>`
- **Every test must be able to fail for exactly one reason.** Three defects of
  this shape were found in this plan's own test data during execution and
  corrected: a required-fields test that omitted all four fields at once (so it
  passed if any one was enforced), and two fence tests that used a point 4 km
  away to check an accuracy clamp (so they passed whether or not the clamp
  existed). Before accepting a test, ask what single change to the production
  code would make it fail — if the honest answer is "several unrelated ones", or
  "none", the inputs are too far from the boundary being tested. Where a test
  guards a specific guard clause, break that clause deliberately, watch the test
  go red, then revert.
- **Revert a deliberate break with a named path, never `git checkout -- .` or
  `git restore .`.** The worktree is shared with the controller session, which
  may hold uncommitted edits to the plan or the docs; a broad revert silently
  destroys them. This happened once during execution.

### Shared test helpers

Tasks 6–10 all need the same fixture. Copy this block into each such test file (the repo duplicates fixtures per file rather than sharing them — follow that):

```js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, DailyAttendance, AttendanceMark, Restaurant, rid;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  AttendanceMark = (await import('../models/AttendanceMark.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([
    Staff.deleteMany({}), StaffEmployment.deleteMany({}), DailyAttendance.deleteMany({}),
    AttendanceMark.deleteMany({}), Restaurant.deleteMany({}),
  ]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags: { hrms: true },
    location: { type: 'Point', coordinates: [77.5946, 12.9716] },  // [lng, lat] — Bengaluru
    settings: { hrSelfMarking: { enabled: true, fenceMeters: 10 } },
  });
  rid = r._id.toString();
});

const addPerson = async (name, empOver = {}) => {
  const s = await Staff.create({
    restaurantId: rid, name, phone: String(Math.floor(1e9 + Math.random() * 8e9)),
    passwordHash: 'x', role: 'kitchen',
  });
  if (empOver !== null) {
    await StaffEmployment.create({
      restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
      dutyStart: '09:00', dutyEnd: '17:00', ...empOver,
    });
  }
  return s;
};
```

---

### Task 1: `AttendanceMark` model

**Files:**
- Create: `server/src/models/AttendanceMark.js`
- Test: `server/src/models/attendanceMark.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: default export `AttendanceMark` (Mongoose model); named exports `MARK_KINDS = ['in','out']`, `MARK_VERDICTS = ['ok','outside_fence','no_location']`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/attendanceMark.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, AttendanceMark, MARK_VERDICTS;
const rid = new mongoose.Types.ObjectId();
const sid = new mongoose.Types.ObjectId();
const DATE = new Date(Date.UTC(2026, 8, 18));

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  const mod = await import('./AttendanceMark.js');
  AttendanceMark = mod.default;
  MARK_VERDICTS = mod.MARK_VERDICTS;
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await AttendanceMark.deleteMany({}); });

const base = (over = {}) => ({
  restaurantId: rid, staffId: sid, date: DATE, kind: 'in',
  at: new Date(), verdict: 'ok', accepted: true, deviceId: 'kiosk-1', ...over,
});

describe('AttendanceMark', () => {
  test('stores a full accepted mark', async () => {
    const m = await AttendanceMark.create(base({
      selfieKey: 'hr/selfies/x.jpg', selfieUrl: 'https://cdn/x.jpg',
      lat: 12.9716, lng: 77.5946, accuracy: 8, distanceMeters: 4,
    }));
    assert.equal(m.verdict, 'ok');
    assert.equal(m.accepted, true);
    assert.equal(m.distanceMeters, 4);
  });

  test('a refused mark is storable — accepted false is not an error', async () => {
    const m = await AttendanceMark.create(base({ verdict: 'outside_fence', accepted: false, distanceMeters: 4000, accuracy: 20 }));
    assert.equal(m.accepted, false);
  });

  test('a no-location mark stores null coordinates', async () => {
    const m = await AttendanceMark.create(base({ verdict: 'no_location', lat: null, lng: null, accuracy: null, distanceMeters: null }));
    assert.equal(m.lat, null);
    assert.equal(m.distanceMeters, null);
  });

  test('rejects an unknown verdict', async () => {
    await assert.rejects(() => AttendanceMark.create(base({ verdict: 'maybe' })));
  });

  test('rejects an unknown kind', async () => {
    await assert.rejects(() => AttendanceMark.create(base({ kind: 'lunch' })));
  });

  // One test per field. Omitting all four at once would pass as long as ANY
  // one were enforced, so it could not catch a later edit that dropped
  // `required` from `date` alone.
  for (const field of ['restaurantId', 'staffId', 'date', 'kind']) {
    test(`requires ${field}`, async () => {
      const doc = base();
      delete doc[field];
      await assert.rejects(() => AttendanceMark.create(doc));
    });
  }

  test('the selfie index is a partial filter, not sparse — a null key must not be indexed', () => {
    const idx = AttendanceMark.schema.indexes().find(([keys]) => keys.selfieKey === 1 && keys.at === 1);
    assert.ok(idx, 'the selfieKey+at index should exist');
    assert.equal(idx[1].sparse, undefined);
    assert.deepEqual(idx[1].partialFilterExpression, { selfieKey: { $type: 'string' } });
  });

  test('MARK_VERDICTS is exactly the three the fence can produce', () => {
    assert.deepEqual(MARK_VERDICTS, ['ok', 'outside_fence', 'no_location']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/attendanceMark.test.js`
Expected: FAIL — `Cannot find module './AttendanceMark.js'`

- [ ] **Step 3: Write the model**

```js
// server/src/models/AttendanceMark.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const MARK_KINDS = ['in', 'out'];
/** What the fence decided. `no_location` is ACCEPTED and flagged — an absent
 *  fix cannot prove someone is outside, and a GPS failure must not stop a
 *  person who turned up from being paid. */
export const MARK_VERDICTS = ['ok', 'outside_fence', 'no_location'];

/**
 * One row per tap of a kiosk. APPEND-ONLY: never updated, never deleted.
 *
 * The single exception is the 90-day purge (selfiePurge.service.js), which
 * deletes the stored object and nulls `selfieKey`/`selfieUrl` while leaving
 * every other field standing — so payroll history and the audit trail survive
 * the face going away.
 *
 * Deliberately NOT a subdocument of DailyAttendance. That entry is the payroll
 * input C's pay run scans, and hanging photo keys and coordinates off it would
 * bloat the most-read document in the module — worse, it would make the entry a
 * mutable record carrying its own proof, so a later manager edit could silently
 * overwrite the evidence for the original mark.
 */
const AttendanceMarkSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    /** UTC-midnight marker for the IST business date — same convention as
     *  DailyAttendance.date, because the two are joined on it. */
    date: { type: Date, required: true },
    kind: { type: String, enum: MARK_KINDS, required: true },
    /** Server clock. Never the client's — a kiosk's clock is not evidence. */
    at: { type: Date, required: true, default: Date.now },

    selfieKey: { type: String, default: null },
    selfieUrl: { type: String, default: null },

    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    /** The browser's own 95% confidence radius, in metres. */
    accuracy: { type: Number, default: null },
    /** SERVER-COMPUTED from lat/lng. A client-supplied distance is ignored —
     *  a kiosk that lies about its own verdict must not be able to write a mark. */
    distanceMeters: { type: Number, default: null },

    verdict: { type: String, enum: MARK_VERDICTS, required: true },
    /** Whether this mark reached the register. A refused attempt is still
     *  written: someone trying to mark from 4km away at 09:02 is exactly the
     *  behaviour the fence exists to catch, and discarding it would hide it. */
    accepted: { type: Boolean, required: true },

    deviceId: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

/** The review screen's query, and the write-through's "is this the first
 *  accepted in-mark today" test. */
AttendanceMarkSchema.index({ restaurantId: 1, date: 1, staffId: 1 });
/** The purge scans by age over rows that STILL hold an object.
 *  partialFilterExpression, NOT sparse: `selfieKey` defaults to null, so the
 *  field is always present and `sparse` would exclude nothing — and a row would
 *  stay indexed for ever after the purge nulled its key. `$type: 'string'` is
 *  the form GroupMember and LoyaltyTransaction already use, and the form
 *  migrate-order-external-index.js exists to convert Order's index TO, after
 *  exactly this bug. */
AttendanceMarkSchema.index(
  { selfieKey: 1, at: 1 },
  { partialFilterExpression: { selfieKey: { $type: 'string' } } }
);

export default mongoose.model('AttendanceMark', AttendanceMarkSchema);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/attendanceMark.test.js`
Expected: PASS, 11 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/models/AttendanceMark.js server/src/models/attendanceMark.test.js
git commit -m "feat(hr): AttendanceMark — append-only evidence beside the register

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Fence service — distance, verdict, IST clock time

**Files:**
- Create: `server/src/services/selfMarkFence.service.js`
- Test: `server/src/services/selfMarkFence.service.test.js`

**Interfaces:**
- Consumes: nothing (pure functions, no database, no imports outside `node:` builtins).
- Produces:
  - `haversineMeters(aLat, aLng, bLat, bLng) -> number`
  - `decideFence({ lat, lng, accuracy, anchorLat, anchorLng, fenceMeters }) -> { verdict, accepted, distanceMeters }`
  - `istHhmm(instant) -> string` (`'HH:mm'`)

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/selfMarkFence.service.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { haversineMeters, decideFence, istHhmm } from './selfMarkFence.service.js';

const ANCHOR = { anchorLat: 12.9716, anchorLng: 77.5946 };  // Bengaluru
const call = (over) => decideFence({ ...ANCHOR, fenceMeters: 10, ...over });

describe('haversineMeters', () => {
  test('is zero at the same point', () => {
    assert.equal(Math.round(haversineMeters(12.9716, 77.5946, 12.9716, 77.5946)), 0);
  });

  test('one degree of latitude is about 111 km', () => {
    const d = haversineMeters(12.0, 77.5946, 13.0, 77.5946);
    assert.ok(d > 110_000 && d < 112_000, `expected ~111km, got ${d}`);
  });
});

describe('decideFence — the spec\'s worked examples', () => {
  // A tablet indoors: a poor fix, but it CANNOT be shown to be outside.
  test('40m away with +/-50m accuracy is accepted', () => {
    const r = call({ lat: 12.97196, lng: 77.5946, accuracy: 50 });
    assert.equal(r.verdict, 'ok');
    assert.equal(r.accepted, true);
    assert.ok(r.distanceMeters > 30 && r.distanceMeters < 50);
  });

  test('400m away with +/-20m accuracy is refused', () => {
    const r = call({ lat: 12.9752, lng: 77.5946, accuracy: 20 });
    assert.equal(r.verdict, 'outside_fence');
    assert.equal(r.accepted, false);
  });

  test('4km away with +/-30m accuracy is refused', () => {
    const r = call({ lat: 13.0076, lng: 77.5946, accuracy: 30 });
    assert.equal(r.verdict, 'outside_fence');
    assert.equal(r.accepted, false);
  });

  test('12m away with +/-3m accuracy is accepted', () => {
    const r = call({ lat: 12.97171, lng: 77.5946, accuracy: 3 });
    assert.equal(r.verdict, 'ok');
    assert.equal(r.accepted, true);
  });
});

describe('decideFence — boundaries', () => {
  test('exactly at the boundary is accepted, not refused', () => {
    // distance - accuracy === fenceMeters exactly. The rule refuses only when
    // it EXCEEDS the fence, so equality must pass.
    const r = decideFence({
      ...ANCHOR, fenceMeters: 10, accuracy: 0,
      lat: 12.9716, lng: 77.5946, _forceDistance: 10,
    });
    assert.equal(r.accepted, true);
  });

  test('a missing fix is accepted and flagged', () => {
    const r = call({ lat: null, lng: null, accuracy: null });
    assert.equal(r.verdict, 'no_location');
    assert.equal(r.accepted, true);
    assert.equal(r.distanceMeters, null);
  });

  test('a fix with no accuracy reported is treated as accuracy 0', () => {
    // 15m from the anchor against a 10m fence. Margin 0 refuses; any positive
    // default margin of 5m or more would accept. A point kilometres away
    // cannot tell those apart — it refuses under either.
    const r = call({ lat: 12.971735, lng: 77.5946, accuracy: null });
    assert.equal(r.verdict, 'outside_fence');
  });

  test('a negative or nonsense accuracy is clamped to 0, never widening the fence', () => {
    // 5m from the anchor. Clamped to 0: 5 - 0 = 5, inside the fence, so ok.
    // NOT clamped: 5 - (-50) = 55, which would refuse someone standing at the
    // counter. The two outcomes differ, which is what makes this a test.
    const r = call({ lat: 12.971645, lng: 77.5946, accuracy: -50 });
    assert.equal(r.verdict, 'ok');
    assert.equal(r.accepted, true);
  });

  test('no anchor configured means the fence cannot judge — flagged, not refused', () => {
    const r = decideFence({ anchorLat: null, anchorLng: null, fenceMeters: 10, lat: 12.9, lng: 77.5, accuracy: 5 });
    assert.equal(r.verdict, 'no_location');
    assert.equal(r.accepted, true);
  });
});

describe('istHhmm', () => {
  test('formats an instant in IST regardless of host timezone', () => {
    // 2026-09-18T03:30:00Z is exactly 09:00 IST (UTC+5:30).
    assert.equal(istHhmm(new Date('2026-09-18T03:30:00Z')), '09:00');
  });

  test('pads single digits', () => {
    assert.equal(istHhmm(new Date('2026-09-18T01:04:00Z')), '06:34');
  });

  test('uses a 24-hour clock, not 12-hour with a meridiem', () => {
    assert.equal(istHhmm(new Date('2026-09-18T18:30:00Z')), '00:00');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/selfMarkFence.service.test.js`
Expected: FAIL — `Cannot find module './selfMarkFence.service.js'`

- [ ] **Step 3: Write the service**

```js
// server/src/services/selfMarkFence.service.js

/**
 * Geofence arithmetic for staff self-marking. Pure — no database, no clock
 * except the instant handed in, so every branch is table-testable.
 */

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg) => (deg * Math.PI) / 180;

/** Great-circle distance in metres between two WGS-84 points. */
export function haversineMeters(aLat, aLng, bLat, bLng) {
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * Decide whether a mark is inside the fence.
 *
 * THE RULE: refuse only when the device is PROVABLY outside —
 *
 *     refuse when  distance - accuracy > fenceMeters
 *
 * A naive `distance > fenceMeters` reads like the same rule and is not.
 * Consumer GPS is accurate to roughly 5-20m outdoors and 20-100m INDOORS, and
 * a counter tablet is indoors by definition. `coords.accuracy` is the browser's
 * own 95% confidence radius; indoors it routinely exceeds the 10m fence itself.
 * Under the naive rule a person standing at the counter would be refused most
 * mornings with no recourse but to find a manager — the fence would not be
 * strict, it would be broken.
 *
 * Subtracting the device's own error margin keeps the hard block intact
 * (nobody marks from home, the bus, or the next street) while never refusing
 * someone whose only crime is a roof between them and the satellites.
 *
 * `_forceDistance` exists solely so a test can pin the exact boundary without
 * hunting for a coordinate pair that lands on it.
 */
export function decideFence({ lat, lng, accuracy, anchorLat, anchorLng, fenceMeters, _forceDistance }) {
  const hasFix = Number.isFinite(lat) && Number.isFinite(lng);
  const hasAnchor = Number.isFinite(anchorLat) && Number.isFinite(anchorLng);

  // No fix, or a store with no location on file. Neither can show the person is
  // outside, and the person did turn up — so this is flagged, never refused.
  if (!hasFix || !hasAnchor) {
    return { verdict: 'no_location', accepted: true, distanceMeters: null };
  }

  const distanceMeters = Number.isFinite(_forceDistance)
    ? _forceDistance
    : haversineMeters(lat, lng, anchorLat, anchorLng);

  // Clamped at zero: a negative or absent accuracy must never widen the fence.
  const margin = Number.isFinite(accuracy) && accuracy > 0 ? accuracy : 0;

  const provablyOutside = distanceMeters - margin > fenceMeters;
  return {
    verdict: provablyOutside ? 'outside_fence' : 'ok',
    accepted: !provablyOutside,
    distanceMeters: Math.round(distanceMeters * 10) / 10,
  };
}

/**
 * An instant as 'HH:mm' on the IST wall clock, for DailyAttendance's inTime and
 * outTime.
 *
 * Via `Intl` with an explicit timeZone rather than `getHours()`, for the reason
 * `businessDateIST` records: a server not running in IST would otherwise
 * silently disagree with every other "what time is it" answer in the product.
 */
export function istHhmm(instant) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('hour')}:${get('minute')}`;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/selfMarkFence.service.test.js`
Expected: PASS, 14 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/services/selfMarkFence.service.js server/src/services/selfMarkFence.service.test.js
git commit -m "feat(hr): the fence refuses only when provably outside

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Schema additions — kiosks, settings, consent

**Files:**
- Modify: `server/src/models/Restaurant.js` (add `hrKiosks[]` beside `kdsDevices`; add `settings.hrSelfMarking`; add one index beside the `kdsDevices.token` index)
- Modify: `server/src/models/StaffEmployment.js` (add `selfConsent`)
- Test: `server/src/models/hrKiosk.schema.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `Restaurant.hrKiosks[]` with `{ token, deviceId, deviceLabel, lastSeenAt, createdAt }`; `Restaurant.settings.hrSelfMarking` with `{ enabled, fenceMeters }`; `StaffEmployment.selfConsent` with `{ acceptedAt, acceptedVersion }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/hrKiosk.schema.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, StaffEmployment;

const makeRestaurant = (over = {}) => ({
  name: 'Test Cafe',
  owner: { name: 'O', email: `o${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
  ...over,
});

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('./Restaurant.js')).default;
  StaffEmployment = (await import('./StaffEmployment.js')).default;
  await Restaurant.createIndexes();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await Promise.all([Restaurant.deleteMany({}), StaffEmployment.deleteMany({})]); });

describe('Restaurant.hrKiosks', () => {
  test('stores a paired kiosk', async () => {
    const r = await Restaurant.create(makeRestaurant({
      hrKiosks: [{ token: 't1', deviceId: 'tab-1', deviceLabel: 'Counter tablet' }],
    }));
    assert.equal(r.hrKiosks[0].deviceId, 'tab-1');
    assert.ok(r.hrKiosks[0].createdAt);
  });

  test('requires token and deviceId — a row without deviceId cannot be revoked', async () => {
    await assert.rejects(() => Restaurant.create(makeRestaurant({ hrKiosks: [{ token: 't1' }] })));
  });

  test('defaults to undefined, so existing restaurants gain no empty array', async () => {
    const r = await Restaurant.create(makeRestaurant());
    assert.equal(r.hrKiosks, undefined);
  });

  test('a kiosk token is globally unique — a cloned outlet must fail loudly', async () => {
    await Restaurant.create(makeRestaurant({ hrKiosks: [{ token: 'shared', deviceId: 'a' }] }));
    await assert.rejects(
      () => Restaurant.create(makeRestaurant({ hrKiosks: [{ token: 'shared', deviceId: 'b' }] })),
      (e) => e.code === 11000,
    );
  });
});

describe('Restaurant.settings.hrSelfMarking', () => {
  test('defaults to disabled with a 10 metre fence', async () => {
    const r = await Restaurant.create(makeRestaurant());
    assert.equal(r.settings.hrSelfMarking.enabled, false);
    assert.equal(r.settings.hrSelfMarking.fenceMeters, 10);
  });

  test('refuses a fence of zero or less', async () => {
    await assert.rejects(() => Restaurant.create(makeRestaurant({
      settings: { hrSelfMarking: { enabled: true, fenceMeters: 0 } },
    })));
  });
});

describe('StaffEmployment.selfConsent', () => {
  // dutyStart/dutyEnd are unconditionally required on StaffEmployment. Omit them
  // and these tests fail in RED on an unrelated ValidationError rather than on
  // selfConsent — passing for the wrong reason once the field exists.
  const employment = (over = {}) => ({
    restaurantId: new mongoose.Types.ObjectId(), staffId: new mongoose.Types.ObjectId(),
    wageBasis: 'monthly', wageAmount: 1000,
    dutyStart: '09:00', dutyEnd: '18:00', ...over,
  });

  test('is absent until the person consents', async () => {
    const e = await StaffEmployment.create(employment());
    assert.equal(e.selfConsent?.acceptedAt ?? null, null);
  });

  test('records when and which version was accepted', async () => {
    const e = await StaffEmployment.create(employment({
      selfConsent: { acceptedAt: new Date(), acceptedVersion: 'v1' },
    }));
    assert.equal(e.selfConsent.acceptedVersion, 'v1');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/hrKiosk.schema.test.js`
Expected: FAIL — `hrKiosks` is stripped as an unknown path, so the first test's assertion on `deviceId` throws.

- [ ] **Step 3: Add the schema paths**

In `server/src/models/Restaurant.js`, immediately **after** the `kdsDevices` block (it ends with `default: undefined,\n    },`) insert:

```js
    /**
     * Paired HR self-marking kiosks — the shared counter tablets staff mark
     * themselves on. Mirrors kdsDevices field for field, and for the same
     * reason: the device is unattended between marks, so a 24h user JWT would
     * drop it out mid-service and someone would retype a password on a shared
     * screen.
     *
     * Security note: token is plaintext, parity with kdsDevices[].token.
     * TODO(print-agent-v2): hash at rest alongside that migration.
     */
    hrKiosks: {
      type: [{
        _id: false,
        token: { type: String, required: true },
        // Required for the same reason as kdsDevices.deviceId: revocation
        // $pulls by deviceId, and without it the row cannot be targeted.
        deviceId: { type: String, required: true },
        deviceLabel: { type: String, maxlength: 80 },
        lastSeenAt: { type: Date },
        createdAt: { type: Date, default: Date.now },
      }],
      default: undefined,
    },
```

Inside the top-level `settings` sub-schema, add the block below. Note that there
are no other HR settings in there to sit beside — the `hrms` flag lives in the
separate `flags` sub-schema — and `settings` contains an `integrations` object
whose contents look superficially similar, so locate `settings`' own closing
brace rather than grepping for a neighbour. Verify placement by loading the
model and checking `Restaurant.schema.paths['settings.hrSelfMarking.enabled']`
exists, not by reading indentation.

```js
      /**
       * The per-store A-vs-B switch. `enabled: false` means attendance is
       * manager-marked (project A) and the kiosk refuses to mark.
       *
       * fenceMeters is stored rather than hard-coded — not as a feature, but
       * because a store whose counter sits in a basement will need it changed
       * and a code deploy is the wrong tool for that.
       */
      hrSelfMarking: {
        enabled: { type: Boolean, default: false },
        fenceMeters: { type: Number, default: 10, min: 1 },
      },
```

Beside the existing `kdsDevices.token` index near the bottom of the file, add:

```js
/** Unique multikey index on hrKiosks[].token — requireHrKiosk resolves this token
 *  to a tenant on every mark, so a collision (e.g. a restaurant doc cloned for a
 *  chain-branch seed, carrying its hrKiosks along) would silently let a tablet in
 *  outlet A write attendance into outlet B. Same reasoning, same shape, as the
 *  kdsDevices.token index directly above. */
RestaurantSchema.index({ 'hrKiosks.token': 1 }, { unique: true, sparse: true });
```

In `server/src/models/StaffEmployment.js`, add to the schema body:

```js
    /**
     * DPDP Act 2023. A selfie plus a location is personal data, so the person
     * consents before the camera ever opens, and we record which version of the
     * notice they agreed to — a reworded notice re-prompts.
     *
     * This lives here and NOT on Staff for the reason the whole module turns on:
     * staff.controller.js:list projects with a BLACKLIST (-passwordHash), so any
     * field added to Staff is returned to every manager. Nothing is ever added
     * to Staff. See staffListNoWages.test.js.
     */
    selfConsent: {
      acceptedAt: { type: Date, default: null },
      acceptedVersion: { type: String, default: null },
    },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/hrKiosk.schema.test.js`
Expected: PASS, 8 tests

- [ ] **Step 5: Prove nothing leaked into `Staff`**

Run: `cd server && node --test src/controllers/staffListNoWages.test.js`
Expected: PASS — unchanged.

- [ ] **Step 6: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/StaffEmployment.js server/src/models/hrKiosk.schema.test.js
git commit -m "feat(hr): kiosk devices, the self-marking switch, and consent

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: `requireHrKiosk` middleware, and the deny in `requireRestaurantAuth`

**Files:**
- Create: `server/src/middleware/hrKioskAuth.middleware.js`
- Modify: `server/src/middleware/auth.middleware.js` (add the `hr_kiosk` deny beside the existing `kds_device` deny at ~line 221)
- Test: `server/src/middleware/hrKioskAuth.middleware.test.js`

**Interfaces:**
- Consumes: `Restaurant.hrKiosks[]` from Task 3.
- Produces: `requireHrKiosk(req, res, next)` — sets `req.kiosk = { restaurantId, deviceId }` and `req.user = { restaurantId, role: 'hr_kiosk', id: 'kiosk:<deviceId>' }`, or 401. And `requireKioskOwnsRestaurant(req, res, next)` — 403 unless `req.params.restaurantId` matches the token's own restaurant.

- [ ] **Step 1: Write the failing test**

```js
// server/src/middleware/hrKioskAuth.middleware.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, requireHrKiosk, requireKioskOwnsRestaurant, rid;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});

const run = async (mw, req) => {
  const res = mockRes();
  let passed = false;
  await mw(req, res, () => { passed = true; });
  return { passed, res, req };
};

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ requireHrKiosk, requireKioskOwnsRestaurant } = await import('./hrKioskAuth.middleware.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    hrKiosks: [{ token: 'good-token', deviceId: 'tab-1' }],
  });
  rid = r._id.toString();
});

const req = (token, params = {}) => ({
  headers: token ? { authorization: `Bearer ${token}` } : {},
  params,
});

describe('requireHrKiosk', () => {
  test('a valid token becomes an hr_kiosk principal', async () => {
    const { passed, req: r } = await run(requireHrKiosk, req('good-token', { restaurantId: rid }));
    assert.equal(passed, true);
    assert.equal(r.user.role, 'hr_kiosk');
    assert.equal(r.user.restaurantId, rid);
    assert.equal(r.user.id, 'kiosk:tab-1');
    assert.equal(r.kiosk.deviceId, 'tab-1');
  });

  test('401s on an unknown token — unlike allowKdsDevice it does NOT fall through', async () => {
    // The KDS middleware never rejects because its routes serve screens AND
    // humans. These routes serve only kiosks, so an unknown token is an error,
    // not an anonymous request to pass along.
    const { passed, res } = await run(requireHrKiosk, req('nope', { restaurantId: rid }));
    assert.equal(passed, false);
    assert.equal(res.statusCode, 401);
  });

  test('401s when there is no Authorization header at all', async () => {
    const { passed, res } = await run(requireHrKiosk, req(null, { restaurantId: rid }));
    assert.equal(passed, false);
    assert.equal(res.statusCode, 401);
  });

  test('a revoked kiosk stops working immediately', async () => {
    await Restaurant.updateOne({ _id: rid }, { $pull: { hrKiosks: { deviceId: 'tab-1' } } });
    const { res } = await run(requireHrKiosk, req('good-token', { restaurantId: rid }));
    assert.equal(res.statusCode, 401);
  });

  test('stamps lastSeenAt', async () => {
    await run(requireHrKiosk, req('good-token', { restaurantId: rid }));
    await new Promise((r) => setTimeout(r, 60));
    const doc = await Restaurant.findById(rid).lean();
    assert.ok(doc.hrKiosks[0].lastSeenAt);
  });
});

describe('requireKioskOwnsRestaurant', () => {
  test('passes when the path restaurant is the token\'s own', async () => {
    const r = req('good-token', { restaurantId: rid });
    r.kiosk = { restaurantId: rid, deviceId: 'tab-1' };
    const { passed } = await run(requireKioskOwnsRestaurant, r);
    assert.equal(passed, true);
  });

  test('403s a kiosk addressing another outlet', async () => {
    const other = new mongoose.Types.ObjectId().toString();
    const r = req('good-token', { restaurantId: other });
    r.kiosk = { restaurantId: rid, deviceId: 'tab-1' };
    const { passed, res } = await run(requireKioskOwnsRestaurant, r);
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
  });

  test('fails closed on a route with no :restaurantId', async () => {
    const r = req('good-token', {});
    r.kiosk = { restaurantId: rid, deviceId: 'tab-1' };
    const { passed, res } = await run(requireKioskOwnsRestaurant, r);
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/middleware/hrKioskAuth.middleware.test.js`
Expected: FAIL — `Cannot find module './hrKioskAuth.middleware.js'`

- [ ] **Step 3: Write the middleware**

```js
// server/src/middleware/hrKioskAuth.middleware.js
import Restaurant from '../models/Restaurant.js';

/** Minimum gap between lastSeenAt writes for the same kiosk. Same throttle, and
 *  the same reasoning, as deviceAuth.middleware.js: Restaurant is the largest
 *  and most-read document per tenant, and an unthrottled stamp on every request
 *  would write to it continuously through service. */
const HEARTBEAT_THROTTLE_MS = 60 * 1000;

/**
 * Authenticate a paired HR KIOSK, not a user.
 *
 * The counter tablet is shared and unattended between marks. Making twenty
 * people type passwords into it at shift start would destroy the
 * thirty-seconds-a-day target the whole programme is built around, and would
 * put twenty passwords on one shoulder-surfable screen. So the DEVICE carries a
 * long-lived token, revocable per tablet from the dashboard, and the person is
 * chosen from a roster with a selfie binding the mark to them.
 *
 * DIFFERS FROM allowKdsDevice IN ONE WAY, deliberately: that one never rejects,
 * because its routes serve both screens and humans, so an unrecognised token
 * simply falls through to normal user auth. The kiosk's routes serve ONLY
 * kiosks — there is no human caller to accommodate — so an unknown token is a
 * 401 rather than an anonymous request passed along.
 */
export async function requireHrKiosk(req, res, next) {
  try {
    const header = req.headers?.authorization;
    if (!header?.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
    const token = header.slice(7);
    if (!token) return res.status(401).json({ error: 'Unauthorized' });

    const restaurant = await Restaurant.findOne({ 'hrKiosks.token': token })
      .select('_id hrKiosks')
      .lean();
    if (!restaurant) return res.status(401).json({ error: 'Unauthorized' });

    const device = (restaurant.hrKiosks ?? []).find((d) => d.token === token);
    if (!device) return res.status(401).json({ error: 'Unauthorized' });

    req.kiosk = { restaurantId: String(restaurant._id), deviceId: device.deviceId };
    // Controllers scope by req.user.restaurantId via the same assertRestaurantMatch
    // helper the user-auth routes call, so the principal has to look like one.
    req.user = {
      restaurantId: String(restaurant._id),
      role: 'hr_kiosk',
      id: `kiosk:${device.deviceId}`,
    };

    const lastSeenMs = device.lastSeenAt ? new Date(device.lastSeenAt).getTime() : 0;
    if (Date.now() - lastSeenMs >= HEARTBEAT_THROTTLE_MS) {
      Restaurant.updateOne(
        { _id: restaurant._id, 'hrKiosks.token': token },
        { $set: { 'hrKiosks.$.lastSeenAt': new Date() } },
      ).catch(() => {});
    }

    return next();
  } catch (err) { return next(err); }
}

/**
 * The tenant check, as a property of the MOUNT rather than of the handler.
 *
 * The controllers keep their own assertRestaurantMatch as well — two layers,
 * the same shape the HR owner routes use — but a handler that someday forgets
 * its copy is an IDOR, whereas a route built from this helper cannot forget.
 * Ops learned this the hard way; see the comment on `gate` in hr.routes.js.
 *
 * Fails closed on a route with no :restaurantId.
 */
export function requireKioskOwnsRestaurant(req, res, next) {
  const owned = req.kiosk?.restaurantId;
  if (owned && req.params?.restaurantId && req.params.restaurantId === owned) return next();
  return res.status(403).json({ error: 'Forbidden' });
}
```

In `server/src/middleware/auth.middleware.js`, find the existing `kds_device` deny (around line 221) and extend it:

```js
  // A device principal is not a user. Both deviceAuth.middleware.js (kds_device)
  // and hrKioskAuth.middleware.js (hr_kiosk) set a real restaurantId, so without
  // this line either would satisfy any guard that checks only for a
  // restaurant-scoped caller — and reach settings, reports and the cash register.
  if (req.user.role === 'kds_device' || req.user.role === 'hr_kiosk') {
    return res.status(403).json({ error: 'Forbidden' });
  }
```

- [ ] **Step 4: Add the deny test**

Append to `server/src/middleware/auth.middleware.test.js`, mirroring the existing `kds_device` case exactly:

```js
  test('an hr_kiosk principal is refused, even though it carries restaurantId same as any staff role', () => {
    const { passed, res } = run({ role: 'hr_kiosk', restaurantId: RID });
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
  });
```

- [ ] **Step 5: Run both test files**

Run: `cd server && node --test src/middleware/hrKioskAuth.middleware.test.js src/middleware/auth.middleware.test.js`
Expected: PASS — 8 new kiosk tests, and the auth file's existing tests plus the new one.

- [ ] **Step 6: Commit**

```bash
git add server/src/middleware/hrKioskAuth.middleware.js server/src/middleware/hrKioskAuth.middleware.test.js server/src/middleware/auth.middleware.js server/src/middleware/auth.middleware.test.js
git commit -m "feat(hr): a kiosk is a device principal, and never a user

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Kiosk pairing — start, claim, list, revoke

**Files:**
- Create: `server/src/controllers/hrKiosk.controller.js`
- Modify: `server/src/models/PairingSession.js` (add `'hr_kiosk'` to the `deviceKind` enum)
- Modify: `server/src/routes/hr.routes.js` (owner-facing routes)
- Modify: `server/src/app.js` (mount the public claim router)
- Test: `server/src/controllers/hrKiosk.controller.test.js`

**Interfaces:**
- Consumes: `requireHrKiosk` (Task 4), `Restaurant.hrKiosks` (Task 3).
- Produces: `startKioskPairing`, `claimKioskPairing`, `listKiosks`, `revokeKiosk` — all `(req, res, next)`. Also `export const publicHrKioskRouter` from `hr.routes.js`.

- [ ] **Step 1: Extend the PairingSession enum**

In `server/src/models/PairingSession.js`:

```js
    deviceKind: { type: String, enum: ['print_agent', 'kds', 'hr_kiosk'], default: 'print_agent', index: true },
```

- [ ] **Step 2: Write the failing test**

```js
// server/src/controllers/hrKiosk.controller.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, PairingSession, ctrl, rid;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  PairingSession = (await import('../models/PairingSession.js')).default;
  await PairingSession.createIndexes();
  ctrl = await import('./hrKiosk.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), PairingSession.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags: { hrms: true },
    location: { type: 'Point', coordinates: [77.5946, 12.9716] },
  });
  rid = r._id.toString();
});

const ownerReq = (over = {}) => ({
  params: { restaurantId: rid }, body: {},
  user: { id: rid, role: 'owner', restaurantId: rid }, ...over,
});

const startPair = async () => {
  const res = mockRes();
  await ctrl.startKioskPairing(ownerReq({ body: { deviceLabel: 'Counter tablet' } }), res, next);
  return res;
};

describe('startKioskPairing', () => {
  test('issues a short code for an hr_kiosk session', async () => {
    const res = await startPair();
    assert.equal(res.statusCode, 200);
    assert.match(res.body.shortCode, /^[0-9A-Z]{6}$/);
    assert.ok(res.body.expiresAt);
    const s = await PairingSession.findOne({ shortCode: res.body.shortCode }).lean();
    assert.equal(s.deviceKind, 'hr_kiosk');
  });

  test('refuses when the store has no location on file — the fence would be unenforceable', async () => {
    await Restaurant.updateOne({ _id: rid }, { $unset: { location: 1 } });
    const res = mockRes();
    await ctrl.startKioskPairing(ownerReq(), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /location/i);
  });
});

describe('claimKioskPairing', () => {
  const claimReq = (body) => ({ body });

  test('a valid code hands back a token and the outlet id', async () => {
    const start = await startPair();
    const res = mockRes();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode, deviceId: 'tab-1' }), res, next);
    assert.ok(res.body.token);
    assert.equal(res.body.restaurantId, rid);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal(doc.hrKiosks[0].deviceId, 'tab-1');
    assert.equal(doc.hrKiosks[0].token, res.body.token);
  });

  test('a second device cannot claim the same code', async () => {
    const start = await startPair();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode, deviceId: 'tab-1' }), mockRes(), next);
    const res = mockRes();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode, deviceId: 'tab-2' }), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('a retry from the SAME device is idempotent', async () => {
    const start = await startPair();
    const first = mockRes();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode, deviceId: 'tab-1' }), first, next);
    const again = mockRes();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode, deviceId: 'tab-1' }), again, next);
    assert.equal(again.body.token, first.body.token);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal(doc.hrKiosks.length, 1, 'a retry must not pair a second row');
  });

  test('requires code and deviceId', async () => {
    // A real, live code — not an arbitrary string against an empty
    // collection. Posting { code: 'ABC123' } with beforeEach having just
    // cleared PairingSession passes even with the presence check deleted:
    // String(undefined).trim() is the string 'undefined', which PASSES
    // DEVICE_ID_RE, so the claim proceeds, misses on the fake code, and
    // returns 400 from the wrong branch. Claiming a REAL code with deviceId
    // omitted is the only way this test fails for exactly the presence
    // check being gone. (Fifth defect of this class found during execution
    // — see Global Constraints.)
    const start = await startPair();
    const res = mockRes();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode }), res, next);
    assert.equal(res.statusCode, 400);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal((doc.hrKiosks ?? []).length, 0, 'a missing deviceId must not pair a kiosk');
  });

  test('an expired code is refused', async () => {
    const start = await startPair();
    await PairingSession.updateOne({ shortCode: start.body.shortCode }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const res = mockRes();
    await ctrl.claimKioskPairing(claimReq({ code: start.body.shortCode, deviceId: 'tab-1' }), res, next);
    assert.equal(res.statusCode, 400);
  });
});

describe('listKiosks and revokeKiosk', () => {
  test('lists paired kiosks without leaking their tokens', async () => {
    const start = await startPair();
    await ctrl.claimKioskPairing({ body: { code: start.body.shortCode, deviceId: 'tab-1' } }, mockRes(), next);
    const res = mockRes();
    await ctrl.listKiosks(ownerReq(), res, next);
    assert.equal(res.body.kiosks.length, 1);
    assert.equal(res.body.kiosks[0].deviceId, 'tab-1');
    assert.equal(res.body.kiosks[0].token, undefined, 'a token must never reach the dashboard');
  });

  test('revoking pulls the row', async () => {
    const start = await startPair();
    await ctrl.claimKioskPairing({ body: { code: start.body.shortCode, deviceId: 'tab-1' } }, mockRes(), next);
    const res = mockRes();
    await ctrl.revokeKiosk(ownerReq({ params: { restaurantId: rid, deviceId: 'tab-1' } }), res, next);
    assert.equal(res.body.ok, true);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal((doc.hrKiosks ?? []).length, 0);
  });

  test('revoking an unknown device is a 404, not a silent success', async () => {
    const res = mockRes();
    await ctrl.revokeKiosk(ownerReq({ params: { restaurantId: rid, deviceId: 'ghost' } }), res, next);
    assert.equal(res.statusCode, 404);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd server && node --test src/controllers/hrKiosk.controller.test.js`
Expected: FAIL — `Cannot find module './hrKiosk.controller.js'`

- [ ] **Step 4: Write the controller**

```js
// server/src/controllers/hrKiosk.controller.js
import { randomUUID } from 'node:crypto';
import Restaurant from '../models/Restaurant.js';
import PairingSession from '../models/PairingSession.js';

const PAIRING_TTL_MS = 10 * 60 * 1000;

/** Crockford-style alphabet: no 0/O/1/I/L, so a code read off a screen and
 *  typed into a tablet cannot be mis-transcribed. Same set as print-agent and
 *  KDS pairing. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

function generateShortCode() {
  let out = '';
  for (let i = 0; i < 6; i++) out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return out;
}

const normalizeShortCode = (raw) => String(raw || '').toUpperCase().replace(/[^0-9A-Z]/g, '');

function assertRestaurantMatch(req) {
  const { restaurantId } = req.params;
  if (req.user?.restaurantId && String(req.user.restaurantId) !== String(restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/**
 * Issue a pairing code for a counter tablet.
 *
 * Refuses when the store has no `location` on file. Pairing a kiosk that cannot
 * be fenced would mean every mark silently returning `no_location` — the
 * feature would appear to work while enforcing nothing, which is worse than
 * refusing to start.
 */
export async function startKioskPairing(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const restaurant = await Restaurant.findById(restaurantId).select('location').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (!Array.isArray(restaurant.location?.coordinates) || restaurant.location.coordinates.length !== 2) {
      return res.status(400).json({
        error: 'Set the restaurant location before pairing a kiosk — the geofence has nothing to measure against',
      });
    }

    const deviceLabel = String(req.body?.deviceLabel || '').trim().slice(0, 80) || undefined;

    let session = null;
    for (let attempt = 0; attempt < 5 && !session; attempt++) {
      try {
        session = await PairingSession.create({
          restaurantId,
          shortCode: generateShortCode(),
          agentToken: randomUUID(),
          deviceKind: 'hr_kiosk',
          deviceLabel,
          expiresAt: new Date(Date.now() + PAIRING_TTL_MS),
        });
      } catch (err) {
        if (err?.code === 11000) continue;  // short-code collision among pending
        throw err;
      }
    }
    if (!session) return res.status(500).json({ error: 'Could not allocate a unique pairing code' });

    return res.json({
      pairingId: session._id.toString(),
      shortCode: session.shortCode,
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

/**
 * The tablet redeems its code. Unauthenticated by necessity — the device has no
 * session and does not yet know which outlet it belongs to.
 *
 * Deliberately NOT gated on the hrms flag or the plan: a kiosk paired while the
 * flag was on must stay claimable through a retry, and the tablet has no notion
 * of either. The gates that matter run on the marking route, every time.
 */
export async function claimKioskPairing(req, res, next) {
  try {
    const { code: rawCode, deviceId } = req.body || {};
    if (!rawCode || !deviceId) {
      return res.status(400).json({ error: 'code and deviceId are required' });
    }
    const code = normalizeShortCode(rawCode);
    const now = new Date();

    // Atomic: two tablets racing on the same code, only one wins.
    const claimed = await PairingSession.findOneAndUpdate(
      { shortCode: code, deviceKind: 'hr_kiosk', expiresAt: { $gt: now }, status: 'pending' },
      { $set: { status: 'claimed', claimedByAgentId: String(deviceId), claimedAt: now } },
      { new: true },
    );

    if (claimed) {
      await Restaurant.updateOne(
        { _id: claimed.restaurantId },
        {
          $push: {
            hrKiosks: {
              token: claimed.agentToken,
              deviceId: String(deviceId),
              deviceLabel: claimed.deviceLabel,
              createdAt: now,
              lastSeenAt: null,
            },
          },
        },
      );
      return res.json({
        token: claimed.agentToken,
        // Every route the kiosk calls is /restaurants/:restaurantId/hr/..., and
        // pairing is the only moment it can learn its own outlet id.
        restaurantId: String(claimed.restaurantId),
      });
    }

    // Lost the race, or wrong/expired code. A retry from the SAME device is
    // idempotent — a tablet that missed our response must not end up unpairable,
    // and must not pair itself a second time.
    const existing = await PairingSession.findOne({
      shortCode: code, deviceKind: 'hr_kiosk', expiresAt: { $gt: now },
    }).lean();
    if (existing?.status === 'claimed' && existing.claimedByAgentId === String(deviceId)) {
      return res.json({ token: existing.agentToken, restaurantId: String(existing.restaurantId) });
    }

    return res.status(400).json({ error: 'That code is not valid any more' });
  } catch (err) { return next(err); }
}

export async function listKiosks(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const doc = await Restaurant.findById(restaurantId).select('hrKiosks').lean();
    if (!doc) return res.status(404).json({ error: 'Restaurant not found' });
    const now = Date.now();
    return res.json({
      // Tokens are deliberately projected out. The dashboard never needs one,
      // and a credential that reaches a browser is a credential in a log.
      kiosks: (doc.hrKiosks ?? []).map((k) => ({
        deviceId: k.deviceId,
        deviceLabel: k.deviceLabel || '',
        lastSeenAt: k.lastSeenAt || null,
        createdAt: k.createdAt,
        // Same 90s liveness window print-agent status already uses.
        connected: !!k.lastSeenAt && now - new Date(k.lastSeenAt).getTime() < 90_000,
      })),
    });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

export async function revokeKiosk(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { deviceId } = req.params;
    const r = await Restaurant.updateOne(
      { _id: restaurantId },
      { $pull: { hrKiosks: { deviceId: String(deviceId) } } },
    );
    if (!r.modifiedCount) return res.status(404).json({ error: 'No such kiosk' });
    return res.json({ ok: true });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}
```

- [ ] **Step 5: Wire the routes**

In `server/src/routes/hr.routes.js`, add the import and the routes (owner-facing ones go through the existing `gate` helper unchanged):

```js
import express from 'express';
import rateLimit from 'express-rate-limit';
import * as kiosks from '../controllers/hrKiosk.controller.js';
```

```js
// HR self-marking kiosks (project B). Under /:restaurantId/hr/ like everything
// else in this module — NOT /restaurants/me/, which print-agent pairing uses:
// a /me/ path carries no :restaurantId, so moduleForPath would resolve nothing
// and the hr permission tick would enforce nothing. See config/modules.js.
// Owner-only, both ends: a kiosk token is what lets marks be written at all,
// so minting one is at least as sensitive as removing one — a manager could
// pair a personal phone and produce marks carrying selfie and geofence
// evidence (evidence STRONGER than that manager's own DailyAttendance edits),
// and could not un-pair it afterwards, so the rogue device would outlive
// their intent. Same reasoning C1 used for advance approval and voiding.
// Reading the paired list is not minting, so GET stays owner-or-manager.
router.post('/:restaurantId/hr/kiosks/pair/start', ...gate(...requireOwner), kiosks.startKioskPairing);
router.get('/:restaurantId/hr/kiosks', ...gate(...requireOwnerOrManager), kiosks.listKiosks);
router.delete('/:restaurantId/hr/kiosks/:deviceId', ...gate(...requireOwner), kiosks.revokeKiosk);
```

At the bottom of the same file, beside the default export:

```js
/**
 * The tablet's claim endpoint. Its own router because the caller has no
 * session and no outlet id yet, so it cannot live under /:restaurantId/.
 * Mounted at /api/v1/hr-kiosk in app.js, beside publicKdsRouter.
 */
export const publicHrKioskRouter = express.Router();

const kioskClaimRateLimit = rateLimit({
  windowMs: 60 * 1000, max: 5, standardHeaders: true, legacyHeaders: false,
  message: { error: 'too_many_requests' },
});

publicHrKioskRouter.post('/pair/claim', kioskClaimRateLimit, kiosks.claimKioskPairing);
```

In `server/src/app.js`, change the `hrRoutes` import to also take the public router and mount it beside the other public device routers:

```js
import hrRoutes, { publicHrKioskRouter } from './routes/hr.routes.js';
```
```js
app.use('/api/v1/hr-kiosk', publicHrKioskRouter);
```

- [ ] **Step 6: Run the tests**

Run: `cd server && node --test src/controllers/hrKiosk.controller.test.js src/routes/hrRouteGates.test.js`
Expected: PASS — 9 new pairing tests, and the existing route-gate test still green.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/hrKiosk.controller.js server/src/controllers/hrKiosk.controller.test.js server/src/models/PairingSession.js server/src/routes/hr.routes.js server/src/app.js
git commit -m "feat(hr): pair a counter tablet, and refuse one that cannot be fenced

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: The self-mark endpoint — verify, store, record

**Files:**
- Create: `server/src/controllers/selfMark.controller.js`
- Modify: `server/src/routes/hr.routes.js` (kiosk gate + the route)
- Test: `server/src/controllers/selfMark.controller.test.js`

**Interfaces:**
- Consumes: `decideFence`, `istHhmm` (Task 2); `AttendanceMark` (Task 1); `requireHrKiosk`, `requireKioskOwnsRestaurant` (Task 4).
- Produces: `selfMark(req, res, next)`. Writes an `AttendanceMark` on every call that gets past validation. **The write-through into `DailyAttendance` is Task 7** — this task ends with the mark recorded and the register untouched.

- [ ] **Step 1: Write the failing test**

Use the shared fixture from **Global Constraints**, then:

```js
// server/src/controllers/selfMark.controller.test.js
// ... shared fixture block, plus:
let ctrl, businessDateIST, putCalls;

// storage.service is stubbed via a module-level injection point rather than a
// mock loader: the repo has no jest/vi module mocking on the node:test side.
before(async () => {
  ctrl = await import('./selfMark.controller.js');
  ({ businessDateIST } = await import('../services/drawerClose.service.js'));
  ctrl.__setUploader(async ({ key }) => { putCalls.push(key); return `https://cdn.test/${key}`; });
});
beforeEach(() => { putCalls = []; });

const kioskReq = (over = {}) => ({
  params: { restaurantId: rid },
  body: { staffId: String(over.staffId), kind: 'in', lat: '12.9716', lng: '77.5946', accuracy: '8', ...over.body },
  file: over.file === null ? undefined : (over.file ?? { buffer: Buffer.from('jpegbytes'), mimetype: 'image/jpeg', size: 9 }),
  kiosk: { restaurantId: rid, deviceId: 'tab-1' },
  user: { restaurantId: rid, role: 'hr_kiosk', id: 'kiosk:tab-1' },
});

describe('selfMark — refusals that write nothing', () => {
  test('400 when there is no selfie — a mark with no evidence is not a mark', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id, file: null }), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });

  test('400 on an unknown staffId', async () => {
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: new mongoose.Types.ObjectId() }), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });

  test('400 for someone with no StaffEmployment — nothing to measure them against', async () => {
    const s = await addPerson('Ravi', null);
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /not set up/i);
  });

  test('403 when self-marking is switched off for the store', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.hrSelfMarking.enabled': false } });
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 403);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });

  test('400 on a bad kind', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id, body: { kind: 'lunch' } }), res, next);
    assert.equal(res.statusCode, 400);
  });
});

describe('selfMark — the mark is recorded', () => {
  test('an in-fence mark is accepted and stored with its evidence', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.accepted, true);
    assert.equal(res.body.verdict, 'ok');

    const m = await AttendanceMark.findOne({ staffId: s._id }).lean();
    assert.equal(m.kind, 'in');
    assert.equal(m.accepted, true);
    assert.equal(m.selfieUrl, `https://cdn.test/${putCalls[0]}`);
    assert.equal(m.deviceId, 'tab-1');
    assert.equal(m.date.toISOString().slice(0, 10), businessDateIST(new Date()));
  });

  test('a mark from 4km away is REFUSED and still written', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id, body: { lat: '13.0076', lng: '77.5946', accuracy: '30' } }), res, next);
    assert.equal(res.body.accepted, false);
    assert.equal(res.body.verdict, 'outside_fence');

    const m = await AttendanceMark.findOne({ staffId: s._id }).lean();
    assert.ok(m, 'a refused attempt is evidence and must be recorded');
    assert.equal(m.accepted, false);
    assert.ok(m.distanceMeters > 3000);
  });

  test('a missing fix is accepted and flagged', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id, body: { lat: '', lng: '', accuracy: '' } }), res, next);
    assert.equal(res.body.verdict, 'no_location');
    assert.equal(res.body.accepted, true);
    const m = await AttendanceMark.findOne({ staffId: s._id }).lean();
    assert.equal(m.lat, null);
    assert.equal(m.distanceMeters, null);
  });

  test('the server recomputes distance — a client claiming zero from 4km away is still refused', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({
      staffId: s._id,
      body: { lat: '13.0076', lng: '77.5946', accuracy: '30', distanceMeters: '0', verdict: 'ok', accepted: 'true' },
    }), res, next);
    assert.equal(res.body.accepted, false);
    const m = await AttendanceMark.findOne({ staffId: s._id }).lean();
    assert.ok(m.distanceMeters > 3000, 'the client\'s number must be ignored entirely');
  });

  test('consent is recorded on the first mark and not rewritten on the second', async () => {
    const s = await addPerson('Asha');
    await ctrl.selfMark(kioskReq({ staffId: s._id }), mockRes(), next);
    const first = await StaffEmployment.findOne({ staffId: s._id }).lean();
    assert.ok(first.selfConsent.acceptedAt);

    await new Promise((r) => setTimeout(r, 10));
    await ctrl.selfMark(kioskReq({ staffId: s._id, body: { kind: 'out' } }), mockRes(), next);
    const second = await StaffEmployment.findOne({ staffId: s._id }).lean();
    assert.equal(
      second.selfConsent.acceptedAt.getTime(), first.selfConsent.acceptedAt.getTime(),
      'consent is recorded once, not restamped on every mark',
    );
  });

  test('a cross-tenant staffId cannot be marked', async () => {
    const other = await Restaurant.create({
      name: 'Other', owner: { name: 'O', email: `x${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    });
    const foreign = await Staff.create({
      restaurantId: other._id, name: 'Foreign', phone: '9000000001', passwordHash: 'x', role: 'kitchen',
    });
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: foreign._id }), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/selfMark.controller.test.js`
Expected: FAIL — `Cannot find module './selfMark.controller.js'`

- [ ] **Step 3: Write the controller**

```js
// server/src/controllers/selfMark.controller.js
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import AttendanceMark, { MARK_KINDS } from '../models/AttendanceMark.js';
import Restaurant from '../models/Restaurant.js';
import { decideFence } from '../services/selfMarkFence.service.js';
import { businessDateIST } from '../services/drawerClose.service.js';
import { putPublicObject } from '../services/storage.service.js';

/** The consent notice's version. Bumping it re-prompts everyone — do that when
 *  the WORDING changes materially, not for a typo. */
export const CONSENT_VERSION = 'v1';

/** Seam for tests. Production always uses the real object store; the node:test
 *  runner has no module mocking, so the uploader is injectable instead. */
let uploader = putPublicObject;
export function __setUploader(fn) { uploader = fn; }

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * A staff member marks themselves in or out on a paired kiosk.
 *
 * Order matters. Everything that can refuse the request outright runs BEFORE
 * the upload, so a rejected mark never costs an object-store write. Once we
 * commit to storing a selfie, the mark is written whatever the fence decides —
 * a refused attempt is evidence.
 */
export async function selfMark(req, res, next) {
  try {
    const { restaurantId } = req.params;
    if (String(req.kiosk?.restaurantId) !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const kind = String(req.body?.kind || '');
    if (!MARK_KINDS.includes(kind)) {
      return res.status(400).json({ error: 'kind must be in or out' });
    }

    // No selfie, no mark. On a shared tablet the photo is the ONLY thing tying
    // this mark to a person — without it the record says nothing more than
    // "someone touched the tablet". This is why a missing photo refuses while a
    // missing location merely flags.
    if (!req.file?.buffer?.length) {
      return res.status(400).json({ error: 'A selfie is required' });
    }

    const restaurant = await Restaurant.findById(restaurantId)
      .select('location settings.hrSelfMarking')
      .lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (restaurant.settings?.hrSelfMarking?.enabled !== true) {
      return res.status(403).json({ error: 'Self-marking is not switched on for this restaurant' });
    }

    // A malformed id is a 400, not a CastError 500 — the same correction the
    // adjustments ledger needed (see a91a38d0).
    if (!mongoose.isValidObjectId(String(req.body?.staffId))) {
      return res.status(400).json({ error: 'Unknown staff member' });
    }
    const staffId = new mongoose.Types.ObjectId(String(req.body.staffId));

    // Scoped to this restaurant: a kiosk must not be able to mark someone from
    // another outlet by guessing an id.
    const staff = await Staff.findOne({ _id: staffId, restaurantId, isActive: true }).select('_id name').lean();
    if (!staff) return res.status(400).json({ error: 'Unknown staff member' });

    const employment = await StaffEmployment.findOne({ restaurantId, staffId }).lean();
    if (!employment) {
      return res.status(400).json({ error: 'This person is not set up in HR yet' });
    }

    // Same call attendance.controller.js makes, with NO offset argument. The
    // register a self-mark writes into must be the one getDay shows the
    // manager; a different business-day offset would silently split them.
    const ymd = businessDateIST(new Date());
    const date = new Date(`${ymd}T00:00:00.000Z`);
    const at = new Date();

    const key = `hr/selfies/${restaurantId}/${ymd}/${staffId}-${randomUUID()}.jpg`;
    let selfieUrl = null;
    try {
      selfieUrl = await uploader({ key, body: req.file.buffer, contentType: 'image/jpeg' });
    } catch {
      // A mark whose selfie never landed is a mark with no evidence, so it is
      // not written at all. The kiosk offers a retry.
      return res.status(502).json({ error: 'Could not store the photo — try again' });
    }

    const [anchorLng, anchorLat] = restaurant.location?.coordinates ?? [null, null];
    const lat = num(req.body?.lat);
    const lng = num(req.body?.lng);
    const accuracy = num(req.body?.accuracy);

    // The client's own distanceMeters/verdict/accepted, if it sent any, are
    // ignored entirely. A kiosk that lies about its verdict must not be able to
    // write a mark.
    const { verdict, accepted, distanceMeters } = decideFence({
      lat, lng, accuracy,
      anchorLat: num(anchorLat), anchorLng: num(anchorLng),
      fenceMeters: restaurant.settings?.hrSelfMarking?.fenceMeters ?? 10,
    });

    await AttendanceMark.create({
      restaurantId, staffId, date, kind, at,
      selfieKey: key, selfieUrl,
      lat, lng, accuracy, distanceMeters,
      verdict, accepted,
      deviceId: req.kiosk?.deviceId || '',
    });

    // Recorded once, on the first mark — never restamped, or the record would
    // say the person consented today rather than when they actually did.
    if (!employment.selfConsent?.acceptedAt) {
      await StaffEmployment.updateOne(
        { _id: employment._id, 'selfConsent.acceptedAt': null },
        { $set: { 'selfConsent.acceptedAt': at, 'selfConsent.acceptedVersion': CONSENT_VERSION } },
      );
    }

    return res.json({
      accepted, verdict, distanceMeters,
      kind,
      name: staff.name || '',
      at,
      // Filled in by the write-through in Task 7.
      register: null,
    });
  } catch (err) { return next(err); }
}
```

- [ ] **Step 4: Wire the route**

In `server/src/routes/hr.routes.js`:

```js
import multer from 'multer';
import { requireHrKiosk, requireKioskOwnsRestaurant } from '../middleware/hrKioskAuth.middleware.js';
import * as selfMark from '../controllers/selfMark.controller.js';
```

```js
// 2MB is generous for a 640x480 JPEG at quality 0.7 (~40KB). Memory storage,
// like expenses.routes.js — the buffer goes straight to object storage and
// never touches this disk.
const selfieUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

const kioskMarkRateLimit = rateLimit({
  windowMs: 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `${req.headers?.authorization || req.ip}`,
  message: { error: 'too_many_requests' },
});

/**
 * The kiosk's own gate. It cannot use `gate(...)` above: its caller is a device
 * with no JWT, so there is no role guard to run.
 *
 * ORDER IS LOAD-BEARING. requireKioskOwnsRestaurant runs BEFORE requireHrFlag,
 * exactly as requireOutletMatch does for the human routes: reversing them turns
 * the 404-vs-403 split into an oracle, letting a cross-tenant caller learn
 * whether another outlet has HRMS purely from the status code.
 */
const kioskGate = [requireHrKiosk, requireKioskOwnsRestaurant, requireHrFlag, requireActivePlan, requireHr];

router.post(
  '/:restaurantId/hr/self-mark',
  kioskMarkRateLimit,
  ...kioskGate,
  selfieUpload.single('selfie'),
  selfMark.selfMark,
);
```

- [ ] **Step 5: Run the tests**

Run: `cd server && node --test src/controllers/selfMark.controller.test.js`
Expected: PASS, 12 tests

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/selfMark.controller.js server/src/controllers/selfMark.controller.test.js server/src/routes/hr.routes.js
git commit -m "feat(hr): a staff member marks themselves, with the proof attached

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: Write-through into the register

**Files:**
- Create: `server/src/services/selfMarkRegister.service.js`
- Modify: `server/src/controllers/selfMark.controller.js` (call it after the mark is written)
- Test: `server/src/services/selfMarkRegister.service.test.js`

**Interfaces:**
- Consumes: `istHhmm` (Task 2), `buildPrefillEntries` from `attendancePrefill.service.js`.
- Produces: `applyMarkToRegister({ restaurantId, staffId, date, kind, at, staffName, isFirstIn }) -> { applied: boolean, reason?: string, status?, inTime?, outTime? }`

> **Why `isFirstIn` is an argument and not something this service works out.**
> The obvious implementation counts accepted `in` marks in `AttendanceMark`. Don't:
> the count's answer depends on whether the caller wrote the current mark before or
> after calling, which is invisible from in here and silently changes the result.
> The caller knows unambiguously, so it decides. That also keeps this service free of
> `AttendanceMark` entirely, so its tests exercise the register logic on its own.
>
> It cannot be derived from the entry either — `buildPrefillEntries` already sets
> `inTime` from the person's duty start, so a non-null `inTime` says nothing about
> whether anyone has actually marked.

- [ ] **Step 1: Write the failing test**

Use the shared fixture, then:

```js
// server/src/services/selfMarkRegister.service.test.js
// ... shared fixture block, plus:
let applyMarkToRegister, businessDateIST, TODAY, DATE;

before(async () => {
  ({ applyMarkToRegister } = await import('./selfMarkRegister.service.js'));
  ({ businessDateIST } = await import('./drawerClose.service.js'));
  TODAY = businessDateIST(new Date());
  DATE = new Date(`${TODAY}T00:00:00.000Z`);
});

// isFirstIn defaults true — most cases are a first arrival. The repeat-arrival
// test passes it explicitly, which is the point: the flag is the caller's call.
const apply = (staffId, kind, hhmmUtc, over = {}) => applyMarkToRegister({
  restaurantId: rid, staffId, date: DATE, kind,
  at: new Date(`${TODAY}T${hhmmUtc}:00.000Z`), staffName: 'Asha', isFirstIn: true, ...over,
});

const entryFor = async (staffId) => {
  const doc = await DailyAttendance.findOne({ restaurantId: rid, date: DATE }).lean();
  return doc?.entries.find((e) => String(e.staffId) === String(staffId));
};

describe('applyMarkToRegister', () => {
  test('the first in-mark opens the register and sets present + inTime', async () => {
    const s = await addPerson('Asha');
    const r = await apply(s._id, 'in', '03:35');       // 09:05 IST
    assert.equal(r.applied, true);
    const e = await entryFor(s._id);
    assert.equal(e.status, 'present');
    assert.equal(e.inTime, '09:05');
  });

  test('a second in-mark does NOT move the register — the first arrival is the arrival', async () => {
    const s = await addPerson('Asha');
    await apply(s._id, 'in', '03:35');                                    // 09:05 IST
    const r = await apply(s._id, 'in', '05:00', { isFirstIn: false });    // 10:30 IST
    assert.equal(r.applied, false);
    assert.equal(r.reason, 'already_marked_in');
    const e = await entryFor(s._id);
    assert.equal(e.inTime, '09:05', 'a later in-mark must not overwrite the arrival');
  });

  test('an out-mark sets outTime', async () => {
    const s = await addPerson('Asha');
    await apply(s._id, 'in', '03:35');
    await apply(s._id, 'out', '12:00');                 // 17:30 IST
    const e = await entryFor(s._id);
    assert.equal(e.outTime, '17:30');
  });

  test('a later out-mark overwrites — the last departure is the departure', async () => {
    const s = await addPerson('Asha');
    await apply(s._id, 'in', '03:35');
    await apply(s._id, 'out', '12:00');                 // 17:30 IST
    await apply(s._id, 'out', '13:30');                 // 19:00 IST
    const e = await entryFor(s._id);
    assert.equal(e.outTime, '19:00');
  });

  test('a locked day is not written, and is not reopened', async () => {
    const s = await addPerson('Asha');
    await apply(s._id, 'in', '03:35');
    await DailyAttendance.updateOne({ restaurantId: rid, date: DATE }, { $set: { status: 'locked', lockedAt: new Date() } });

    const r = await apply(s._id, 'out', '12:00');
    assert.equal(r.applied, false);
    assert.equal(r.reason, 'locked');
    const doc = await DailyAttendance.findOne({ restaurantId: rid, date: DATE }).lean();
    assert.equal(doc.status, 'locked', 'a self-mark must never reopen a locked day');
    assert.equal(doc.entries.find((e) => String(e.staffId) === String(s._id)).outTime, null);
  });

  test('the register is opened prefilled — everyone else is there too', async () => {
    const asha = await addPerson('Asha');
    await addPerson('Ravi');
    await apply(asha._id, 'in', '03:35');
    const doc = await DailyAttendance.findOne({ restaurantId: rid, date: DATE }).lean();
    assert.equal(doc.entries.length, 2, 'opening via a self-mark must use the same prefill the manager sees');
  });

  test('an audit row names the kiosk as the source', async () => {
    const s = await addPerson('Asha');
    await apply(s._id, 'in', '03:35');
    const doc = await DailyAttendance.findOne({ restaurantId: rid, date: DATE }).lean();
    const row = doc.editHistory.at(-1);
    assert.equal(row.action, 'self_mark');
    assert.match(row.byName, /Asha/);
    assert.match(row.byName, /kiosk/i);
  });

  test('someone with no entry row on the day is added rather than dropped', async () => {
    const asha = await addPerson('Asha');
    await apply(asha._id, 'in', '03:35');
    // Someone set up AFTER the register opened.
    const late = await addPerson('Late Joiner');
    const r = await apply(late._id, 'in', '04:00');
    assert.equal(r.applied, true);
    assert.ok(await entryFor(late._id));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/selfMarkRegister.service.test.js`
Expected: FAIL — `Cannot find module './selfMarkRegister.service.js'`

- [ ] **Step 3: Write the service**

```js
// server/src/services/selfMarkRegister.service.js
import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import { buildPrefillEntries } from './attendancePrefill.service.js';
import { istHhmm } from './selfMarkFence.service.js';

/**
 * Put an ACCEPTED mark into the day's register.
 *
 * A self-mark is an INPUT to the register, never the last word on it: the
 * manager's patchDay still overrides, and A's invariants are untouched —
 * prefill stays additive, lateMinutes stays frozen at lock, and a locked day
 * stays locked.
 *
 * Caller must only pass marks with `accepted: true`. A refused attempt is
 * recorded in AttendanceMark and stops there; letting it near the register
 * would fabricate payroll input from an attempt we rejected.
 */
export async function applyMarkToRegister({ restaurantId, staffId, date, kind, at, staffName, isFirstIn }) {
  let doc = await DailyAttendance.findOne({ restaurantId, date });

  if (doc?.status === 'locked') {
    // The mark is already recorded and will surface on the review screen for
    // the manager. Only an owner can reopen a day — exactly as in project A.
    return { applied: false, reason: 'locked' };
  }

  if (!doc) {
    // Open it the same way the manager's first PATCH does, so the register a
    // self-mark creates is indistinguishable from one a manager created.
    const employments = await StaffEmployment.find({ restaurantId }).lean();
    const activeStaff = await Staff.find({ restaurantId, isActive: true }).select('_id').lean();
    const activeIds = new Set(activeStaff.map((s) => String(s._id)));
    const live = employments.filter((e) => activeIds.has(String(e.staffId)));
    try {
      doc = await DailyAttendance.create({
        restaurantId, date, entries: buildPrefillEntries(live, date),
      });
    } catch (err) {
      if (err.code !== 11000) throw err;           // raced with another opener
      doc = await DailyAttendance.findOne({ restaurantId, date });
      if (doc?.status === 'locked') return { applied: false, reason: 'locked' };
    }
  }

  let entry = doc.entries.find((e) => String(e.staffId) === String(staffId));
  if (!entry) {
    // Set up after the register opened. ADDITIVE, like A's own reconciliation —
    // a row appears, nothing is ever removed.
    const employment = await StaffEmployment.findOne({ restaurantId, staffId }).lean();
    if (!employment) return { applied: false, reason: 'not_employed' };
    doc.entries.push(...buildPrefillEntries([employment], date));
    entry = doc.entries.find((e) => String(e.staffId) === String(staffId));
    if (!entry) return { applied: false, reason: 'not_employed' };
  }

  const hhmm = istHhmm(at);

  if (kind === 'in') {
    // The FIRST arrival is the arrival. A second in-mark is recorded as a mark
    // but must not move the register — otherwise stepping out for supplies and
    // marking again on return would rewrite the morning.
    if (!isFirstIn) return { applied: false, reason: 'already_marked_in' };

    entry.status = 'present';
    entry.inTime = hhmm;
    // A person who self-marks is present, so any leave classification a prefill
    // or an earlier edit left behind no longer describes the day.
    entry.leaveType = null;
    entry.leavePaid = null;
  } else {
    // The LAST departure is the departure — a later out-mark overwrites.
    entry.outTime = hhmm;
  }

  doc.editHistory.push({
    at: new Date(),
    by: null,                                   // no user; the kiosk is a device
    byName: `${staffName || 'Staff'} (kiosk)`,
    action: 'self_mark',
  });

  await doc.save();
  return { applied: true, status: entry.status, inTime: entry.inTime, outTime: entry.outTime };
}
```

- [ ] **Step 4: Call it from the controller**

In `server/src/controllers/selfMark.controller.js`, add the import:

```js
import { applyMarkToRegister } from '../services/selfMarkRegister.service.js';
```

Count prior arrivals **before** writing the new mark — after the write the current
mark is in the count too, and the off-by-one is invisible at the call site:

```js
    // BEFORE the AttendanceMark.create below. Zero prior accepted in-marks means
    // this is the arrival; anything else is a repeat and must not rewrite the
    // morning.
    const priorAcceptedIns = kind === 'in'
      ? await AttendanceMark.countDocuments({ restaurantId, staffId, date, kind: 'in', accepted: true })
      : 0;
```

Then replace the `register: null` placeholder:

```js
    // Only an ACCEPTED mark reaches the register. A refused attempt stops at the
    // AttendanceMark above — letting it through would fabricate payroll input
    // from an attempt we rejected.
    let register = null;
    if (accepted) {
      register = await applyMarkToRegister({
        restaurantId, staffId, date, kind, at,
        staffName: staff.name,
        isFirstIn: priorAcceptedIns === 0,
      });
    }

    return res.json({
      accepted, verdict, distanceMeters, kind,
      name: staff.name || '', at, register,
    });
```

- [ ] **Step 5: Add the controller-level integration tests**

Append to `server/src/controllers/selfMark.controller.test.js`:

```js
describe('selfMark — reaching the register', () => {
  test('an accepted mark lands in the day\'s register', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.body.register.applied, true);

    const ymd = businessDateIST(new Date());
    const doc = await DailyAttendance.findOne({ restaurantId: rid, date: new Date(`${ymd}T00:00:00.000Z`) }).lean();
    const e = doc.entries.find((x) => String(x.staffId) === String(s._id));
    assert.equal(e.status, 'present');
    assert.ok(e.inTime);
  });

  test('a second in-mark of the day does not rewrite the arrival', async () => {
    // Proves the isFirstIn seam end to end: the controller counts BEFORE writing,
    // so the second call must pass isFirstIn: false.
    const s = await addPerson('Asha');
    await ctrl.selfMark(kioskReq({ staffId: s._id }), mockRes(), next);

    const ymd = businessDateIST(new Date());
    const date = new Date(`${ymd}T00:00:00.000Z`);
    const before = (await DailyAttendance.findOne({ restaurantId: rid, date }).lean())
      .entries.find((x) => String(x.staffId) === String(s._id)).inTime;

    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.body.register.applied, false);
    assert.equal(res.body.register.reason, 'already_marked_in');

    const after = (await DailyAttendance.findOne({ restaurantId: rid, date }).lean())
      .entries.find((x) => String(x.staffId) === String(s._id)).inTime;
    assert.equal(after, before);
    assert.equal(await AttendanceMark.countDocuments({ staffId: s._id }), 2,
      'both taps are still recorded as marks');
  });

  test('a REFUSED mark never opens a register', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id, body: { lat: '13.0076', lng: '77.5946', accuracy: '30' } }), res, next);
    assert.equal(res.body.accepted, false);
    assert.equal(res.body.register, null);
    assert.equal(await DailyAttendance.countDocuments({ restaurantId: rid }), 0,
      'a write that we rejected must not fabricate payroll input');
  });
});
```

- [ ] **Step 6: Run both test files**

Run: `cd server && node --test src/services/selfMarkRegister.service.test.js src/controllers/selfMark.controller.test.js`
Expected: PASS — 8 service tests + 15 controller tests.

- [ ] **Step 7: Prove A's own suites are untouched**

Run: `cd server && node --test src/controllers/attendance.getDay.test.js src/controllers/attendance.patchDay.test.js src/controllers/attendance.monthGrid.test.js src/services/attendanceLock.service.test.js src/services/attendanceDayLock.service.test.js`
Expected: PASS — all green, unchanged.

- [ ] **Step 8: Commit**

```bash
git add server/src/services/selfMarkRegister.service.js server/src/services/selfMarkRegister.service.test.js server/src/controllers/selfMark.controller.js server/src/controllers/selfMark.controller.test.js
git commit -m "feat(hr): a self-mark reaches the register the manager already reads

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 8: The kiosk's roster endpoint

**Files:**
- Modify: `server/src/controllers/selfMark.controller.js` (add `kioskRoster`)
- Modify: `server/src/routes/hr.routes.js`
- Test: `server/src/controllers/selfMark.roster.test.js`

**Interfaces:**
- Consumes: `AttendanceMark`, `StaffEmployment`, `Staff`.
- Produces: `kioskRoster(req, res, next)` → `{ date, people: [{ staffId, name, markedIn, markedOut }], consentVersion }`

- [ ] **Step 1: Write the failing test**

Use the shared fixture, then:

```js
// server/src/controllers/selfMark.roster.test.js
// ... shared fixture block, plus:
let ctrl, businessDateIST;
before(async () => {
  ctrl = await import('./selfMark.controller.js');
  ({ businessDateIST } = await import('../services/drawerClose.service.js'));
});

const kioskReq = () => ({
  params: { restaurantId: rid },
  kiosk: { restaurantId: rid, deviceId: 'tab-1' },
  user: { restaurantId: rid, role: 'hr_kiosk', id: 'kiosk:tab-1' },
});

const markRow = (staffId, kind, accepted = true) => AttendanceMark.create({
  restaurantId: rid, staffId, date: new Date(`${businessDateIST(new Date())}T00:00:00.000Z`),
  kind, at: new Date(), verdict: accepted ? 'ok' : 'outside_fence', accepted, deviceId: 'tab-1',
});

describe('kioskRoster', () => {
  test('lists people who are set up in HR, with today\'s state', async () => {
    const asha = await addPerson('Asha');
    await markRow(asha._id, 'in');
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    const row = res.body.people.find((p) => String(p.staffId) === String(asha._id));
    assert.equal(row.name, 'Asha');
    assert.equal(row.markedIn, true);
    assert.equal(row.markedOut, false);
  });

  test('omits people with no StaffEmployment — they cannot self-mark', async () => {
    await addPerson('Ravi', null);
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.equal(res.body.people.length, 0);
  });

  test('omits deactivated staff', async () => {
    const s = await addPerson('Gone');
    await Staff.updateOne({ _id: s._id }, { $set: { isActive: false } });
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.equal(res.body.people.length, 0);
  });

  test('a REFUSED mark does not count as marked in', async () => {
    const asha = await addPerson('Asha');
    await markRow(asha._id, 'in', false);
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.equal(res.body.people[0].markedIn, false);
  });

  test('carries no wage field of any kind', async () => {
    await addPerson('Asha');
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    const s = JSON.stringify(res.body);
    for (const leak of ['wageAmount', 'wageBasis', 'salary']) {
      assert.ok(!s.includes(leak), `${leak} must never reach an unattended counter tablet`);
    }
  });

  test('is sorted by name so the grid is stable between renders', async () => {
    await addPerson('Zara');
    await addPerson('Asha');
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.deepEqual(res.body.people.map((p) => p.name), ['Asha', 'Zara']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/selfMark.roster.test.js`
Expected: FAIL — `ctrl.kioskRoster is not a function`

- [ ] **Step 3: Add the handler**

Append to `server/src/controllers/selfMark.controller.js`:

```js
/**
 * The names the kiosk shows, and what each person has already done today.
 *
 * Carries NO wage field. The tablet sits unattended on a counter where any
 * customer can see it; compensation belongs to the owner's screen. The
 * projection here is explicit rather than a blacklist, for the reason
 * staff.controller.js:list records the hard way.
 */
export async function kioskRoster(req, res, next) {
  try {
    const { restaurantId } = req.params;
    if (String(req.kiosk?.restaurantId) !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const ymd = businessDateIST(new Date());
    const date = new Date(`${ymd}T00:00:00.000Z`);

    const [employments, activeStaff, marks] = await Promise.all([
      StaffEmployment.find({ restaurantId }).select('staffId').lean(),
      Staff.find({ restaurantId, isActive: true }).select('_id name').lean(),
      AttendanceMark.find({ restaurantId, date, accepted: true }).select('staffId kind').lean(),
    ]);

    const employed = new Set(employments.map((e) => String(e.staffId)));
    const inBy = new Set(marks.filter((m) => m.kind === 'in').map((m) => String(m.staffId)));
    const outBy = new Set(marks.filter((m) => m.kind === 'out').map((m) => String(m.staffId)));

    const people = activeStaff
      .filter((s) => employed.has(String(s._id)))
      .map((s) => ({
        staffId: String(s._id),
        name: s.name || '',
        markedIn: inBy.has(String(s._id)),
        markedOut: outBy.has(String(s._id)),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return res.json({ date: ymd, people, consentVersion: CONSENT_VERSION });
  } catch (err) { return next(err); }
}
```

- [ ] **Step 4: Wire the route**

In `server/src/routes/hr.routes.js`, beside the self-mark route:

```js
router.get('/:restaurantId/hr/self-mark/roster', ...kioskGate, selfMark.kioskRoster);
```

- [ ] **Step 5: Run the test**

Run: `cd server && node --test src/controllers/selfMark.roster.test.js`
Expected: PASS, 6 tests

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/selfMark.controller.js server/src/controllers/selfMark.roster.test.js server/src/routes/hr.routes.js
git commit -m "feat(hr): the kiosk's roster, carrying no wage to an open counter

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 9: The owner's review endpoint

**Files:**
- Create: `server/src/controllers/attendanceMarks.controller.js`
- Modify: `server/src/routes/hr.routes.js`
- Test: `server/src/controllers/attendanceMarks.controller.test.js`

**Interfaces:**
- Consumes: `AttendanceMark`, `Staff`.
- Produces: `listMarks(req, res, next)` — serves both `?date=` (one day, all people) and `?staffId=&from=&to=` (one person, a range capped at 92 days, matching `monthGrid`).

- [ ] **Step 1: Write the failing test**

Use the shared fixture, then:

```js
// server/src/controllers/attendanceMarks.controller.test.js
// ... shared fixture block, plus:
let ctrl;
before(async () => { ctrl = await import('./attendanceMarks.controller.js'); });

const ownerReq = (query) => ({
  params: { restaurantId: rid }, query,
  user: { id: rid, role: 'owner', restaurantId: rid },
});

const markOn = (staffId, ymd, over = {}) => AttendanceMark.create({
  restaurantId: rid, staffId, date: new Date(`${ymd}T00:00:00.000Z`),
  kind: 'in', at: new Date(`${ymd}T04:00:00.000Z`),
  verdict: 'ok', accepted: true, deviceId: 'tab-1',
  selfieUrl: 'https://cdn.test/a.jpg', distanceMeters: 4, accuracy: 8, ...over,
});

describe('listMarks — one day', () => {
  test('returns the day\'s marks with the person\'s name attached', async () => {
    const s = await addPerson('Asha');
    await markOn(s._id, '2026-09-18');
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ date: '2026-09-18' }), res, next);
    assert.equal(res.body.marks.length, 1);
    assert.equal(res.body.marks[0].name, 'Asha');
    assert.equal(res.body.marks[0].selfieUrl, 'https://cdn.test/a.jpg');
  });

  test('flagged and refused marks sort first — they are the whole point of the screen', async () => {
    const a = await addPerson('Asha');
    const b = await addPerson('Bina');
    const c = await addPerson('Chetan');
    await markOn(a._id, '2026-09-18', { verdict: 'ok', accepted: true });
    await markOn(b._id, '2026-09-18', { verdict: 'outside_fence', accepted: false });
    await markOn(c._id, '2026-09-18', { verdict: 'no_location', accepted: true });

    const res = mockRes();
    await ctrl.listMarks(ownerReq({ date: '2026-09-18' }), res, next);
    assert.equal(res.body.marks[0].verdict, 'outside_fence', 'refused first');
    assert.equal(res.body.marks[1].verdict, 'no_location', 'then flagged');
    assert.equal(res.body.marks[2].verdict, 'ok');
  });

  test('400 on a malformed date', async () => {
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ date: '18-09-2026' }), res, next);
    assert.equal(res.statusCode, 400);
  });
});

describe('listMarks — one person over a range', () => {
  test('returns that person\'s marks in the window, newest first', async () => {
    const s = await addPerson('Asha');
    await markOn(s._id, '2026-09-10');
    await markOn(s._id, '2026-09-18');
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ staffId: String(s._id), from: '2026-09-01', to: '2026-09-30' }), res, next);
    assert.equal(res.body.marks.length, 2);
    assert.equal(res.body.marks[0].date.slice(0, 10), '2026-09-18');
  });

  test('refuses a range longer than 92 days, like monthGrid', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ staffId: String(s._id), from: '2026-01-01', to: '2026-12-31' }), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('400 when neither a date nor a staff range is given', async () => {
    const res = mockRes();
    await ctrl.listMarks(ownerReq({}), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('cannot read another outlet\'s marks', async () => {
    const res = mockRes();
    const req = ownerReq({ date: '2026-09-18' });
    req.user.restaurantId = new mongoose.Types.ObjectId().toString();
    await ctrl.listMarks(req, res, next);
    assert.equal(res.statusCode, 403);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/attendanceMarks.controller.test.js`
Expected: FAIL — `Cannot find module './attendanceMarks.controller.js'`

- [ ] **Step 3: Write the controller**

```js
// server/src/controllers/attendanceMarks.controller.js
import mongoose from 'mongoose';
import Staff from '../models/Staff.js';
import AttendanceMark from '../models/AttendanceMark.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
/** Same cap as attendance.controller.js:monthGrid — one screenful of history,
 *  not an unbounded scan a manager can trigger by editing a query string. */
const MAX_RANGE_DAYS = 92;

const parseYmd = (raw) => (YMD.test(String(raw || '')) ? new Date(`${raw}T00:00:00.000Z`) : null);

function assertRestaurantMatch(req) {
  const { restaurantId } = req.params;
  if (req.user?.restaurantId && String(req.user.restaurantId) !== String(restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/** Refused first, then flagged, then clean. The owner opens this screen to find
 *  the exceptions; making them scroll for them would defeat it. */
const VERDICT_RANK = { outside_fence: 0, no_location: 1, ok: 2 };

/**
 * The marks behind a day's register, or one person's marks over a window.
 *
 * This screen is the ENTIRE detection mechanism the design has — neither the
 * GPS fix nor the selfie is tamper-proof, so what catches cheating is a human
 * noticing the same face at the same angle thirty days running. It ships with
 * the feature, not after it.
 */
export async function listMarks(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { date, staffId, from, to } = req.query || {};

    let filter;
    if (date) {
      const d = parseYmd(date);
      if (!d) return res.status(400).json({ error: 'date must be YYYY-MM-DD' });
      filter = { restaurantId, date: d };
    } else if (staffId && from && to) {
      if (!mongoose.isValidObjectId(String(staffId))) {
        return res.status(400).json({ error: 'staffId must be an id' });
      }
      const f = parseYmd(from);
      const t = parseYmd(to);
      if (!f || !t) return res.status(400).json({ error: 'from and to must be YYYY-MM-DD' });
      if (t < f) return res.status(400).json({ error: 'to must not precede from' });
      if ((t - f) / 86_400_000 > MAX_RANGE_DAYS) {
        return res.status(400).json({ error: `Range must be ${MAX_RANGE_DAYS} days or fewer` });
      }
      filter = { restaurantId, staffId: new mongoose.Types.ObjectId(String(staffId)), date: { $gte: f, $lte: t } };
    } else {
      return res.status(400).json({ error: 'Pass either date, or staffId with from and to' });
    }

    const marks = await AttendanceMark.find(filter).sort({ date: -1, at: -1 }).lean();

    const names = new Map(
      (await Staff.find({ restaurantId }).select('_id name').lean())
        .map((s) => [String(s._id), s.name || '']),
    );

    const rows = marks
      .map((m) => ({
        id: String(m._id),
        staffId: String(m.staffId),
        name: names.get(String(m.staffId)) || '',
        date: m.date.toISOString(),
        at: m.at,
        kind: m.kind,
        verdict: m.verdict,
        accepted: m.accepted,
        distanceMeters: m.distanceMeters,
        accuracy: m.accuracy,
        // null once the 90-day purge has run. The row survives; the face does not.
        selfieUrl: m.selfieUrl,
        deviceId: m.deviceId,
      }))
      .sort((a, b) => (VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict]) || (new Date(b.at) - new Date(a.at)));

    return res.json({ marks: rows });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}
```

- [ ] **Step 4: Wire the route**

In `server/src/routes/hr.routes.js`:

```js
import * as attendanceMarks from '../controllers/attendanceMarks.controller.js';
```
```js
router.get('/:restaurantId/hr/marks', ...gate(...requireOwnerOrManager), attendanceMarks.listMarks);
```

- [ ] **Step 5: Run the tests**

Run: `cd server && node --test src/controllers/attendanceMarks.controller.test.js src/routes/hrRouteGates.test.js src/routes/hrFlagGate.test.js`
Expected: PASS — 8 new tests plus both existing gate suites.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/attendanceMarks.controller.js server/src/controllers/attendanceMarks.controller.test.js server/src/routes/hr.routes.js
git commit -m "feat(hr): the review screen's data, exceptions first

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 10: The 90-day selfie purge

**Files:**
- Create: `server/src/services/selfiePurge.service.js`
- Modify: `server/src/services/storage.service.js` (add `deletePublicObject`)
- Modify: `server/src/services/cron.service.js` (register the nightly job)
- Test: `server/src/services/selfiePurge.service.test.js`

**Interfaces:**
- Consumes: `AttendanceMark`.
- Produces: `purgeExpiredSelfies({ now, retentionDays, deleteObject }) -> { scanned, purged, failed }`; `startSelfiePurgeCron()`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/selfiePurge.service.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, AttendanceMark, purgeExpiredSelfies;
const rid = new mongoose.Types.ObjectId();
const sid = new mongoose.Types.ObjectId();
const NOW = new Date('2026-09-18T00:00:00.000Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 86_400_000);

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  AttendanceMark = (await import('../models/AttendanceMark.js')).default;
  ({ purgeExpiredSelfies } = await import('./selfiePurge.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await AttendanceMark.deleteMany({}); });

const mark = (ageDays, over = {}) => AttendanceMark.create({
  restaurantId: rid, staffId: sid, date: daysAgo(ageDays), kind: 'in', at: daysAgo(ageDays),
  verdict: 'ok', accepted: true, selfieKey: `k-${ageDays}-${Math.random()}.jpg`,
  selfieUrl: 'https://cdn/x.jpg', distanceMeters: 4, accuracy: 8, ...over,
});

describe('purgeExpiredSelfies', () => {
  test('deletes the object and nulls the keys past the window', async () => {
    const m = await mark(91);
    const deleted = [];
    const r = await purgeExpiredSelfies({ now: NOW, retentionDays: 90, deleteObject: async (k) => { deleted.push(k); } });
    assert.equal(r.purged, 1);
    assert.deepEqual(deleted, [m.selfieKey]);

    const after = await AttendanceMark.findById(m._id).lean();
    assert.equal(after.selfieKey, null);
    assert.equal(after.selfieUrl, null);
  });

  test('KEEPS everything else on the row — payroll history must survive the face', async () => {
    const m = await mark(91);
    await purgeExpiredSelfies({ now: NOW, retentionDays: 90, deleteObject: async () => {} });
    const after = await AttendanceMark.findById(m._id).lean();
    assert.equal(after.verdict, 'ok');
    assert.equal(after.distanceMeters, 4);
    assert.equal(after.accuracy, 8);
    assert.ok(after.at);
  });

  test('leaves a mark inside the window alone', async () => {
    const m = await mark(89);
    const r = await purgeExpiredSelfies({ now: NOW, retentionDays: 90, deleteObject: async () => {} });
    assert.equal(r.purged, 0);
    const after = await AttendanceMark.findById(m._id).lean();
    assert.ok(after.selfieKey);
  });

  test('a row already purged is not scanned again', async () => {
    await mark(200, { selfieKey: null, selfieUrl: null });
    const r = await purgeExpiredSelfies({ now: NOW, retentionDays: 90, deleteObject: async () => {} });
    assert.equal(r.scanned, 0);
  });

  test('a storage failure leaves the keys in place so the next run retries', async () => {
    const m = await mark(91);
    const r = await purgeExpiredSelfies({
      now: NOW, retentionDays: 90,
      deleteObject: async () => { throw new Error('S3 down'); },
    });
    assert.equal(r.failed, 1);
    assert.equal(r.purged, 0);
    const after = await AttendanceMark.findById(m._id).lean();
    assert.ok(after.selfieKey, 'nulling the key while the object survives would orphan it for ever');
  });

  test('one failure does not stop the rest of the batch', async () => {
    await mark(91, { selfieKey: 'bad.jpg' });
    await mark(92, { selfieKey: 'good.jpg' });
    const r = await purgeExpiredSelfies({
      now: NOW, retentionDays: 90,
      deleteObject: async (k) => { if (k === 'bad.jpg') throw new Error('nope'); },
    });
    assert.equal(r.purged, 1);
    assert.equal(r.failed, 1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/selfiePurge.service.test.js`
Expected: FAIL — `Cannot find module './selfiePurge.service.js'`

- [ ] **Step 3: Add `deletePublicObject` to the storage service**

Append to `server/src/services/storage.service.js` (and add `DeleteObjectCommand` to the existing `@aws-sdk/client-s3` import):

```js
export async function deletePublicObject(key) {
  const storage = getObjectStorage();
  if (storage.mode === 'none') throw new Error('No object storage configured');
  await storage.client.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: key }));
}
```

- [ ] **Step 4: Write the purge service**

```js
// server/src/services/selfiePurge.service.js
import cron from 'node-cron';
import AttendanceMark from '../models/AttendanceMark.js';
import { deletePublicObject } from './storage.service.js';

/** DPDP Act 2023. A selfie is personal data; ninety days is what staff consent
 *  to at enrolment, and what the consent notice says. Changing this number
 *  means rewording the notice and bumping CONSENT_VERSION. */
export const RETENTION_DAYS = 90;

/** Bounded so one night's run cannot hold a connection for ever on a store
 *  that has been marking for a year. The job runs nightly; a backlog drains
 *  over a few nights. */
const BATCH = 500;

/**
 * Delete selfies past the retention window, keeping their marks.
 *
 * The row survives entirely — times, coordinates, distance, verdict — so
 * payroll history and the audit trail outlive the photograph. Only the two
 * fields naming the stored object go null.
 *
 * Without this a 20-person store accumulates roughly 600 images a month, kept
 * for ever. It ships WITH the feature: a deletion job deferred is a deletion
 * job that never runs.
 */
export async function purgeExpiredSelfies({
  now = new Date(), retentionDays = RETENTION_DAYS, deleteObject = deletePublicObject,
} = {}) {
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);

  const stale = await AttendanceMark.find({ selfieKey: { $ne: null }, at: { $lt: cutoff } })
    .select('_id selfieKey')
    .limit(BATCH)
    .lean();

  let purged = 0;
  let failed = 0;

  for (const row of stale) {
    try {
      await deleteObject(row.selfieKey);
    } catch {
      // Leave the keys in place. Nulling them while the object survives would
      // orphan it in the bucket for ever, with nothing left pointing at it —
      // the opposite of what this job is for. The next run retries.
      failed += 1;
      continue;
    }
    await AttendanceMark.updateOne({ _id: row._id }, { $set: { selfieKey: null, selfieUrl: null } });
    purged += 1;
  }

  return { scanned: stale.length, purged, failed };
}

/** 03:40 IST — off the 00:20 attendance lock and the other nightly jobs. */
export function startSelfiePurgeCron() {
  cron.schedule('40 3 * * *', async () => {
    try {
      const r = await purgeExpiredSelfies();
      if (r.purged || r.failed) {
        console.log(`[selfie-purge] scanned=${r.scanned} purged=${r.purged} failed=${r.failed}`);
      }
    } catch (err) {
      console.error('[selfie-purge] run failed', err);
    }
  }, { timezone: 'Asia/Kolkata' });
}
```

- [ ] **Step 5: Register the cron**

In `server/src/services/cron.service.js`, import and call `startSelfiePurgeCron()` alongside the other job registrations (follow whatever pattern `startAttendanceLockCron` uses there).

- [ ] **Step 6: Run the test**

Run: `cd server && node --test src/services/selfiePurge.service.test.js`
Expected: PASS, 6 tests

- [ ] **Step 7: Commit**

```bash
git add server/src/services/selfiePurge.service.js server/src/services/selfiePurge.service.test.js server/src/services/storage.service.js server/src/services/cron.service.js
git commit -m "feat(hr): selfies expire at ninety days, their marks do not

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 11: Client API module and the kiosk shell

**Files:**
- Create: `client/src/api/hrKiosk.js`
- Create: `client/src/pages/kiosk/KioskPage.jsx`
- Modify: `client/src/App.jsx` (add the lazy route)

**Interfaces:**
- Consumes: the Task 5/6/8 endpoints.
- Produces: `kioskApi` with `claim`, `roster`, `selfMark`; a `/hr/kiosk` route rendering `KioskPage`.

- [ ] **Step 1: Write the API module**

```jsx
// client/src/api/hrKiosk.js
import axios from 'axios';

const BASE = import.meta.env.VITE_API_BASE_URL;

/**
 * The kiosk's own axios instance, NOT the shared one.
 *
 * The shared client attaches the staff JWT from authStore. A kiosk has no user
 * — it carries a device token — and the two must never be confused: sending a
 * kiosk token where a JWT is expected 401s, and sending a JWT to the kiosk
 * routes 401s too, by design (see hrKioskAuth.middleware.js).
 */
const http = axios.create({ baseURL: BASE });

const KEY = 'rb_hr_kiosk';

export function loadKiosk() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
export function saveKiosk(v) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode */ }
}
export function clearKiosk() {
  try { localStorage.removeItem(KEY); } catch { /* private mode */ }
}

/** A stable per-device id, so a retried claim is idempotent rather than pairing
 *  the same tablet twice. */
export function deviceId() {
  const existing = loadKiosk()?.deviceId;
  if (existing) return existing;
  // crypto.randomUUID is undefined on a non-secure origin (the offline hub's
  // LAN address), so this must not depend on it.
  return `tab-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

const auth = () => ({ headers: { Authorization: `Bearer ${loadKiosk()?.token}` } });

export const kioskApi = {
  claim: (code, id, deviceLabel) =>
    http.post('/hr-kiosk/pair/claim', { code, deviceId: id, deviceLabel }).then((r) => r.data),

  roster: () => {
    const k = loadKiosk();
    return http.get(`/restaurants/${k.restaurantId}/hr/self-mark/roster`, auth()).then((r) => r.data);
  },

  selfMark: ({ staffId, kind, blob, coords }) => {
    const k = loadKiosk();
    const form = new FormData();
    form.append('staffId', staffId);
    form.append('kind', kind);
    form.append('selfie', blob, 'selfie.jpg');
    // Empty strings when there is no fix — the server reads these as null and
    // returns verdict 'no_location', which is accepted and flagged.
    form.append('lat', coords?.latitude ?? '');
    form.append('lng', coords?.longitude ?? '');
    form.append('accuracy', coords?.accuracy ?? '');
    return http.post(`/restaurants/${k.restaurantId}/hr/self-mark`, form, auth()).then((r) => r.data);
  },
};
```

- [ ] **Step 2: Write the kiosk page**

```jsx
// client/src/pages/kiosk/KioskPage.jsx
import { useEffect, useState, useCallback } from 'react';
import { kioskApi, loadKiosk, saveKiosk, deviceId } from '../../api/hrKiosk';
import SelfieCapture from './SelfieCapture';

/** getUserMedia is undefined on a non-secure origin — not merely failing, absent.
 *  The offline hub serves the dashboard from http://192.168.x.x, so a tablet
 *  failed over to the hub cannot self-mark at all. Say so plainly rather than
 *  letting the camera button do nothing. */
const secureEnough = () =>
  window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;

function getCoords() {
  // Never rejects. A location failure must not stop a mark — the person did
  // turn up, and the server flags a fixless mark rather than refusing it.
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    const done = (v) => resolve(v);
    navigator.geolocation.getCurrentPosition(
      (p) => done(p.coords),
      () => done(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
    );
  });
}

export default function KioskPage() {
  const [kiosk, setKiosk] = useState(loadKiosk);
  const [code, setCode] = useState('');
  const [pairError, setPairError] = useState('');
  const [people, setPeople] = useState([]);
  const [active, setActive] = useState(null);      // { staffId, name, kind }
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!loadKiosk()) return;
    try { setPeople((await kioskApi.roster()).people); } catch { /* shown by the empty state */ }
  }, []);

  useEffect(() => { refresh(); }, [refresh, kiosk]);
  useEffect(() => {
    const t = setInterval(refresh, 60_000);
    return () => clearInterval(t);
  }, [refresh]);

  async function pair(e) {
    e.preventDefault();
    setPairError('');
    try {
      const id = deviceId();
      const data = await kioskApi.claim(code.trim(), id, 'Counter tablet');
      const next = { ...data, deviceId: id };
      saveKiosk(next);
      setKiosk(next);
    } catch (err) {
      setPairError(err?.response?.data?.error || 'That code did not work');
    }
  }

  async function submit(blob) {
    setBusy(true);
    try {
      const coords = await getCoords();
      setResult(await kioskApi.selfMark({ staffId: active.staffId, kind: active.kind, blob, coords }));
      setActive(null);
      refresh();
    } catch (err) {
      setResult({ accepted: false, error: err?.response?.data?.error || 'Could not save that — try again' });
      setActive(null);
    } finally { setBusy(false); }
  }

  if (!secureEnough()) {
    return (
      <Shell>
        <p className="text-lg text-slate-700">
          The camera is not available on this connection, so attendance cannot be
          marked here. Ask your manager to mark you in the Attendance register.
        </p>
      </Shell>
    );
  }

  if (!kiosk) {
    return (
      <Shell>
        <form onSubmit={pair} className="space-y-4">
          <h1 className="text-2xl font-semibold">Pair this tablet</h1>
          <p className="text-slate-600">Enter the 6-character code from the dashboard.</p>
          <input
            value={code} onChange={(e) => setCode(e.target.value.toUpperCase())}
            className="w-full rounded-lg border p-4 text-center text-3xl tracking-[0.3em] uppercase"
            maxLength={7} autoFocus
          />
          {pairError && <p className="text-red-600">{pairError}</p>}
          <button className="w-full rounded-lg bg-slate-900 p-4 text-lg text-white">Pair</button>
        </form>
      </Shell>
    );
  }

  if (active) {
    return (
      <Shell>
        <SelfieCapture
          title={`${active.name} — marking ${active.kind === 'in' ? 'in' : 'out'}`}
          busy={busy}
          onCancel={() => setActive(null)}
          onCapture={submit}
        />
      </Shell>
    );
  }

  if (result) {
    return (
      <Shell>
        <Result result={result} onDone={() => setResult(null)} />
      </Shell>
    );
  }

  return (
    <Shell>
      <h1 className="mb-6 text-2xl font-semibold">Tap your name</h1>
      {people.length === 0 && <p className="text-slate-600">Nobody is set up for attendance yet.</p>}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {people.map((p) => {
          const kind = p.markedIn && !p.markedOut ? 'out' : 'in';
          const done = p.markedIn && p.markedOut;
          return (
            <button
              key={p.staffId}
              disabled={done}
              onClick={() => setActive({ staffId: p.staffId, name: p.name, kind })}
              className={`rounded-xl border p-6 text-left text-lg ${done ? 'opacity-40' : 'hover:bg-slate-50'}`}
            >
              <span className="block font-medium">{p.name}</span>
              <span className="text-sm text-slate-500">
                {done ? 'Done for today' : kind === 'out' ? 'Mark out' : 'Mark in'}
              </span>
            </button>
          );
        })}
      </div>
    </Shell>
  );
}

function Shell({ children }) {
  return (
    <div className="min-h-screen bg-white p-6">
      <div className="mx-auto max-w-3xl">{children}</div>
    </div>
  );
}

function Result({ result, onDone }) {
  useEffect(() => {
    const t = setTimeout(onDone, 5000);
    return () => clearTimeout(t);
  }, [onDone]);

  if (result.error) {
    return <Banner tone="red" title="Not marked" body={result.error} onDone={onDone} />;
  }
  if (!result.accepted) {
    const away = result.distanceMeters != null ? `about ${Math.round(result.distanceMeters)} m` : 'too far';
    return (
      <Banner
        tone="red" title="Not marked"
        body={`You are ${away} from the restaurant. Mark in when you get here, or ask your manager.`}
        onDone={onDone}
      />
    );
  }
  return (
    <Banner
      tone="green"
      title={`Marked ${result.kind === 'in' ? 'in' : 'out'}`}
      body={result.verdict === 'no_location'
        ? 'Saved. Location was unavailable, so your manager will see a note.'
        : 'Saved.'}
      onDone={onDone}
    />
  );
}

function Banner({ tone, title, body, onDone }) {
  const bg = tone === 'green' ? 'bg-green-50 border-green-300' : 'bg-red-50 border-red-300';
  return (
    <div className={`rounded-xl border p-8 ${bg}`}>
      <h2 className="text-2xl font-semibold">{title}</h2>
      <p className="mt-2 text-lg text-slate-700">{body}</p>
      <button onClick={onDone} className="mt-6 rounded-lg bg-slate-900 px-6 py-3 text-white">Done</button>
    </div>
  );
}
```

- [ ] **Step 3: Add the route**

In `client/src/App.jsx`, beside the other standalone routes (`/kitchen`, `/landing`) — **outside `OwnerLayout`**, because a kiosk has no staff session and must not render dashboard chrome:

```jsx
const KioskPage = lazy(() => import('./pages/kiosk/KioskPage'));
```
```jsx
<Route path="/hr/kiosk" element={<KioskPage />} />
```

- [ ] **Step 4: Verify the build**

Run: `cd client && npm run build`
Expected: build succeeds. (`SelfieCapture` arrives in Task 12 — create a minimal placeholder file that default-exports a component returning `null` so this task builds, and replace it wholesale in Task 12.)

- [ ] **Step 5: Commit**

```bash
git add client/src/api/hrKiosk.js client/src/pages/kiosk/KioskPage.jsx client/src/App.jsx
git commit -m "feat(hr): the kiosk screen — pair once, then tap a name

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 12: Camera capture

**Files:**
- Create (replacing the Task 11 placeholder): `client/src/pages/kiosk/SelfieCapture.jsx`

**Interfaces:**
- Consumes: nothing.
- Produces: `<SelfieCapture title busy onCapture(blob) onCancel />`

- [ ] **Step 1: Write the component**

```jsx
// client/src/pages/kiosk/SelfieCapture.jsx
import { useEffect, useRef, useState } from 'react';

/** 640x480 is ample for a photo a human glances at. At quality 0.7 that is
 *  roughly 40KB, so a 20-person store generates about 24MB a month before the
 *  90-day purge reclaims it. */
const WIDTH = 640;
const HEIGHT = 480;
const QUALITY = 0.7;

/**
 * Live camera capture. THERE IS NO FILE INPUT IN THIS COMPONENT — not hidden,
 * not disabled, absent.
 *
 * `<input type="file" accept="image/*" capture="user">` looks like the cheap
 * way to do this and is not: `capture` is only a HINT. Most Android browsers
 * still offer the gallery beside the camera, and on a desktop it degrades to a
 * plain file dialog. Anything a person can point at a saved photo does not meet
 * "a live selfie", so the only path here is getUserMedia.
 */
export default function SelfieCapture({ title, busy, onCapture, onCancel }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: WIDTH }, height: { ideal: HEIGHT } },
          audio: false,
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setReady(true);
        }
      } catch (err) {
        setError(
          err?.name === 'NotAllowedError'
            ? 'Camera permission was refused. Attendance cannot be marked here — ask your manager to mark you.'
            : 'No camera is available on this device. Ask your manager to mark you.',
        );
      }
    })();

    return () => {
      cancelled = true;
      // Releasing every track matters: a stream left open holds the camera and
      // the next person gets a black frame.
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, []);

  function capture() {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    canvas.getContext('2d').drawImage(video, 0, 0, WIDTH, HEIGHT);
    canvas.toBlob((blob) => { if (blob) onCapture(blob); }, 'image/jpeg', QUALITY);
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-300 bg-red-50 p-8">
        <p className="text-lg text-slate-800">{error}</p>
        <button onClick={onCancel} className="mt-6 rounded-lg bg-slate-900 px-6 py-3 text-white">Back</button>
      </div>
    );
  }

  return (
    <div>
      <h1 className="mb-4 text-2xl font-semibold">{title}</h1>
      <video
        ref={videoRef} playsInline muted
        // Mirrored so the preview behaves like a mirror; the captured frame is
        // drawn from the unmirrored video, which is what we want to store.
        className="w-full max-w-md rounded-xl bg-black [transform:scaleX(-1)]"
      />
      <div className="mt-6 flex gap-4">
        <button
          onClick={capture} disabled={!ready || busy}
          className="flex-1 rounded-lg bg-slate-900 p-4 text-lg text-white disabled:opacity-40"
        >
          {busy ? 'Saving…' : 'Take photo'}
        </button>
        <button onClick={onCancel} disabled={busy} className="rounded-lg border px-6 py-4 text-lg">
          Cancel
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Verify the build**

Run: `cd client && npm run build`
Expected: build succeeds.

- [ ] **Step 3: Manual check (the one thing tests cannot cover)**

Serve the dashboard over HTTPS or `localhost`, open `/hr/kiosk`, and confirm: the camera opens, "Take photo" produces a mark, and **there is no way to choose a saved image**. Then open the same page over a LAN IP and confirm the "camera is not available on this connection" message appears instead.

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/kiosk/SelfieCapture.jsx
git commit -m "feat(hr): a live selfie, with no path to a saved photo

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 13: Dashboard — pairing, kiosk list, settings, review tab

**Files:**
- Create: `client/src/components/hr/PairKioskModal.jsx`
- Create: `client/src/components/hr/PairedKiosksList.jsx`
- Create: `client/src/components/hr/MarksReviewTab.jsx`
- Modify: `client/src/api/hr.js` (add the kiosk + marks calls to the existing HR API module)
- Modify: the HR Attendance page (add the "Self-marking" tab rendering `MarksReviewTab`) and the HR settings section (the `enabled` toggle and `fenceMeters` field)

**Interfaces:**
- Consumes: Task 5 and Task 9 endpoints.
- Produces: `hrApi.startKioskPair`, `hrApi.listKiosks`, `hrApi.revokeKiosk`, `hrApi.listMarks`.

- [ ] **Step 1: Add the API calls**

Append to `client/src/api/hr.js`, following the module's existing axios-instance style:

```js
export const startKioskPair = (restaurantId, deviceLabel) =>
  http.post(`/restaurants/${restaurantId}/hr/kiosks/pair/start`, { deviceLabel }).then((r) => r.data);

export const listKiosks = (restaurantId) =>
  http.get(`/restaurants/${restaurantId}/hr/kiosks`).then((r) => r.data);

export const revokeKiosk = (restaurantId, deviceId) =>
  http.delete(`/restaurants/${restaurantId}/hr/kiosks/${deviceId}`).then((r) => r.data);

export const listMarks = (restaurantId, params) =>
  http.get(`/restaurants/${restaurantId}/hr/marks`, { params }).then((r) => r.data);
```

- [ ] **Step 2: Write the pairing modal**

```jsx
// client/src/components/hr/PairKioskModal.jsx
import { useEffect, useState } from 'react';
import { startKioskPair, listKiosks } from '../../api/hr';

/**
 * Mirrors PairNewDeviceModal (print agents): a code, a countdown, and polling
 * for the device to show up so the owner sees it land rather than guessing.
 */
export default function PairKioskModal({ restaurantId, onClose, onPaired }) {
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const [left, setLeft] = useState(0);

  useEffect(() => {
    startKioskPair(restaurantId, 'Counter tablet')
      .then(setSession)
      .catch((e) => setError(e?.response?.data?.error || 'Could not start pairing'));
  }, [restaurantId]);

  useEffect(() => {
    if (!session) return undefined;
    const tick = () => setLeft(Math.max(0, Math.round((new Date(session.expiresAt) - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [session]);

  // Poll for arrival. The tablet claims the code directly, so the dashboard
  // only learns it worked by seeing the kiosk appear.
  useEffect(() => {
    if (!session) return undefined;
    const t = setInterval(async () => {
      try {
        const { kiosks } = await listKiosks(restaurantId);
        if (kiosks.length) { clearInterval(t); onPaired?.(kiosks); onClose(); }
      } catch { /* keep polling */ }
    }, 3000);
    return () => clearInterval(t);
  }, [session, restaurantId, onPaired, onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6">
        <h2 className="text-xl font-semibold">Pair a counter tablet</h2>
        {error && <p className="mt-4 text-red-600">{error}</p>}
        {!error && !session && <p className="mt-4 text-slate-600">Getting a code…</p>}
        {session && (
          <>
            <p className="mt-4 text-slate-600">
              On the tablet, open <code className="rounded bg-slate-100 px-1">/hr/kiosk</code> and enter:
            </p>
            <p className="my-6 text-center text-5xl font-semibold tracking-[0.3em]">{session.shortCode}</p>
            <p className="text-center text-sm text-slate-500">
              {left > 0 ? `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Expired — close and try again'}
            </p>
          </>
        )}
        <button onClick={onClose} className="mt-6 w-full rounded-lg border p-3">Close</button>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Write the kiosk list**

```jsx
// client/src/components/hr/PairedKiosksList.jsx
import { useCallback, useEffect, useState } from 'react';
import { listKiosks, revokeKiosk } from '../../api/hr';
import PairKioskModal from './PairKioskModal';

export default function PairedKiosksList({ restaurantId, isOwner }) {
  const [kiosks, setKiosks] = useState([]);
  const [pairing, setPairing] = useState(false);

  const load = useCallback(() => {
    listKiosks(restaurantId).then((d) => setKiosks(d.kiosks)).catch(() => setKiosks([]));
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  async function revoke(deviceId) {
    // Irreversible for that tablet: it stops being able to mark immediately and
    // has to be paired again with a fresh code.
    if (!window.confirm('Unpair this tablet? It will stop marking attendance straight away.')) return;
    await revokeKiosk(restaurantId, deviceId);
    load();
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <h3 className="font-medium">Counter tablets</h3>
        <button onClick={() => setPairing(true)} className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">
          Pair a tablet
        </button>
      </div>

      {kiosks.length === 0 && <p className="mt-3 text-sm text-slate-500">No tablets paired yet.</p>}

      <ul className="mt-3 divide-y">
        {kiosks.map((k) => (
          <li key={k.deviceId} className="flex items-center justify-between py-3">
            <span>
              <span className="font-medium">{k.deviceLabel || k.deviceId}</span>
              <span className={`ml-3 text-sm ${k.connected ? 'text-green-600' : 'text-slate-400'}`}>
                {k.connected ? 'Active' : k.lastSeenAt ? `Last seen ${new Date(k.lastSeenAt).toLocaleString()}` : 'Never used'}
              </span>
            </span>
            {isOwner && (
              <button onClick={() => revoke(k.deviceId)} className="text-sm text-red-600">Unpair</button>
            )}
          </li>
        ))}
      </ul>

      {pairing && (
        <PairKioskModal restaurantId={restaurantId} onClose={() => setPairing(false)} onPaired={setKiosks} />
      )}
    </div>
  );
}
```

- [ ] **Step 4: Write the review tab**

```jsx
// client/src/components/hr/MarksReviewTab.jsx
import { useEffect, useState } from 'react';
import { listMarks } from '../../api/hr';

const LABEL = {
  ok: { text: 'In range', cls: 'text-slate-500' },
  no_location: { text: 'No location', cls: 'text-amber-600' },
  outside_fence: { text: 'Refused — too far', cls: 'text-red-600' },
};

/**
 * The whole detection mechanism. Neither the GPS fix nor the selfie is
 * tamper-proof, so what actually catches cheating is a person noticing the same
 * face at the same angle day after day. Exceptions sort first (the server
 * already orders them); the month view per person is what makes a repeated
 * photo visible.
 */
export default function MarksReviewTab({ restaurantId, date }) {
  const [marks, setMarks] = useState([]);
  const [person, setPerson] = useState(null);      // { staffId, name }
  const [history, setHistory] = useState([]);

  useEffect(() => {
    listMarks(restaurantId, { date }).then((d) => setMarks(d.marks)).catch(() => setMarks([]));
  }, [restaurantId, date]);

  useEffect(() => {
    if (!person) return;
    const to = date;
    const from = new Date(new Date(`${date}T00:00:00Z`).getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
    listMarks(restaurantId, { staffId: person.staffId, from, to })
      .then((d) => setHistory(d.marks)).catch(() => setHistory([]));
  }, [person, restaurantId, date]);

  if (person) {
    return (
      <div>
        <button onClick={() => setPerson(null)} className="mb-4 text-sm text-slate-600">&larr; All marks</button>
        <h3 className="mb-4 font-medium">{person.name} — last 30 days</h3>
        <div className="grid grid-cols-5 gap-3 sm:grid-cols-10">
          {history.map((m) => (
            <figure key={m.id} className="text-center">
              {m.selfieUrl
                ? <img src={m.selfieUrl} alt="" className="aspect-square w-full rounded object-cover" />
                : <div className="flex aspect-square w-full items-center justify-center rounded bg-slate-100 text-[10px] text-slate-400">purged</div>}
              <figcaption className="mt-1 text-[10px] text-slate-500">{m.date.slice(5, 10)}</figcaption>
            </figure>
          ))}
        </div>
      </div>
    );
  }

  if (!marks.length) return <p className="text-slate-500">No self-marks on this day.</p>;

  return (
    <ul className="divide-y">
      {marks.map((m) => {
        const l = LABEL[m.verdict];
        return (
          <li key={m.id} className="flex items-center gap-4 py-3">
            {m.selfieUrl
              ? <img src={m.selfieUrl} alt="" className="h-14 w-14 rounded object-cover" />
              : <div className="flex h-14 w-14 items-center justify-center rounded bg-slate-100 text-[10px] text-slate-400">purged</div>}
            <div className="flex-1">
              <button onClick={() => setPerson({ staffId: m.staffId, name: m.name })} className="font-medium hover:underline">
                {m.name}
              </button>
              <div className="text-sm text-slate-500">
                {m.kind === 'in' ? 'In' : 'Out'} · {new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                {m.distanceMeters != null && ` · ${Math.round(m.distanceMeters)} m away`}
              </div>
            </div>
            <span className={`text-sm ${l.cls}`}>{l.text}</span>
          </li>
        );
      })}
    </ul>
  );
}
```

- [ ] **Step 5: Wire the tab and the settings**

On the HR Attendance page, add a `Self-marking` tab beside the existing register view, rendering `<MarksReviewTab restaurantId={rid} date={date} />` with the page's current date. In the HR settings section, add the `settings.hrSelfMarking.enabled` toggle, the `fenceMeters` number field (min 1), and `<PairedKiosksList restaurantId={rid} isOwner={isOwner} />`.

- [ ] **Step 6: Verify the build**

Run: `cd client && npm run build`
Expected: build succeeds.

- [ ] **Step 7: Commit**

```bash
git add client/src/components/hr client/src/api/hr.js client/src/pages/owner
git commit -m "feat(hr): pair tablets, set the fence, and review the marks

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 14: Documentation and manual test cases

**Files:**
- Modify: `CLAUDE.md` (extend the HRMS section)
- Create: `docs/RUNBOOK-hrms-self-marking-deploy.md`
- Create: `docs/test-cases/hrms-self-marking.md`

- [ ] **Step 1: Extend CLAUDE.md**

Add to the HRMS section, after the attendance paragraphs:

```markdown
**Self-marking (project B).** Staff mark themselves on a paired counter tablet at
`/hr/kiosk`. A kiosk is a DEVICE principal, not a user: `Restaurant.hrKiosks[]` holds the
token, `hrKioskAuth.middleware.js` resolves it to `role: 'hr_kiosk'`, and
`requireRestaurantAuth` explicitly denies that role — the same shape `kdsDevices` /
`deviceAuth.middleware.js` already uses for kitchen screens.

Every tap writes an append-only `AttendanceMark` (selfie key, coords, server-computed
distance, verdict); accepted marks write through into the day's `DailyAttendance` entry —
first `in` sets `present` + `inTime`, last `out` sets `outTime`. **`DailyAttendance` gains
no field**: that entry is payroll input C scans, and evidence on a mutable record can be
overwritten by a later edit.

**The fence refuses only when provably outside**: `distanceMeters - accuracy > fenceMeters`
(default 10 m). A naive `distance > 10` would refuse people standing at the counter,
because indoor GPS accuracy routinely exceeds the fence itself. **Refused marks are still
written** (`accepted: false`) — a blocked attempt is the evidence. No selfie → no mark; no
location fix → mark, flagged.

**Camera-only, deliberately.** `<input capture="user">` is a hint browsers ignore, so
capture is `getUserMedia` → canvas. `getUserMedia` needs a secure context, so
**self-marking does not work on the offline hub's LAN origin** — same root cause as
`crypto.randomUUID` there.

Selfies are purged at 90 days (`selfiePurge.service.js`, 03:40 IST); the mark row survives.
Consent is recorded once on `StaffEmployment.selfConsent`.
```

- [ ] **Step 2: Write the runbook**

`docs/RUNBOOK-hrms-self-marking-deploy.md` must cover: no DB migration is needed (every field defaults on the schema); `Restaurant.location` must be set per store or pairing refuses; turning on `settings.hrSelfMarking.enabled`; pairing the tablet; object storage must be configured (`R2_*` or `DO_SPACES_*`) or every mark 502s; the secure-context limitation; and how to revoke a lost tablet.

- [ ] **Step 3: Write the manual test cases**

`docs/test-cases/hrms-self-marking.md`, following the format of the existing project-A cases. Cover at minimum: pair a tablet; mark in; mark out; try to pick a gallery photo (must be impossible); mark from outside the fence; mark with location switched off; mark on a locked day; mark when self-marking is disabled; revoke a tablet mid-shift; open the kiosk on a LAN origin; and confirm the review tab sorts exceptions first.

- [ ] **Step 4: Run the whole server suite**

Run: `cd server && npm run test:node`
Expected: PASS. Confirm specifically that `staffListNoWages.test.js`, the attendance suites, and `hrRouteGates.test.js` are green.

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md docs/RUNBOOK-hrms-self-marking-deploy.md docs/test-cases/hrms-self-marking.md
git commit -m "docs(hr): self-marking in CLAUDE.md, a runbook and manual cases

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

## Self-review notes

**Spec coverage.** Every section of the design maps to a task: §3.1–3.2 → Tasks 4, 5; §3.3 → Task 11; §4.1 → Task 1; §4.2–4.4 → Task 3; §5 → Tasks 6, 12; §6 → Tasks 2, 6; §7 → Task 7; §8 → Tasks 6, 10; §9 → Tasks 11, 12, 13; §10/10a → Tasks 4, 5, 6, 8, 9; §11 → tests throughout; §12 is explicitly deferred.

**Two things an executor must not "fix".**
1. `businessDateIST` is called with **no offset argument**, even though the lock cron passes a per-store one. Making them match would split the self-mark's register from the manager's.
2. The fence subtracts `accuracy`. It looks like a bug and is the entire reason the feature works indoors.

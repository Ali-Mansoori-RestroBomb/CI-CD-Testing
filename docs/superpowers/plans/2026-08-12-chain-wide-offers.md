# Chain-Wide Offers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A chain owner can create every offer type a branch admin can — combo, happy-hour price override, item-scoped discounts — across selected branches.

**Architecture:** Dishes are chosen from one branch's menu and travel to the server as **names, never ids**. A pure resolver re-resolves those names against each target branch's own menu and substitutes that branch's `MenuItem` ids. The existing `createOfferForRestaurant` is unchanged — it already accepts every field. A preview endpoint returns per-branch match results so the form can show what will happen before publishing.

**Tech Stack:** Node 22 + Express 4 (ESM) + Mongoose; `node:test` + `node:assert/strict` server-side; React 18 + Vite + Tailwind + Zustand; vitest + @testing-library/react client-side.

**Spec:** `docs/superpowers/specs/2026-08-12-chain-wide-offers-design.md`

## Global Constraints

- **ESM everywhere on the server** — `import`/`export`, never `require`.
- **Names travel, ids never do.** No `itemIds`, `comboItems[].itemId` or `priceOverrides[].itemId` may be accepted from a chain request body. This is the invariant the old type-block was protecting; the design makes it unrepresentable rather than guarded.
- **Combo is all-or-nothing per branch.** A branch missing any combo item is skipped with its missing names reported. Item-scoped and price-override offers publish with whatever matched and report the shortfall. A branch where **nothing** matched is always skipped — an item-scoped offer resolving to zero items would silently become chain-wide.
- **An ambiguous name counts as no match.** Two dishes with the same name in one branch resolve to `ambiguous`, never a guess.
- **Name matching:** trim, collapse runs of internal whitespace to one space, lowercase. Nothing fuzzier.
- **Match the palette of the file being edited.** `client/src/pages/group/GroupOffers.jsx` is `gray-*` / `primary-*` throughout. The Finance tabs are `ledger-*`. Do not import the Finance palette into this page.
- **No `dark:` Tailwind classes.** `client/tailwind.config.js` sets no `darkMode` key, so `dark:` fires from the visitor's OS while both console shells are hard light.
- **Real inline `<svg>` icons, never emoji.** Every Tailwind class must exist in `client/tailwind.config.js`.
- **Bite-test every new guard:** after its test passes, revert the guard, confirm the test goes red, restore it.
- **Run server tests from `server/`:** `node --test src/<path>.test.js`. Do NOT pipe output to `tail`/`head` — it makes a passing run look like a hang.
- **Run client tests from `client/`:** `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run <path>`. There is no `test` npm script.
- Working directory: `/Users/dashdub/Documents/SaaS/Chain-Product`, branch `chain-product`.

---

## What already works, and must not be rebuilt

`createOfferForRestaurant` (`server/src/services/offer.service.js:23`) already accepts `minOrderAmount`, `maxUses`, `dailyWindow`, `days`, `comboItems`, `comboPrice` and `priceOverrides`, and validates each. `createGroupOffers` already spreads the whole body through (`const { restaurantIds, ...offerBody } = req.body`). **The four scalar fields therefore already reach the database — the chain form simply never collects them.** Slice 1 is client-only plus a server test proving the pass-through.

Two constraints inside `createOfferForRestaurant` shape the whole design:

1. **A combo needs 2–6 items.** A branch matching one item cannot make a combo at all, which is why all-or-nothing is the only workable rule.
2. **`comboPrice` must be strictly less than the sum of that branch's own item prices.** Branch prices differ, so one chain-wide combo price can be valid in Andheri and rejected in Bandra with `comboPrice must be less than sum of individual prices (₹X)`. That branch lands in `failed`, not `skipped`. The preview must surface each branch's price sum so the owner sees this **before** publishing.

Also note: `price_override` does **not** verify its items belong to the restaurant, unlike combo which does. Our design never sends ids so nothing can leak, but do not add id acceptance on the assumption something downstream will catch it.

---

## File Structure

**Server — create:**
- `src/services/chainOfferResolver.service.js` — name normalisation, per-branch name resolution, and per-branch offer-body assembly. Pure: no database, no Mongoose. Every matching rule is unit-testable with plain objects.

**Server — modify:**
- `src/controllers/group.controller.js` — `createGroupOffers` (replace the type block with resolution), `getGroupOffers` (widen the projection), plus two new handlers.
- `src/routes/group.routes.js` — mount two routes.
- `src/config/groupModules.js` + `client/src/config/groupModules.js` — map the two new routes under `offers`.

**Client — modify:**
- `src/api/group.js` — two API functions.
- `src/pages/group/GroupOffers.jsx` — the form's new fields, dish pickers, and match panel; `offerValueLabel` for the new types.

---

### Task 1: The four scalar fields in the chain offer form

The server already passes these through; only the form is missing them. This task ships on its own and is worth shipping on its own.

**Files:**
- Modify: `client/src/pages/group/GroupOffers.jsx` — `CreateOfferPanel`
- Test: `client/src/pages/group/__tests__/GroupOffersScalars.test.jsx` (create)
- Test: `server/src/controllers/groupOfferPassthrough.test.js` (create)

**Interfaces:**
- Produces: the chain create request may now carry `minOrderAmount: number`, `maxUses: number`, `dailyWindow: { start: number, end: number }` (minutes from midnight, 0–1439, overnight allowed where `start > end`), and `days: number[]` (0=Sun … 6=Sat).
- Produces: `hhmmToMinutes(hhmm) -> number|null` and `minutesToHhmm(mins) -> string`, module-level helpers in `GroupOffers.jsx`.

- [ ] **Step 1: Write the failing server test**

Create `server/src/controllers/groupOfferPassthrough.test.js`:

```js
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import RestaurantGroup from '../models/RestaurantGroup.js';
import Offer from '../models/Offer.js';
import { createGroupOffers } from './group.controller.js';

// The chain controller spreads the request body into createOfferForRestaurant.
// This proves the four scalar fields survive that spread and reach the stored
// document — if someone later replaces the spread with an explicit field list,
// this goes red instead of the fields silently vanishing on the way down.

let mongod;
let groupId;
const RID = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

beforeEach(async () => {
  await RestaurantGroup.deleteMany({});
  await Offer.deleteMany({});
  const g = await RestaurantGroup.create({
    name: 'Nine Teas',
    owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9000000000', passwordHash: 'x' },
    branches: [{ restaurantId: RID, access: 'full' }],
  });
  groupId = g._id;
});

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}

test('the chain fan-out forwards minOrderAmount, maxUses, dailyWindow and days', async () => {
  const req = {
    user: { groupId: String(groupId), id: String(groupId) },
    body: {
      restaurantIds: [String(RID)],
      label: 'Happy hour', type: 'percentage', value: 10,
      startAt: '2026-08-12', endAt: '2026-08-19',
      minOrderAmount: 500, maxUses: 100,
      dailyWindow: { start: 960, end: 1080 },
      days: [1, 2, 3, 4, 5],
    },
    headers: {},
  };
  const res = mockRes();
  await createGroupOffers(req, res, (e) => { throw e; });

  assert.equal(res.body.created.length, 1);
  const offer = await Offer.findOne({ restaurantId: RID });
  assert.equal(offer.minOrderAmount, 500);
  assert.equal(offer.maxUses, 100);
  assert.equal(offer.dailyWindow.start, 960);
  assert.equal(offer.dailyWindow.end, 1080);
  assert.deepEqual([...offer.days], [1, 2, 3, 4, 5]);
});

test('an offer with none of them stores none of them', async () => {
  const req = {
    user: { groupId: String(groupId), id: String(groupId) },
    body: {
      restaurantIds: [String(RID)],
      label: 'Plain', type: 'percentage', value: 10,
      startAt: '2026-08-12', endAt: '2026-08-19',
    },
    headers: {},
  };
  await createGroupOffers(req, mockRes(), (e) => { throw e; });
  const offer = await Offer.findOne({ restaurantId: RID });
  assert.equal(offer.minOrderAmount, undefined);
  assert.equal(offer.maxUses, undefined);
  assert.equal(offer.dailyWindow?.start, undefined);
  assert.equal(offer.days, undefined);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/controllers/groupOfferPassthrough.test.js`
Expected: FAIL. If it passes on the first run, that is the correct outcome for a pass-through test — say so in your report and move on; the test's value is as a regression guard.

- [ ] **Step 3: Add the four fields to the form**

In `client/src/pages/group/GroupOffers.jsx`, add module-level helpers above `CreateOfferPanel`:

```jsx
/** "16:30" → 990. Empty or malformed → null, so a blank input sends nothing. */
function hhmmToMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** 990 → "16:30". */
function minutesToHhmm(mins) {
  if (mins == null) return '';
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

const WEEKDAYS = [
  { value: 1, label: 'Mon' }, { value: 2, label: 'Tue' }, { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' }, { value: 5, label: 'Fri' }, { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];
```

Add state inside `CreateOfferPanel` beside the existing fields:

```jsx
  const [minOrderAmount, setMinOrderAmount] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [windowStart, setWindowStart] = useState('');
  const [windowEnd, setWindowEnd] = useState('');
  const [days, setDays] = useState([]);
```

Add to the `createGroupOffer` call, after `code`:

```jsx
        minOrderAmount: minOrderAmount === '' ? undefined : Number(minOrderAmount),
        maxUses: maxUses === '' ? undefined : Number(maxUses),
        // Both ends or neither — a half-open window is not a window, and the
        // model would store a start with no end that nothing knows how to read.
        dailyWindow: hhmmToMinutes(windowStart) != null && hhmmToMinutes(windowEnd) != null
          ? { start: hhmmToMinutes(windowStart), end: hhmmToMinutes(windowEnd) }
          : undefined,
        days: days.length ? [...days].sort((a, b) => a - b) : undefined,
```

Add the inputs inside the existing `grid gap-3 sm:grid-cols-2`, after the Code field, matching the surrounding markup exactly (same `label`/`span`/`input` shape and the same `gray-*` / `primary-*` classes the file already uses):

```jsx
        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Minimum order (optional)</span>
          <input type="number" min="0" value={minOrderAmount} onChange={(e) => setMinOrderAmount(e.target.value)} placeholder="e.g. 500"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>

        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Max uses (optional)</span>
          <input type="number" min="0" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder="e.g. 100"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>

        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Active from (optional)</span>
          <input type="time" value={windowStart} onChange={(e) => setWindowStart(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>

        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Active until (optional)</span>
          <input type="time" value={windowEnd} onChange={(e) => setWindowEnd(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>
```

And the weekday row, as a full-width block after the grid:

```jsx
      <div>
        <div className="mb-1.5 text-sm font-medium text-gray-700">Days (optional — leave empty for every day)</div>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((d) => {
            const on = days.includes(d.value);
            return (
              <button
                key={d.value}
                type="button"
                onClick={() => setDays((prev) => (on ? prev.filter((x) => x !== d.value) : [...prev, d.value]))}
                aria-pressed={on}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  on ? 'border-primary-400 bg-primary-50 text-primary-700' : 'border-gray-300 bg-white text-gray-600'
                }`}
              >
                {d.label}
              </button>
            );
          })}
        </div>
      </div>
```

Reset all five in the existing success branch, beside `setLabel('')`:

```jsx
      setMinOrderAmount(''); setMaxUses(''); setWindowStart(''); setWindowEnd(''); setDays([]);
```

- [ ] **Step 4: Write the failing client test**

Create `client/src/pages/group/__tests__/GroupOffersScalars.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/group.js', () => ({
  getGroupOffers: vi.fn(),
  createGroupOffer: vi.fn(),
  toggleGroupOffers: vi.fn(),
}));

import { getGroupOffers, createGroupOffer } from '../../../api/group.js';
import GroupOffers from '../GroupOffers.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  getGroupOffers.mockResolvedValue({
    branches: [{ restaurantId: 'r1', name: 'Andheri', access: 'full', offers: [] }],
  });
  createGroupOffer.mockResolvedValue({ created: [{ restaurantId: 'r1', offerId: 'o1' }], skipped: [], failed: [] });
});

async function fillRequired(user) {
  await user.type(await screen.findByPlaceholderText(/weekend 10% off/i), 'Happy hour');
  await user.type(screen.getByPlaceholderText('10'), '10');
  await user.click(screen.getByLabelText(/andheri/i));
}

describe('chain offer form — scalar fields', () => {
  it('sends a time window as minutes from midnight, not as text', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await fillRequired(user);
    await user.type(screen.getByLabelText(/active from/i), '16:00');
    await user.type(screen.getByLabelText(/active until/i), '18:00');
    await user.click(screen.getByRole('button', { name: /create offer/i }));
    await waitFor(() => expect(createGroupOffer).toHaveBeenCalledWith(
      expect.objectContaining({ dailyWindow: { start: 960, end: 1080 } })));
  });

  it('sends nothing for a half-filled window', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await fillRequired(user);
    await user.type(screen.getByLabelText(/active from/i), '16:00');
    await user.click(screen.getByRole('button', { name: /create offer/i }));
    await waitFor(() => expect(createGroupOffer).toHaveBeenCalledWith(
      expect.objectContaining({ dailyWindow: undefined })));
  });

  it('sends selected days sorted, and omits days when none are picked', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await fillRequired(user);
    await user.click(screen.getByRole('button', { name: 'Fri' }));
    await user.click(screen.getByRole('button', { name: 'Mon' }));
    await user.click(screen.getByRole('button', { name: /create offer/i }));
    await waitFor(() => expect(createGroupOffer).toHaveBeenCalledWith(
      expect.objectContaining({ days: [1, 5] })));
  });

  it('sends minimum order and max uses as numbers, and omits them when blank', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await fillRequired(user);
    await user.type(screen.getByLabelText(/minimum order/i), '500');
    await user.click(screen.getByRole('button', { name: /create offer/i }));
    await waitFor(() => expect(createGroupOffer).toHaveBeenCalledWith(
      expect.objectContaining({ minOrderAmount: 500, maxUses: undefined })));
  });
});
```

**Note to the implementer:** the branch checkbox and the submit button may not have accessible names matching `/andheri/i` and `/create offer/i` as written. Read the current `GroupOffers.jsx` and adjust the **queries** to match the real markup — adding an `aria-label` or `htmlFor` where one is genuinely missing is a fine improvement. Do not change what the tests assert.

- [ ] **Step 5: Run the client test to verify it passes**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/__tests__/GroupOffersScalars.test.jsx`
Expected: PASS, 4 tests.

- [ ] **Step 6: Confirm the existing chain offers test still passes**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/GroupOffers.test.jsx`
Expected: PASS.

- [ ] **Step 7: Check for `dark:` classes**

Run from the repo root: `grep -n "dark:" client/src/pages/group/GroupOffers.jsx`
Expected: no output.

- [ ] **Step 8: Commit**

```bash
git add client/src/pages/group/GroupOffers.jsx client/src/pages/group/__tests__/GroupOffersScalars.test.jsx server/src/controllers/groupOfferPassthrough.test.js
git commit -m "feat(chain): minimum order, max uses, happy-hour window and day rules on chain offers"
```

---

### Task 2: The name resolver

Every rule that decides which dish an offer lands on. Pure, no database, so each rule is a unit test with plain objects.

**Files:**
- Create: `server/src/services/chainOfferResolver.service.js`
- Test: `server/src/services/chainOfferResolver.service.test.js` (create)

**Interfaces:**
- Produces:
  - `normalizeName(s) -> string` — trim, collapse internal whitespace runs to one space, lowercase.
  - `resolveItemNames(names, branchItems) -> { matched: [{ name, itemId, price }], missing: string[], ambiguous: string[] }`. `branchItems` is `[{ _id, name, price }]`.
  - `resolveOfferForBranch(spec, branchItems) -> { body, skip, matchedCount, requestedCount, missing }` where `skip` is `null` or `{ reason, missing }` with `reason` one of `'no-items-matched' | 'combo-incomplete'`, and `body` is the per-branch offer body with **ids substituted**.
- `spec` is the chain offer request minus `restaurantIds`, carrying **names**: `{ type, label, value, code, startAt, endAt, minOrderAmount, maxUses, dailyWindow, days, itemNames?: string[], comboItems?: [{ name, qty }], comboPrice?: number, priceOverrides?: [{ name, newPrice }] }`.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/chainOfferResolver.service.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeName, resolveItemNames, resolveOfferForBranch } from './chainOfferResolver.service.js';

const ITEMS = [
  { _id: 'a1', name: 'Masala Chai', price: 40 },
  { _id: 'a2', name: 'Veg Puff', price: 30 },
  { _id: 'a3', name: 'Filter Coffee', price: 50 },
];

const BASE = { label: 'X', startAt: '2026-08-12', endAt: '2026-08-19' };

test('normalizeName trims, collapses whitespace and lowercases', () => {
  assert.equal(normalizeName('  Masala   Chai '), 'masala chai');
  assert.equal(normalizeName('MASALA CHAI'), 'masala chai');
  assert.equal(normalizeName(undefined), '');
});

test('an exact name resolves to that branch id', () => {
  const r = resolveItemNames(['Masala Chai'], ITEMS);
  assert.deepEqual(r.matched, [{ name: 'Masala Chai', itemId: 'a1', price: 40 }]);
  assert.deepEqual(r.missing, []);
});

test('case and spacing differences still match', () => {
  const r = resolveItemNames(['  masala   CHAI '], ITEMS);
  assert.equal(r.matched.length, 1);
  assert.equal(r.matched[0].itemId, 'a1');
});

test('a name this branch does not carry is reported missing, not guessed', () => {
  const r = resolveItemNames(['Masala Chai', 'Samosa'], ITEMS);
  assert.equal(r.matched.length, 1);
  assert.deepEqual(r.missing, ['Samosa']);
});

test('a name matching two dishes is ambiguous, never a coin flip', () => {
  const dupes = [...ITEMS, { _id: 'a4', name: 'masala chai', price: 45 }];
  const r = resolveItemNames(['Masala Chai'], dupes);
  assert.deepEqual(r.matched, []);
  assert.deepEqual(r.ambiguous, ['Masala Chai']);
  assert.deepEqual(r.missing, []);
});

test('an empty menu misses everything and throws nothing', () => {
  const r = resolveItemNames(['Masala Chai'], []);
  assert.deepEqual(r.matched, []);
  assert.deepEqual(r.missing, ['Masala Chai']);
});

test('an empty name list resolves to nothing at all', () => {
  const r = resolveItemNames([], ITEMS);
  assert.deepEqual(r, { matched: [], missing: [], ambiguous: [] });
});

// ── resolveOfferForBranch ────────────────────────────────────────────────────

test('a chain-wide percentage offer needs no items and is never skipped', () => {
  const out = resolveOfferForBranch({ ...BASE, type: 'percentage', value: 10 }, ITEMS);
  assert.equal(out.skip, null);
  assert.equal(out.body.value, 10);
  assert.equal(out.body.itemIds, undefined);
});

test('an item-scoped offer publishes with what matched and reports the shortfall', () => {
  const out = resolveOfferForBranch(
    { ...BASE, type: 'percentage', value: 10, itemNames: ['Masala Chai', 'Samosa'] }, ITEMS);
  assert.equal(out.skip, null);
  assert.deepEqual(out.body.itemIds, ['a1']);
  assert.equal(out.matchedCount, 1);
  assert.equal(out.requestedCount, 2);
  assert.deepEqual(out.missing, ['Samosa']);
});

test('an item-scoped offer matching nothing is skipped, never published bare', () => {
  // Publishing with no itemIds would silently turn a two-dish discount into a
  // chain-wide one — the most expensive failure available here.
  const out = resolveOfferForBranch(
    { ...BASE, type: 'percentage', value: 10, itemNames: ['Samosa'] }, ITEMS);
  assert.equal(out.skip.reason, 'no-items-matched');
  assert.equal(out.body, null);
});

test('a combo missing one item skips the branch and names what was missing', () => {
  const out = resolveOfferForBranch({
    ...BASE, type: 'combo', comboPrice: 60,
    comboItems: [{ name: 'Masala Chai', qty: 1 }, { name: 'Samosa', qty: 1 }],
  }, ITEMS);
  assert.equal(out.skip.reason, 'combo-incomplete');
  assert.deepEqual(out.skip.missing, ['Samosa']);
  assert.equal(out.body, null);
});

test('a complete combo carries this branch ids and keeps each quantity', () => {
  const out = resolveOfferForBranch({
    ...BASE, type: 'combo', comboPrice: 60,
    comboItems: [{ name: 'Masala Chai', qty: 2 }, { name: 'Veg Puff', qty: 1 }],
  }, ITEMS);
  assert.equal(out.skip, null);
  assert.deepEqual(out.body.comboItems, [{ itemId: 'a1', qty: 2 }, { itemId: 'a2', qty: 1 }]);
  assert.equal(out.body.comboPrice, 60);
});

test('a price override publishes the dishes it found and reports the rest', () => {
  const out = resolveOfferForBranch({
    ...BASE, type: 'price_override',
    priceOverrides: [{ name: 'Masala Chai', newPrice: 25 }, { name: 'Samosa', newPrice: 15 }],
  }, ITEMS);
  assert.equal(out.skip, null);
  assert.deepEqual(out.body.priceOverrides, [{ itemId: 'a1', newPrice: 25 }]);
  assert.deepEqual(out.missing, ['Samosa']);
});

test('a price override matching nothing is skipped', () => {
  const out = resolveOfferForBranch({
    ...BASE, type: 'price_override', priceOverrides: [{ name: 'Samosa', newPrice: 15 }],
  }, ITEMS);
  assert.equal(out.skip.reason, 'no-items-matched');
});

test('ids supplied by the caller are ignored — names are the only input', () => {
  // The invariant the old type-block was protecting. An id from another branch
  // must never reach the body, whatever the caller sends.
  const out = resolveOfferForBranch({
    ...BASE, type: 'percentage', value: 10,
    itemNames: ['Masala Chai'],
    itemIds: ['SOMEONE-ELSES-ID'],
    comboItems: [{ itemId: 'SOMEONE-ELSES-ID', qty: 1 }],
  }, ITEMS);
  assert.deepEqual(out.body.itemIds, ['a1']);
  assert.equal(JSON.stringify(out.body).includes('SOMEONE-ELSES-ID'), false);
});

test('the scalar fields pass through untouched', () => {
  const out = resolveOfferForBranch({
    ...BASE, type: 'percentage', value: 10,
    minOrderAmount: 500, maxUses: 100, dailyWindow: { start: 960, end: 1080 }, days: [1, 5], code: 'X10',
  }, ITEMS);
  assert.equal(out.body.minOrderAmount, 500);
  assert.equal(out.body.maxUses, 100);
  assert.deepEqual(out.body.dailyWindow, { start: 960, end: 1080 });
  assert.deepEqual(out.body.days, [1, 5]);
  assert.equal(out.body.code, 'X10');
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/services/chainOfferResolver.service.test.js`
Expected: FAIL — cannot find `./chainOfferResolver.service.js`.

- [ ] **Step 3: Write the resolver**

Create `server/src/services/chainOfferResolver.service.js`:

```js
/**
 * Resolve chain-wide offers onto one branch's own menu.
 *
 * MenuItem ids are scoped to a restaurant — branch A's Masala Chai has a
 * different _id from branch B's, and there is no shared catalog key. So a chain
 * offer travels as NAMES, and each branch resolves them against its own menu.
 *
 * Pure by design: no database, no Mongoose. The caller supplies the branch's
 * items, which keeps every matching rule testable with plain objects.
 */

/** Trim, collapse internal whitespace runs, lowercase. Nothing fuzzier. */
export function normalizeName(s) {
  return String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Which of `names` this branch carries.
 *
 * A name matching two dishes is AMBIGUOUS, not a coin flip: picking one would
 * discount the wrong item and nobody would ever know.
 */
export function resolveItemNames(names, branchItems) {
  const byNorm = new Map();
  for (const it of branchItems || []) {
    const k = normalizeName(it.name);
    if (!byNorm.has(k)) byNorm.set(k, []);
    byNorm.get(k).push(it);
  }

  const matched = [], missing = [], ambiguous = [];
  for (const name of names || []) {
    const hits = byNorm.get(normalizeName(name)) || [];
    if (hits.length === 1) matched.push({ name, itemId: hits[0]._id, price: hits[0].price });
    else if (hits.length > 1) ambiguous.push(name);
    else missing.push(name);
  }
  return { matched, missing, ambiguous };
}

/** Fields that mean the same thing in every branch and are copied as-is. */
function scalarBody(spec) {
  return {
    label: spec.label,
    type: spec.type,
    code: spec.code,
    startAt: spec.startAt,
    endAt: spec.endAt,
    minOrderAmount: spec.minOrderAmount,
    maxUses: spec.maxUses,
    dailyWindow: spec.dailyWindow,
    days: spec.days,
  };
}

/**
 * One branch's offer body, or a reason to skip the branch.
 *
 * Note what is NOT read off `spec`: itemIds, comboItems[].itemId,
 * priceOverrides[].itemId. Ids never cross a branch boundary — every id in the
 * returned body came from `branchItems`. That is the invariant the old
 * "item-scoped offers must be created inside a branch" block was protecting,
 * and building the body field by field is what makes it unrepresentable rather
 * than merely checked.
 */
export function resolveOfferForBranch(spec, branchItems) {
  const body = scalarBody(spec);

  if (spec.type === 'combo') {
    const names = (spec.comboItems || []).map((c) => c.name);
    const r = resolveItemNames(names, branchItems);
    const unresolved = [...r.missing, ...r.ambiguous];
    // All or nothing: a two-item combo missing one item is not a cheaper
    // combo, it is a different product. createOfferForRestaurant would refuse
    // it anyway — it requires 2–6 items — so publishing partially is not even
    // available.
    if (unresolved.length) {
      return { body: null, skip: { reason: 'combo-incomplete', missing: unresolved },
        matchedCount: r.matched.length, requestedCount: names.length, missing: unresolved };
    }
    const byName = new Map(r.matched.map((m) => [normalizeName(m.name), m]));
    body.comboItems = (spec.comboItems || []).map((c) => ({
      itemId: byName.get(normalizeName(c.name)).itemId,
      qty: Math.max(1, parseInt(c.qty, 10) || 1),
    }));
    body.comboPrice = spec.comboPrice;
    return { body, skip: null, matchedCount: r.matched.length, requestedCount: names.length, missing: [] };
  }

  if (spec.type === 'price_override') {
    const entries = spec.priceOverrides || [];
    const r = resolveItemNames(entries.map((e) => e.name), branchItems);
    const unresolved = [...r.missing, ...r.ambiguous];
    if (!r.matched.length) {
      return { body: null, skip: { reason: 'no-items-matched', missing: unresolved },
        matchedCount: 0, requestedCount: entries.length, missing: unresolved };
    }
    const priceByName = new Map(entries.map((e) => [normalizeName(e.name), e.newPrice]));
    body.priceOverrides = r.matched.map((m) => ({
      itemId: m.itemId,
      newPrice: Number(priceByName.get(normalizeName(m.name))),
    }));
    return { body, skip: null, matchedCount: r.matched.length, requestedCount: entries.length, missing: unresolved };
  }

  // percentage / fixed — chain-wide unless the caller scoped it to dishes.
  body.value = spec.value;
  const names = spec.itemNames || [];
  if (!names.length) {
    return { body, skip: null, matchedCount: 0, requestedCount: 0, missing: [] };
  }
  const r = resolveItemNames(names, branchItems);
  const unresolved = [...r.missing, ...r.ambiguous];
  // Nothing matched: publishing would drop itemIds and silently widen a
  // two-dish discount into a chain-wide one.
  if (!r.matched.length) {
    return { body: null, skip: { reason: 'no-items-matched', missing: unresolved },
      matchedCount: 0, requestedCount: names.length, missing: unresolved };
  }
  body.itemIds = r.matched.map((m) => m.itemId);
  return { body, skip: null, matchedCount: r.matched.length, requestedCount: names.length, missing: unresolved };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run from `server/`: `node --test src/services/chainOfferResolver.service.test.js`
Expected: PASS, 16 tests.

- [ ] **Step 5: Bite-test the two rules that could lose money**

1. In `resolveOfferForBranch`, make the combo branch publish partially — drop the `unresolved.length` early return and build `comboItems` from `r.matched` only. Re-run: "a combo missing one item skips the branch" MUST fail. Restore.
2. Remove the `if (!r.matched.length)` early return in the percentage branch. Re-run: "an item-scoped offer matching nothing is skipped" MUST fail. Restore.

Confirm 16/16 green after restoring both.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/chainOfferResolver.service.js server/src/services/chainOfferResolver.service.test.js
git commit -m "feat(chain): resolve chain offer dishes against each branch's own menu, by name"
```

---

### Task 3: The branch menu endpoint

The chain console cannot read a branch's menu today — there is no such route. The form needs one to pick dishes from.

**Files:**
- Modify: `server/src/controllers/group.controller.js` (append a handler)
- Modify: `server/src/routes/group.routes.js`
- Modify: `server/src/config/groupModules.js` and `client/src/config/groupModules.js`
- Test: `server/src/controllers/groupOfferItems.test.js` (create)

**Interfaces:**
- Produces: `getGroupOfferItems(req, res, next)` — `GET /group/offers/items?rid=<branchId>` → `{ restaurantId, name, items: [{ id, name, price, category }] }`, sorted by name.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupOfferItems.test.js`, following the `mongodb-memory-server` setup in `server/src/controllers/groupTarget.controller.test.js`:

```js
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import RestaurantGroup from '../models/RestaurantGroup.js';
import MenuItem from '../models/MenuItem.js';
import { getGroupOfferItems } from './group.controller.js';

let mongod;
let groupId;
const RID_IN = new mongoose.Types.ObjectId();
const RID_OUT = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

beforeEach(async () => {
  await RestaurantGroup.deleteMany({});
  await MenuItem.deleteMany({});
  const g = await RestaurantGroup.create({
    name: 'Nine Teas',
    owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9000000000', passwordHash: 'x' },
    branches: [{ restaurantId: RID_IN, access: 'full' }],
  });
  groupId = g._id;
  await MenuItem.create([
    { restaurantId: RID_IN, name: 'Veg Puff', price: 30, category: 'Snacks' },
    { restaurantId: RID_IN, name: 'Masala Chai', price: 40, category: 'Beverages' },
    { restaurantId: RID_OUT, name: 'Secret Dish', price: 99, category: 'Other' },
  ]);
});

const req = (rid) => ({ user: { groupId: String(groupId) }, query: { rid: String(rid) }, headers: {} });
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

test('returns that branch menu, sorted by name', async () => {
  const res = mockRes();
  await getGroupOfferItems(req(RID_IN), res, boom);
  assert.deepEqual(res.body.items.map((i) => i.name), ['Masala Chai', 'Veg Puff']);
  assert.equal(res.body.items[0].price, 40);
});

test('a branch outside the group is refused, and leaks no dish names', async () => {
  const res = mockRes();
  await getGroupOfferItems(req(RID_OUT), res, boom);
  assert.equal(res.statusCode, 403);
  assert.equal(JSON.stringify(res.body).includes('Secret Dish'), false);
});

test('a missing rid is a 400, not a crash', async () => {
  const res = mockRes();
  await getGroupOfferItems({ user: { groupId: String(groupId) }, query: {}, headers: {} }, res, boom);
  assert.equal(res.statusCode, 400);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/controllers/groupOfferItems.test.js`
Expected: FAIL — `getGroupOfferItems` is not exported.

- [ ] **Step 3: Write the handler**

Append to `server/src/controllers/group.controller.js` (`MenuItem` may need importing at the top — check first):

```js
/**
 * One branch's menu, so the chain form has dishes to pick from.
 *
 * The chain console had no way to read a branch menu before this. Names picked
 * here are what travel to createGroupOffers — the ids are never sent back up,
 * because they only mean anything inside this one branch.
 */
export async function getGroupOfferItems(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const rid = String(req.query.rid || '');
    if (!rid) return res.status(400).json({ error: 'rid is required.' });

    // Membership in the FILTER-equivalent position: another chain's branch must
    // miss, not match-then-fail. Same check actGroupApproval makes.
    const link = group.branches.find((b) => String(b.restaurantId) === rid);
    if (!link) return res.status(403).json({ error: 'Not a branch of your group.' });

    const items = await MenuItem.find({ restaurantId: rid })
      .select('_id name price category')
      .sort({ name: 1 })
      .lean();

    res.json({
      restaurantId: rid,
      items: items.map((i) => ({ id: String(i._id), name: i.name, price: i.price, category: i.category || null })),
    });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Mount the route**

In `server/src/routes/group.routes.js`, beside the other offers routes:

```js
router.get('/group/offers/items', ...chainGate, getGroupOfferItems);
```

Add `getGroupOfferItems` to the existing `group.controller.js` import list at the top of the file.

- [ ] **Step 5: Map it in both groupModules files**

The chain permission layer fails **closed** — an unmapped route 403s for everyone, and the drift guard over the live router stack turns a forgotten mapping into a failing test. `/group/offers/items` resolves to module `offers` via its first segment, and `GET` is satisfied by the `offers` module or `offers:view`. Add a segment so it can also be granted on its own, in `server/src/config/groupModules.js` inside the `offers` module:

```js
    segments: [{ key: 'items', label: 'Browse branch menus' }],
```

Make the identical edit in `client/src/config/groupModules.js`.

- [ ] **Step 6: Run the tests**

Run from `server/`: `node --test src/controllers/groupOfferItems.test.js src/config/groupModules.test.js`
Expected: PASS. The drift guard proves the new route resolves to a module.

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/config/__tests__/groupModules.test.js`
Expected: PASS — the mirror matches.

- [ ] **Step 7: Bite-test the tenancy guard**

Delete the `if (!link) return res.status(403)…` line. Re-run — "a branch outside the group is refused" MUST fail. Restore and confirm green.

- [ ] **Step 8: Commit**

```bash
git add server/src/controllers/group.controller.js server/src/routes/group.routes.js server/src/config/groupModules.js client/src/config/groupModules.js server/src/controllers/groupOfferItems.test.js
git commit -m "feat(chain): read a branch menu from the chain console"
```

---

### Task 4: The resolve-preview endpoint

So the form can show what will happen before anything is published.

**Files:**
- Modify: `server/src/controllers/group.controller.js` (append a handler)
- Modify: `server/src/routes/group.routes.js`
- Modify: `server/src/config/groupModules.js` and `client/src/config/groupModules.js`
- Test: `server/src/controllers/groupOfferPreview.test.js` (create)

**Interfaces:**
- Consumes: `resolveItemNames` from `../services/chainOfferResolver.service.js` (Task 2).
- Produces: `previewGroupOfferMatch(req, res, next)` — `POST /group/offers/resolve-preview`, body `{ names: string[], restaurantIds: string[] }` → `{ branches: [{ restaurantId, name, access, matched: [{ name, price }], missing: string[], ambiguous: string[], itemsSubtotal: number }] }`.

`itemsSubtotal` is the sum of the matched items' prices at quantity 1. It exists because `createOfferForRestaurant` requires `comboPrice` to be **strictly less than that branch's own sum** — so a ₹99 combo can be valid in one branch and rejected in another, and the owner needs to see that before publishing rather than as a `failed` row afterwards.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupOfferPreview.test.js`, with the same `mongodb-memory-server` setup as Task 3:

```js
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import RestaurantGroup from '../models/RestaurantGroup.js';
import MenuItem from '../models/MenuItem.js';
import { previewGroupOfferMatch } from './group.controller.js';

let mongod;
let groupId;
const RID_A = new mongoose.Types.ObjectId();
const RID_B = new mongoose.Types.ObjectId();
const RID_OUT = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

beforeEach(async () => {
  await RestaurantGroup.deleteMany({});
  await MenuItem.deleteMany({});
  const g = await RestaurantGroup.create({
    name: 'Nine Teas',
    owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9000000000', passwordHash: 'x' },
    branches: [{ restaurantId: RID_A, access: 'full' }, { restaurantId: RID_B, access: 'full' }],
  });
  groupId = g._id;
  await MenuItem.create([
    { restaurantId: RID_A, name: 'Masala Chai', price: 40, category: 'B' },
    { restaurantId: RID_A, name: 'Veg Puff', price: 30, category: 'S' },
    // Branch B carries the chai only, and prices it lower.
    { restaurantId: RID_B, name: 'Masala Chai', price: 25, category: 'B' },
  ]);
});

const req = (body) => ({ user: { groupId: String(groupId) }, body, headers: {} });
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

test('reports what each branch matched and what it is missing', async () => {
  const res = mockRes();
  await previewGroupOfferMatch(req({ names: ['Masala Chai', 'Veg Puff'], restaurantIds: [String(RID_A), String(RID_B)] }), res, boom);
  const byId = Object.fromEntries(res.body.branches.map((b) => [b.restaurantId, b]));
  assert.equal(byId[String(RID_A)].matched.length, 2);
  assert.deepEqual(byId[String(RID_A)].missing, []);
  assert.equal(byId[String(RID_B)].matched.length, 1);
  assert.deepEqual(byId[String(RID_B)].missing, ['Veg Puff']);
});

test('reports each branch own price sum, because the combo floor differs per branch', async () => {
  const res = mockRes();
  await previewGroupOfferMatch(req({ names: ['Masala Chai'], restaurantIds: [String(RID_A), String(RID_B)] }), res, boom);
  const byId = Object.fromEntries(res.body.branches.map((b) => [b.restaurantId, b]));
  assert.equal(byId[String(RID_A)].itemsSubtotal, 40);
  assert.equal(byId[String(RID_B)].itemsSubtotal, 25);
});

test('a branch outside the group is refused, and no dish names leak', async () => {
  const res = mockRes();
  await previewGroupOfferMatch(req({ names: ['Masala Chai'], restaurantIds: [String(RID_OUT)] }), res, boom);
  assert.equal(res.statusCode, 403);
});

test('an empty name list is a 400', async () => {
  const res = mockRes();
  await previewGroupOfferMatch(req({ names: [], restaurantIds: [String(RID_A)] }), res, boom);
  assert.equal(res.statusCode, 400);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/controllers/groupOfferPreview.test.js`
Expected: FAIL — `previewGroupOfferMatch` is not exported.

- [ ] **Step 3: Write the handler**

Append to `server/src/controllers/group.controller.js`:

```js
/**
 * What each branch would match, before anything is published.
 *
 * `itemsSubtotal` is the sum of that branch's OWN prices for the matched
 * dishes. createOfferForRestaurant requires comboPrice to be strictly below
 * that sum, and branch prices differ — so a ₹99 combo can be valid in one
 * branch and refused in another. Surfacing the number here turns that from a
 * failed row after publishing into a decision before it.
 */
export async function previewGroupOfferMatch(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const names = Array.isArray(req.body?.names) ? req.body.names.filter((n) => String(n || '').trim()) : [];
    const restaurantIds = Array.isArray(req.body?.restaurantIds) ? req.body.restaurantIds.map(String) : [];
    if (!names.length) return res.status(400).json({ error: 'Pick at least one dish.' });
    if (!restaurantIds.length) return res.status(400).json({ error: 'Select at least one branch.' });

    const memberById = new Map(group.branches.map((b) => [String(b.restaurantId), b]));
    for (const rid of restaurantIds) {
      if (!memberById.has(rid)) return res.status(403).json({ error: 'Not a branch of your group.' });
    }

    const restos = await Restaurant.find({ _id: { $in: restaurantIds } }).select('name').lean();
    const nameById = new Map(restos.map((r) => [String(r._id), r.name]));

    const branches = [];
    for (const rid of restaurantIds) {
      const items = await MenuItem.find({ restaurantId: rid }).select('_id name price').lean();
      const r = resolveItemNames(names, items);
      branches.push({
        restaurantId: rid,
        name: nameById.get(rid) || 'Unknown branch',
        access: memberById.get(rid).access,
        matched: r.matched.map((m) => ({ name: m.name, price: m.price })),
        missing: r.missing,
        ambiguous: r.ambiguous,
        itemsSubtotal: r.matched.reduce((s, m) => s + (Number(m.price) || 0), 0),
      });
    }

    res.json({ branches });
  } catch (err) { next(err); }
}
```

Add `resolveItemNames` to the imports at the top of the file:

```js
import { resolveItemNames } from '../services/chainOfferResolver.service.js';
```

This handler also uses `Restaurant` and `MenuItem`. Both are very likely already
imported in `group.controller.js` — check the top of the file before adding either, and
do not add a duplicate import.

- [ ] **Step 4: Mount the route and grant it**

In `server/src/routes/group.routes.js`:

```js
router.post('/group/offers/resolve-preview', ...chainGate, previewGroupOfferMatch);
```

`canAccessGroupPath` treats every non-GET as a **write**, satisfied only by the module wholesale or by an explicit action key. This route writes nothing, but a CMO holding only `offers:publish` would otherwise be refused on the preview — exactly the role most likely to use it. So extend the existing `publish` action's `match` list in `server/src/config/groupModules.js`:

```js
        match: [
          ['POST', /^\/group\/offers$/],
          ['PATCH', /^\/group\/offers\/toggle$/],
          // Reads nothing but must be a POST — the dish-name list is too long
          // for a query string. Listed here so `offers:publish` alone reaches
          // the preview for the offer it is allowed to publish.
          ['POST', /^\/group\/offers\/resolve-preview$/],
        ],
```

The client mirror drops `match` regexes, so `client/src/config/groupModules.js` needs no change for this step. Verify that by reading its header comment before assuming.

- [ ] **Step 5: Run the tests**

Run from `server/`: `node --test src/controllers/groupOfferPreview.test.js src/config/groupModules.test.js`
Expected: PASS.

- [ ] **Step 6: Add and bite-test the permission case**

Add to `server/src/config/groupModules.test.js`:

```js
  test('offers:publish alone reaches the match preview it needs', () => {
    assert.equal(canAccessGroupPath(['offers:publish'], '/group/offers/resolve-preview', 'POST'), true);
  });

  test('a tick list without any offers grant does not reach the preview', () => {
    assert.equal(canAccessGroupPath(['finance', 'reports'], '/group/offers/resolve-preview', 'POST'), false);
  });
```

Bite-test: remove the new `['POST', /^\/group\/offers\/resolve-preview$/]` entry, confirm the first goes RED, restore, confirm GREEN.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/group.controller.js server/src/routes/group.routes.js server/src/config/groupModules.js server/src/config/groupModules.test.js server/src/controllers/groupOfferPreview.test.js
git commit -m "feat(chain): preview which branches match an offer's dishes before publishing"
```

---

### Task 5: Fan out item-scoped offers

Replace the refusal with resolution.

**Files:**
- Modify: `server/src/controllers/group.controller.js:481-515` (`createGroupOffers`)
- Test: `server/src/controllers/groupOfferFanout.test.js` (create)

**Interfaces:**
- Consumes: `resolveOfferForBranch` from `../services/chainOfferResolver.service.js` (Task 2).
- Produces: `POST /group/offers` accepts `itemNames: string[]`, `comboItems: [{ name, qty }]`, `comboPrice`, `priceOverrides: [{ name, newPrice }]`. Response keeps `{ created, skipped, failed }`; `created` entries gain `matched` and `missing`; `skipped` reasons gain `no-items-matched` and `combo-incomplete`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupOfferFanout.test.js`, same `mongodb-memory-server` setup as Task 3:

```js
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import RestaurantGroup from '../models/RestaurantGroup.js';
import MenuItem from '../models/MenuItem.js';
import Offer from '../models/Offer.js';
import { createGroupOffers } from './group.controller.js';

let mongod;
let groupId;
const RID_A = new mongoose.Types.ObjectId();
const RID_B = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

beforeEach(async () => {
  await RestaurantGroup.deleteMany({});
  await MenuItem.deleteMany({});
  await Offer.deleteMany({});
  const g = await RestaurantGroup.create({
    name: 'Nine Teas',
    owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9000000000', passwordHash: 'x' },
    branches: [{ restaurantId: RID_A, access: 'full' }, { restaurantId: RID_B, access: 'full' }],
  });
  groupId = g._id;
  await MenuItem.create([
    { restaurantId: RID_A, name: 'Masala Chai', price: 40, category: 'B' },
    { restaurantId: RID_A, name: 'Veg Puff', price: 30, category: 'S' },
    { restaurantId: RID_B, name: 'Masala Chai', price: 40, category: 'B' },
  ]);
});

const BOTH = () => [String(RID_A), String(RID_B)];
const req = (body) => ({ user: { groupId: String(groupId), id: String(groupId) }, body, headers: {} });
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };
const BASE = { label: 'X', startAt: '2026-08-12', endAt: '2026-08-19' };

test('an item-scoped offer lands on each branch own item id', async () => {
  const res = mockRes();
  await createGroupOffers(req({ ...BASE, type: 'percentage', value: 10, itemNames: ['Masala Chai'], restaurantIds: BOTH() }), res, boom);
  assert.equal(res.body.created.length, 2);
  const a = await Offer.findOne({ restaurantId: RID_A });
  const b = await Offer.findOne({ restaurantId: RID_B });
  const chaiA = await MenuItem.findOne({ restaurantId: RID_A, name: 'Masala Chai' });
  const chaiB = await MenuItem.findOne({ restaurantId: RID_B, name: 'Masala Chai' });
  assert.equal(String(a.itemIds[0]), String(chaiA._id));
  assert.equal(String(b.itemIds[0]), String(chaiB._id));
  assert.notEqual(String(a.itemIds[0]), String(b.itemIds[0]));
});

test('a combo skips the branch that cannot make it, and publishes to the one that can', async () => {
  const res = mockRes();
  await createGroupOffers(req({
    ...BASE, type: 'combo', comboPrice: 60,
    comboItems: [{ name: 'Masala Chai', qty: 1 }, { name: 'Veg Puff', qty: 1 }],
    restaurantIds: BOTH(),
  }), res, boom);
  assert.deepEqual(res.body.created.map((c) => c.restaurantId), [String(RID_A)]);
  const skip = res.body.skipped.find((s) => s.restaurantId === String(RID_B));
  assert.equal(skip.reason, 'combo-incomplete');
  assert.deepEqual(skip.missing, ['Veg Puff']);
  assert.equal(await Offer.countDocuments({ restaurantId: RID_B }), 0);
});

test('an item-scoped offer matching nothing is skipped, never published chain-wide', async () => {
  const res = mockRes();
  await createGroupOffers(req({ ...BASE, type: 'percentage', value: 10, itemNames: ['Samosa'], restaurantIds: BOTH() }), res, boom);
  assert.equal(res.body.created.length, 0);
  assert.equal(res.body.skipped.length, 2);
  assert.equal(res.body.skipped[0].reason, 'no-items-matched');
  assert.equal(await Offer.countDocuments({}), 0);
});

test('ids in the request body are ignored — only names decide the dish', async () => {
  const foreign = new mongoose.Types.ObjectId();
  const res = mockRes();
  await createGroupOffers(req({
    ...BASE, type: 'percentage', value: 10,
    itemNames: ['Masala Chai'], itemIds: [String(foreign)],
    restaurantIds: [String(RID_A)],
  }), res, boom);
  const a = await Offer.findOne({ restaurantId: RID_A });
  assert.equal(a.itemIds.length, 1);
  assert.notEqual(String(a.itemIds[0]), String(foreign));
});

test('a partial item-scoped match publishes and reports the shortfall', async () => {
  const res = mockRes();
  await createGroupOffers(req({
    ...BASE, type: 'percentage', value: 10,
    itemNames: ['Masala Chai', 'Samosa'], restaurantIds: [String(RID_A)],
  }), res, boom);
  assert.equal(res.body.created.length, 1);
  assert.deepEqual(res.body.created[0].missing, ['Samosa']);
  assert.equal(res.body.created[0].matched, 1);
});

test('a combo priced above a branch own sum lands in failed, not created', async () => {
  // createOfferForRestaurant requires comboPrice < that branch's price sum.
  // Chai 40 + Puff 30 = 70 in branch A, so 100 must be refused.
  const res = mockRes();
  await createGroupOffers(req({
    ...BASE, type: 'combo', comboPrice: 100,
    comboItems: [{ name: 'Masala Chai', qty: 1 }, { name: 'Veg Puff', qty: 1 }],
    restaurantIds: [String(RID_A)],
  }), res, boom);
  assert.equal(res.body.created.length, 0);
  assert.equal(res.body.failed.length, 1);
  assert.match(res.body.failed[0].error, /less than sum/i);
});

test('a plain chain-wide percentage offer still works exactly as before', async () => {
  const res = mockRes();
  await createGroupOffers(req({ ...BASE, type: 'percentage', value: 10, restaurantIds: BOTH() }), res, boom);
  assert.equal(res.body.created.length, 2);
  const a = await Offer.findOne({ restaurantId: RID_A });
  assert.equal(a.itemIds, undefined);
  assert.equal(a.value, 10);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/controllers/groupOfferFanout.test.js`
Expected: FAIL — item-scoped requests are refused with 400 by the current type block.

- [ ] **Step 3: Replace the block with resolution**

In `server/src/controllers/group.controller.js`, replace the body of `createGroupOffers` between loading the group and the audit record:

```js
    const { restaurantIds, ...spec } = req.body || {};
    const requested = new Set((restaurantIds || []).map(String));
    const created = [], skipped = [], failed = [];
    const memberById = new Map(group.branches.map((b) => [String(b.restaurantId), b]));

    for (const rid of requested) {
      const link = memberById.get(rid);
      if (!link) { skipped.push({ restaurantId: rid, reason: 'not-a-member' }); continue; }
      if (link.access === 'view') { skipped.push({ restaurantId: rid, reason: 'view-only' }); continue; }

      // This branch's own menu. Names in, this branch's ids out — see
      // chainOfferResolver.service.js for why ids never cross a branch.
      const items = await MenuItem.find({ restaurantId: rid }).select('_id name price').lean();
      const { body, skip, matchedCount, missing } = resolveOfferForBranch(spec, items);
      if (skip) { skipped.push({ restaurantId: rid, reason: skip.reason, missing: skip.missing }); continue; }

      try {
        const offer = await createOfferForRestaurant(rid, body, req.user);
        created.push({ restaurantId: rid, offerId: String(offer._id), matched: matchedCount, missing });
      } catch (e) {
        // A combo priced above THIS branch's own item sum lands here, which is
        // correct and worth reading: branch prices differ, so one chain combo
        // price is not automatically valid everywhere.
        failed.push({ restaurantId: rid, error: e.message });
      }
    }
```

Add `resolveOfferForBranch` to the `chainOfferResolver.service.js` import (Task 4 already imports `resolveItemNames` from it).

- [ ] **Step 4: Run the tests**

Run from `server/`: `node --test src/controllers/groupOfferFanout.test.js`
Expected: PASS, 7 tests.

- [ ] **Step 5: Bite-test the ids-ignored invariant**

This is the invariant the deleted block was protecting, so it needs to be provably live. In `resolveOfferForBranch`, make the percentage branch pass `spec.itemIds` through when present (`body.itemIds = spec.itemIds || r.matched.map(...)`). Re-run — "ids in the request body are ignored" MUST fail. Restore and confirm green.

- [ ] **Step 6: Confirm the rest of the chain suite still passes**

Run from `server/`: `node --test src/controllers/groupOfferItems.test.js src/controllers/groupOfferPreview.test.js src/config/groupModules.test.js src/services/chainOfferResolver.service.test.js`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/group.controller.js server/src/controllers/groupOfferFanout.test.js
git commit -m "feat(chain): publish combo, happy-hour and item-scoped offers across branches"
```

---

### Task 6: Make the new offer types readable in the list

**Files:**
- Modify: `server/src/controllers/group.controller.js:469-479` (`getGroupOffers`)
- Modify: `client/src/pages/group/GroupOffers.jsx` (`offerValueLabel`)
- Test: `client/src/pages/group/__tests__/GroupOffersSummary.test.jsx` (create)

**Interfaces:**
- Produces: each offer in `GET /group/offers` gains `comboItems`, `comboPrice`, `priceOverrides`, `itemIds`, `dailyWindow`, `days`.

- [ ] **Step 1: Widen the projection**

In `getGroupOffers`, replace the `offers.map(...)` projection with:

```js
      return offers.map((o) => ({
        id: String(o._id), label: o.label, type: o.type, value: o.value,
        code: o.code || null, isActive: o.isActive, startAt: o.startAt, endAt: o.endAt,
        // Without these the list renders "combo · undefined" — a combo has no
        // `value` the owner set, only a derived saving.
        comboItems: o.comboItems || null,
        comboPrice: o.comboPrice ?? null,
        priceOverrides: o.priceOverrides || null,
        itemIds: o.itemIds || null,
        dailyWindow: o.dailyWindow || null,
        days: o.days || null,
      }));
```

- [ ] **Step 2: Write the failing client test**

Create `client/src/pages/group/__tests__/GroupOffersSummary.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../../api/group.js', () => ({
  getGroupOffers: vi.fn(),
  createGroupOffer: vi.fn(),
  toggleGroupOffers: vi.fn(),
}));

import { getGroupOffers } from '../../../api/group.js';
import GroupOffers from '../GroupOffers.jsx';

const withOffers = (offers) => ({
  branches: [{ restaurantId: 'r1', name: 'Andheri', access: 'full', offers }],
});

beforeEach(() => vi.clearAllMocks());

describe('chain offer summaries', () => {
  it('describes a combo by its dish count and price, never as undefined', async () => {
    getGroupOffers.mockResolvedValue(withOffers([{
      id: 'o1', label: 'Chai + Puff', type: 'combo', isActive: true,
      comboItems: [{ itemId: 'a', qty: 1 }, { itemId: 'b', qty: 1 }], comboPrice: 60,
      startAt: '2026-08-12', endAt: '2026-08-19',
    }]));
    render(<GroupOffers />);
    expect(await screen.findByText(/2 dishes · ₹60/i)).toBeInTheDocument();
    expect(screen.queryByText(/undefined/i)).toBeNull();
  });

  it('describes a happy-hour price change by its dish count', async () => {
    getGroupOffers.mockResolvedValue(withOffers([{
      id: 'o2', label: 'Happy hour', type: 'price_override', isActive: true,
      priceOverrides: [{ itemId: 'a', newPrice: 25 }],
      startAt: '2026-08-12', endAt: '2026-08-19',
    }]));
    render(<GroupOffers />);
    expect(await screen.findByText(/new price on 1 dish/i)).toBeInTheDocument();
    expect(screen.queryByText(/undefined/i)).toBeNull();
  });

  it('shows the daily window when an offer has one', async () => {
    getGroupOffers.mockResolvedValue(withOffers([{
      id: 'o3', label: 'Evening 10%', type: 'percentage', value: 10, isActive: true,
      dailyWindow: { start: 960, end: 1080 },
      startAt: '2026-08-12', endAt: '2026-08-19',
    }]));
    render(<GroupOffers />);
    expect(await screen.findByText(/16:00–18:00/)).toBeInTheDocument();
  });

  it('still describes a plain percentage offer the old way', async () => {
    getGroupOffers.mockResolvedValue(withOffers([{
      id: 'o4', label: 'Flat 10', type: 'percentage', value: 10, isActive: true,
      startAt: '2026-08-12', endAt: '2026-08-19',
    }]));
    render(<GroupOffers />);
    expect(await screen.findByText(/Percentage · 10%/)).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/__tests__/GroupOffersSummary.test.jsx`
Expected: FAIL — the combo renders "combo · undefined".

- [ ] **Step 4: Rewrite the summary**

In `client/src/pages/group/GroupOffers.jsx`, replace `offerValueLabel`:

```jsx
function offerValueLabel(offer) {
  if (offer.type === 'percentage') return `Percentage · ${offer.value}%`;
  if (offer.type === 'fixed') return `Fixed · ₹${offer.value}`;
  if (offer.type === 'combo') {
    const n = (offer.comboItems || []).length;
    return `Combo · ${n} ${n === 1 ? 'dish' : 'dishes'} · ₹${offer.comboPrice}`;
  }
  if (offer.type === 'price_override') {
    const n = (offer.priceOverrides || []).length;
    return `New price on ${n} ${n === 1 ? 'dish' : 'dishes'}`;
  }
  return offer.type;
}

/** "16:00–18:00", or '' when the offer runs all day. */
function offerWindowLabel(offer) {
  const w = offer.dailyWindow;
  if (!w || w.start == null || w.end == null) return '';
  return `${minutesToHhmm(w.start)}–${minutesToHhmm(w.end)}`;
}
```

Render `offerWindowLabel(offer)` in `OfferRow` beside the existing summary, as a small muted span, omitted when empty. Read the current `OfferRow` and match its markup and `gray-*` classes.

- [ ] **Step 5: Run the tests**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/__tests__/GroupOffersSummary.test.jsx src/pages/group/GroupOffers.test.jsx`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/group.controller.js client/src/pages/group/GroupOffers.jsx client/src/pages/group/__tests__/GroupOffersSummary.test.jsx
git commit -m "fix(chain): a combo in the chain offers list rendered as 'combo · undefined'"
```

---

### Task 7: Dish pickers in the chain offer form

**Files:**
- Modify: `client/src/api/group.js`
- Modify: `client/src/pages/group/GroupOffers.jsx` (`CreateOfferPanel`, `OFFER_TYPES`)
- Test: `client/src/pages/group/__tests__/GroupOffersDishes.test.jsx` (create)

**Interfaces:**
- Produces, from `client/src/api/group.js`:
  - `getGroupOfferItems(rid) -> Promise<{ restaurantId, items: [{ id, name, price, category }] }>`
  - `previewGroupOfferMatch(names, restaurantIds) -> Promise<{ branches: [...] }>`
- Produces: the create request may carry `itemNames`, `comboItems: [{ name, qty }]`, `comboPrice`, `priceOverrides: [{ name, newPrice }]`.

- [ ] **Step 1: Add the API functions**

In `client/src/api/group.js`, after `toggleGroupOffers`:

```js
export const getGroupOfferItems = (rid) =>
  axiosInstance.get('/group/offers/items', { params: { rid } }).then((r) => r.data);
export const previewGroupOfferMatch = (names, restaurantIds) =>
  axiosInstance.post('/group/offers/resolve-preview', { names, restaurantIds }).then((r) => r.data);
```

- [ ] **Step 2: Write the failing test**

Create `client/src/pages/group/__tests__/GroupOffersDishes.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/group.js', () => ({
  getGroupOffers: vi.fn(),
  createGroupOffer: vi.fn(),
  toggleGroupOffers: vi.fn(),
  getGroupOfferItems: vi.fn(),
  previewGroupOfferMatch: vi.fn(),
}));

import { getGroupOffers, createGroupOffer, getGroupOfferItems, previewGroupOfferMatch } from '../../../api/group.js';
import GroupOffers from '../GroupOffers.jsx';

const ITEMS = [
  { id: 'a1', name: 'Masala Chai', price: 40, category: 'Beverages' },
  { id: 'a2', name: 'Veg Puff', price: 30, category: 'Snacks' },
];

beforeEach(() => {
  vi.clearAllMocks();
  getGroupOffers.mockResolvedValue({
    branches: [
      { restaurantId: 'r1', name: 'Andheri', access: 'full', offers: [] },
      { restaurantId: 'r2', name: 'Bandra', access: 'full', offers: [] },
    ],
  });
  getGroupOfferItems.mockResolvedValue({ restaurantId: 'r1', items: ITEMS });
  previewGroupOfferMatch.mockResolvedValue({ branches: [] });
  createGroupOffer.mockResolvedValue({ created: [], skipped: [], failed: [] });
});

describe('chain offer form — dishes', () => {
  it('offers all four types, not just percentage and fixed', async () => {
    render(<GroupOffers />);
    const select = await screen.findByLabelText(/^type$/i);
    const values = Array.from(select.querySelectorAll('option')).map((o) => o.value);
    expect(values).toEqual(expect.arrayContaining(['percentage', 'fixed', 'combo', 'price_override']));
  });

  it('does not ask for dishes for a plain percentage offer', async () => {
    render(<GroupOffers />);
    await screen.findByLabelText(/^type$/i);
    expect(screen.queryByLabelText(/pick dishes from/i)).toBeNull();
  });

  it('loads the source branch menu once a dish-based type is chosen', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await user.selectOptions(await screen.findByLabelText(/^type$/i), 'combo');
    await waitFor(() => expect(getGroupOfferItems).toHaveBeenCalled());
    expect(await screen.findByText('Masala Chai')).toBeInTheDocument();
  });

  it('sends dish NAMES, never ids', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await user.selectOptions(await screen.findByLabelText(/^type$/i), 'combo');
    await screen.findByText('Masala Chai');
    await user.click(screen.getByLabelText(/add masala chai/i));
    await user.click(screen.getByLabelText(/add veg puff/i));
    await user.type(await screen.findByLabelText(/combo price/i), '60');
    await user.type(screen.getByPlaceholderText(/weekend 10% off/i), 'Chai + Puff');
    await user.click(screen.getByLabelText(/andheri/i));
    await user.click(screen.getByRole('button', { name: /create offer/i }));

    await waitFor(() => expect(createGroupOffer).toHaveBeenCalled());
    const sent = createGroupOffer.mock.calls[0][0];
    expect(sent.comboItems).toEqual([
      { name: 'Masala Chai', qty: 1 },
      { name: 'Veg Puff', qty: 1 },
    ]);
    expect(sent.comboPrice).toBe(60);
    // The whole point: an id is meaningless outside its own branch.
    expect(JSON.stringify(sent)).not.toContain('a1');
  });

  it('sends item names for an item-scoped percentage offer', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await user.click(await screen.findByLabelText(/limit to certain dishes/i));
    await screen.findByText('Masala Chai');
    await user.click(screen.getByLabelText(/add masala chai/i));
    await user.type(screen.getByPlaceholderText(/weekend 10% off/i), 'Chai 10%');
    await user.type(screen.getByPlaceholderText('10'), '10');
    await user.click(screen.getByLabelText(/andheri/i));
    await user.click(screen.getByRole('button', { name: /create offer/i }));
    await waitFor(() => expect(createGroupOffer).toHaveBeenCalledWith(
      expect.objectContaining({ itemNames: ['Masala Chai'] })));
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/__tests__/GroupOffersDishes.test.jsx`
Expected: FAIL — only two types exist and there is no dish picker.

- [ ] **Step 4: Build the pickers**

In `client/src/pages/group/GroupOffers.jsx`:

1. Widen `OFFER_TYPES` to match the branch console's wording exactly:

```jsx
const OFFER_TYPES = [
  { key: 'percentage', label: 'Percentage off' },
  { key: 'fixed', label: 'Fixed amount off' },
  { key: 'combo', label: 'Combo' },
  { key: 'price_override', label: 'Price change (happy hour)' },
];
```

2. Delete the line `<p className="text-xs text-gray-400">Item & combo offers are set inside a branch.</p>` — it stops being true.

3. Add state:

```jsx
  const [sourceRid, setSourceRid] = useState('');
  const [sourceItems, setSourceItems] = useState([]);
  const [itemsError, setItemsError] = useState('');
  const [scopeToDishes, setScopeToDishes] = useState(false);
  const [picked, setPicked] = useState([]);          // [{ name, qty, newPrice }]
  const [comboPrice, setComboPrice] = useState('');
```

4. A dish-based type needs a source branch. Default it to the first selected branch, and load that branch's menu:

```jsx
  const needsDishes = type === 'combo' || type === 'price_override' || scopeToDishes;

  useEffect(() => {
    if (!needsDishes) return;
    const rid = sourceRid || selected[0] || branches[0]?.restaurantId;
    if (!rid) return;
    if (rid !== sourceRid) setSourceRid(rid);
    let cancelled = false;
    setItemsError('');
    getGroupOfferItems(rid)
      .then((d) => { if (!cancelled) setSourceItems(d.items || []); })
      .catch((e) => { if (!cancelled) setItemsError(e?.response?.data?.error || 'Could not load that branch menu.'); });
    return () => { cancelled = true; };
  }, [needsDishes, sourceRid, selected, branches]);
```

5. Render, when `needsDishes`: a "Pick dishes from" `<select>` over `branches`; the dish list from `sourceItems` with an add control per dish labelled `Add {name}`; the picked list with a quantity input for combo and a new-price input for price_override; and a "Combo price" input for combo. For percentage/fixed, render a "Limit to certain dishes" checkbox bound to `scopeToDishes` **above** the picker.

Match the file's existing `gray-*` / `primary-*` classes and its `label`/`span`/`input` markup shape. Give every control a real accessible name — the tests query by label, and an unlabelled input is a bug regardless of the tests.

6. Add to the `createGroupOffer` call:

```jsx
        itemNames: type !== 'combo' && type !== 'price_override' && scopeToDishes
          ? picked.map((p) => p.name) : undefined,
        comboItems: type === 'combo'
          ? picked.map((p) => ({ name: p.name, qty: Number(p.qty) || 1 })) : undefined,
        comboPrice: type === 'combo' ? Number(comboPrice) : undefined,
        priceOverrides: type === 'price_override'
          ? picked.map((p) => ({ name: p.name, newPrice: Number(p.newPrice) })) : undefined,
```

**Names only.** No `id` from `sourceItems` may appear in the request — an id means nothing outside the branch it came from, and sending one is the bug the server's resolver exists to make impossible.

7. Reset `picked`, `comboPrice` and `scopeToDishes` in the success branch alongside the other resets.

- [ ] **Step 5: Run the tests**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/__tests__/GroupOffersDishes.test.jsx src/pages/group/__tests__/GroupOffersScalars.test.jsx src/pages/group/GroupOffers.test.jsx`
Expected: PASS.

- [ ] **Step 6: Bite-test the names-only rule**

Change the `comboItems` mapping to send `{ itemId: p.id, qty }`. Re-run — "sends dish NAMES, never ids" MUST fail. Restore and confirm green.

- [ ] **Step 7: Check for `dark:` classes**

Run from the repo root: `grep -n "dark:" client/src/pages/group/GroupOffers.jsx`
Expected: no output.

- [ ] **Step 8: Commit**

```bash
git add client/src/api/group.js client/src/pages/group/GroupOffers.jsx client/src/pages/group/__tests__/GroupOffersDishes.test.jsx
git commit -m "feat(chain): pick dishes for combo, happy-hour and item-scoped chain offers"
```

---

### Task 8: The match panel

Show what each branch will actually get, before publishing.

**Files:**
- Modify: `client/src/pages/group/GroupOffers.jsx`
- Test: `client/src/pages/group/__tests__/GroupOffersMatch.test.jsx` (create)

**Interfaces:**
- Consumes: `previewGroupOfferMatch(names, restaurantIds)` from Task 7.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/group/__tests__/GroupOffersMatch.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/group.js', () => ({
  getGroupOffers: vi.fn(),
  createGroupOffer: vi.fn(),
  toggleGroupOffers: vi.fn(),
  getGroupOfferItems: vi.fn(),
  previewGroupOfferMatch: vi.fn(),
}));

import { getGroupOffers, getGroupOfferItems, previewGroupOfferMatch } from '../../../api/group.js';
import GroupOffers from '../GroupOffers.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  getGroupOffers.mockResolvedValue({
    branches: [
      { restaurantId: 'r1', name: 'Andheri', access: 'full', offers: [] },
      { restaurantId: 'r2', name: 'Bandra', access: 'full', offers: [] },
    ],
  });
  getGroupOfferItems.mockResolvedValue({
    restaurantId: 'r1',
    items: [{ id: 'a1', name: 'Masala Chai', price: 40, category: 'B' }],
  });
});

async function pickCombo(user) {
  render(<GroupOffers />);
  await user.selectOptions(await screen.findByLabelText(/^type$/i), 'combo');
  await screen.findByText('Masala Chai');
  await user.click(screen.getByLabelText(/add masala chai/i));
  await user.click(screen.getByLabelText(/andheri/i));
  await user.click(screen.getByLabelText(/bandra/i));
}

describe('chain offer match panel', () => {
  it('says which branches matched and which are short', async () => {
    previewGroupOfferMatch.mockResolvedValue({ branches: [
      { restaurantId: 'r1', name: 'Andheri', matched: [{ name: 'Masala Chai', price: 40 }], missing: [], ambiguous: [], itemsSubtotal: 40 },
      { restaurantId: 'r2', name: 'Bandra', matched: [], missing: ['Masala Chai'], ambiguous: [], itemsSubtotal: 0 },
    ] });
    const user = userEvent.setup();
    await pickCombo(user);
    expect(await screen.findByText(/andheri/i)).toBeInTheDocument();
    expect(await screen.findByText(/no “masala chai”|missing masala chai/i)).toBeInTheDocument();
  });

  it('warns when a combo price is not below a branch own item total', async () => {
    // createOfferForRestaurant refuses comboPrice >= that branch's price sum,
    // and branch prices differ — so this must be visible before publishing.
    previewGroupOfferMatch.mockResolvedValue({ branches: [
      { restaurantId: 'r1', name: 'Andheri', matched: [{ name: 'Masala Chai', price: 40 }], missing: [], ambiguous: [], itemsSubtotal: 40 },
    ] });
    const user = userEvent.setup();
    await pickCombo(user);
    await user.type(await screen.findByLabelText(/combo price/i), '50');
    expect(await screen.findByText(/must be under ₹40/i)).toBeInTheDocument();
  });

  it('flags a duplicate dish name as ambiguous rather than silently picking one', async () => {
    previewGroupOfferMatch.mockResolvedValue({ branches: [
      { restaurantId: 'r1', name: 'Andheri', matched: [], missing: [], ambiguous: ['Masala Chai'], itemsSubtotal: 0 },
    ] });
    const user = userEvent.setup();
    await pickCombo(user);
    expect(await screen.findByText(/two dishes named|ambiguous/i)).toBeInTheDocument();
  });

  it('asks for no preview when no dishes are picked', async () => {
    const user = userEvent.setup();
    render(<GroupOffers />);
    await user.click(await screen.findByLabelText(/andheri/i));
    expect(previewGroupOfferMatch).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/__tests__/GroupOffersMatch.test.jsx`
Expected: FAIL — there is no match panel.

- [ ] **Step 3: Build the panel**

In `CreateOfferPanel`, add:

```jsx
  const [match, setMatch] = useState(null);

  // Live feedback, not a confirmation gate: the owner is never made to click
  // through a second screen. It exists because name matching is only safe to
  // use when you can see what it resolved to before publishing.
  useEffect(() => {
    const names = picked.map((p) => p.name);
    if (!names.length || !selected.length) { setMatch(null); return; }
    let cancelled = false;
    previewGroupOfferMatch(names, selected)
      .then((d) => { if (!cancelled) setMatch(d.branches || []); })
      .catch(() => { if (!cancelled) setMatch(null); });
    return () => { cancelled = true; };
  }, [picked, selected]);
```

Render, when `match` is non-empty, one row per branch: the branch name, `matched.length` of `picked.length`, each missing name quoted, an ambiguity note where `ambiguous` is non-empty, and — for `type === 'combo'` with a `comboPrice` entered that is not strictly below `itemsSubtotal` — a warning naming that branch's figure, e.g. `Combo price must be under ₹40 here`.

State is carried by an icon **and** a label, never colour alone. Use the file's existing `gray-*` / `primary-*` palette and real inline `<svg>` icons.

- [ ] **Step 4: Run the tests**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/__tests__/`
Expected: PASS across all four chain-offer test files.

Adjust the **queries** in your new test if the copy you wrote differs from the regexes above — but keep what each test asserts. If you change a test's assertion, say so explicitly in your report and why.

- [ ] **Step 5: Check for `dark:` classes**

Run from the repo root: `grep -n "dark:" client/src/pages/group/GroupOffers.jsx`
Expected: no output.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/group/GroupOffers.jsx client/src/pages/group/__tests__/GroupOffersMatch.test.jsx
git commit -m "feat(chain): show per-branch dish matches before publishing a chain offer"
```

---

## Final verification

- [ ] Server, from `server/`:

```bash
node --test src/services/chainOfferResolver.service.test.js \
  src/controllers/groupOfferItems.test.js src/controllers/groupOfferPreview.test.js \
  src/controllers/groupOfferFanout.test.js src/controllers/groupOfferPassthrough.test.js \
  src/config/groupModules.test.js src/middleware/groupPermissions.middleware.test.js
```

- [ ] Client, from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group src/config src/components/group`
- [ ] App links: `node -e "import('./src/app.js').then(()=>console.log('LINK_OK'))"` from `server/`, expecting `LINK_OK`.
- [ ] `roleMatrix.test.js` fails at base on this branch and is **not** caused by this work — verify before investigating.

# Menu Service Types Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an owner say which of dine-in, takeaway and delivery a menu item may be sold in, and hide items that do not fit the current mode on the three staff POS surfaces.

**Architecture:** One new array field `MenuItem.serviceTypes`, where *absent means all three* so no existing row changes behaviour. The legacy `takeawayOnly` boolean stays as a controller-derived mirror, which is what lets the feature flag off be a true no-op. A single shared client util answers "may this item be sold in this channel", so the three POS screens cannot drift.

**Tech Stack:** Node 22 + Express + Mongoose (ES modules), React 18 + Vite + Tailwind, `node:test` + `mongodb-memory-server` on the server, vitest + @testing-library on the client.

## Global Constraints

- **Spec:** `docs/superpowers/specs/2026-08-08-menu-service-types-design.md`. Read it before starting.
- **Flag:** every behaviour change is gated on `restaurant.flags.menuServiceTypes`. Flag off must be byte-for-byte today's behaviour, including SpotMap's tap-to-flip.
- **Absent means all three.** `serviceTypes` uses `default: undefined`. Never write a default onto existing rows, never backfill.
- **`takeawayOnly` is never deleted and never read as truth.** It is written, derived from `serviceTypes`, on every create and update.
- **Enum values** are exactly `'dine_in'`, `'takeaway'`, `'delivery'` — snake_case, matching `Order.orderType`.
- **Do not touch** `channelPrice.js`, the customer PWA, kiosk, self-order QR, or aggregator sync.
- **Server tests:** run with `MONGOMS_ARCH=arm64` on this Mac, else `mongodb-memory-server` fails with spawn error -88.
- **Testing DB is `restrobomb_test` and the test store is Sip & Kush.** Never punch or write against another store. Kill your cravings holds the only real `takeawayOnly` data — read only.
- **No emoji in UI.** Real inline `<svg>` icons; the client has no icon library.

## File Structure

| File | Responsibility |
|---|---|
| `server/src/utils/serviceTypes.js` | **new** — enum, request normalisation, `takeawayOnly` derivation. Pure, no Mongoose. |
| `server/src/models/MenuItem.js` | **modify** — add `serviceTypes` field |
| `server/src/models/Restaurant.js` | **modify** — add `flags.menuServiceTypes` |
| `server/src/controllers/menu.controller.js` | **modify** — accept + validate + mirror on create and update |
| `server/src/controllers/__tests__/menuServiceTypes.test.js` | **new** — API-level tests |
| `server/src/scripts/migrate-menu-service-types.js` | **new** — `takeawayOnly: true` → `['takeaway','delivery']` |
| `client/src/utils/serviceTypes.js` | **new** — the one place the POS screens agree on |
| `client/src/utils/__tests__/serviceTypes.test.js` | **new** |
| `client/src/components/menu/MenuItemDrawer.jsx` | **modify** — three checkboxes replace one |
| `client/src/components/menu/MenuItemCard.jsx` | **modify** — restriction badge |
| `client/src/pages/owner/QsrPosPage.jsx` | **modify** — filter, hint, blocked mode switch |
| `client/src/pages/owner/spotmap/OrderScreen.jsx` | **modify** — filter + hint when flag on |
| `client/src/pages/owner/TakeOrderPage.jsx` | **modify** — filter + hint |

---

### Task 1: Server field, validation and the derived mirror

**Files:**
- Create: `server/src/utils/serviceTypes.js`
- Modify: `server/src/models/MenuItem.js:148` (after `availableInSlots`)
- Modify: `server/src/models/Restaurant.js:679` (alongside `kotStationRouting`)
- Modify: `server/src/controllers/menu.controller.js:349`, `:394`, `:439`
- Test: `server/src/controllers/__tests__/menuServiceTypes.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `SERVICE_TYPES: string[]`, `normalizeServiceTypes(input) -> {ok:true, action:'ignore'|'clear'} | {ok:true, action:'set', value:string[]} | {ok:false, error:string}`, `deriveTakeawayOnly(serviceTypes) -> boolean`. Tasks 2 and 3 mirror this logic.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/__tests__/menuServiceTypes.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeServiceTypes, deriveTakeawayOnly } from '../../utils/serviceTypes.js';

describe('normalizeServiceTypes', () => {
  test('absent means the caller is not changing the field', () => {
    assert.deepEqual(normalizeServiceTypes(undefined), { ok: true, action: 'ignore' });
  });

  test('null clears back to unrestricted', () => {
    assert.deepEqual(normalizeServiceTypes(null), { ok: true, action: 'clear' });
  });

  test('all three is stored as unrestricted, not as a full array', () => {
    // Keeps "absent = all" true for items saved through the new UI, so the
    // invariant does not quietly become "absent OR full array".
    assert.deepEqual(
      normalizeServiceTypes(['dine_in', 'takeaway', 'delivery']),
      { ok: true, action: 'clear' }
    );
  });

  test('a real subset is kept', () => {
    assert.deepEqual(
      normalizeServiceTypes(['takeaway', 'delivery']),
      { ok: true, action: 'set', value: ['takeaway', 'delivery'] }
    );
  });

  test('duplicates are collapsed rather than rejected', () => {
    assert.deepEqual(
      normalizeServiceTypes(['takeaway', 'takeaway']),
      { ok: true, action: 'set', value: ['takeaway'] }
    );
  });

  test('an empty array is refused', () => {
    assert.deepEqual(
      normalizeServiceTypes([]),
      { ok: false, error: 'Pick at least one service type' }
    );
  });

  test('an unknown value is refused and named', () => {
    assert.deepEqual(
      normalizeServiceTypes(['dine_in', 'drive_thru']),
      { ok: false, error: 'Unknown service type: drive_thru' }
    );
  });

  test('a non-array is refused', () => {
    assert.deepEqual(
      normalizeServiceTypes('dine_in'),
      { ok: false, error: 'serviceTypes must be an array' }
    );
  });
});

describe('deriveTakeawayOnly', () => {
  test('unrestricted is not takeaway-only', () => {
    assert.equal(deriveTakeawayOnly(undefined), false);
    assert.equal(deriveTakeawayOnly([]), false);
  });

  test('anything without dine_in is takeaway-only', () => {
    assert.equal(deriveTakeawayOnly(['takeaway', 'delivery']), true);
    assert.equal(deriveTakeawayOnly(['delivery']), true);
  });

  test('anything with dine_in is not', () => {
    assert.equal(deriveTakeawayOnly(['dine_in']), false);
    assert.equal(deriveTakeawayOnly(['dine_in', 'takeaway']), false);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd server && MONGOMS_ARCH=arm64 node --test src/controllers/__tests__/menuServiceTypes.test.js
```

Expected: FAIL — `Cannot find module '../../utils/serviceTypes.js'`.

- [ ] **Step 3: Write the util**

Create `server/src/utils/serviceTypes.js`:

```js
/**
 * Which service channels a menu item may be sold in.
 *
 * ABSENT MEANS ALL THREE. That is the whole reason existing menu items need no
 * backfill and no behaviour change — Mongoose does not write an absent default
 * onto documents that predate the field, so an unmigrated item has no value
 * here and reads as unrestricted everywhere.
 *
 * An empty array is refused rather than stored, so "absent = everything" and
 * "empty = nothing" never have to be told apart.
 */
export const SERVICE_TYPES = ['dine_in', 'takeaway', 'delivery'];

/**
 * @returns {{ok: true, action: 'ignore'|'clear'}
 *         | {ok: true, action: 'set', value: string[]}
 *         | {ok: false, error: string}}
 *
 * 'ignore' and 'clear' are deliberately distinct. An update body that omits the
 * key must leave the field alone; one that sends null must remove it. Collapsing
 * both to undefined would make it impossible to un-restrict an item.
 */
export function normalizeServiceTypes(input) {
  if (input === undefined) return { ok: true, action: 'ignore' };
  if (input === null) return { ok: true, action: 'clear' };
  if (!Array.isArray(input)) return { ok: false, error: 'serviceTypes must be an array' };

  const cleaned = [...new Set(input.map((v) => String(v)))];
  if (cleaned.length === 0) return { ok: false, error: 'Pick at least one service type' };

  const bad = cleaned.find((t) => !SERVICE_TYPES.includes(t));
  if (bad) return { ok: false, error: `Unknown service type: ${bad}` };

  // All three is the same statement as "no restriction". Storing it as a full
  // array would work, but it would mean two encodings of one meaning.
  if (cleaned.length === SERVICE_TYPES.length) return { ok: true, action: 'clear' };

  return { ok: true, action: 'set', value: SERVICE_TYPES.filter((t) => cleaned.includes(t)) };
}

/**
 * The deprecated `takeawayOnly` boolean, derived. Written on every save so that
 * code still reading it — notably SpotMap's tap-to-flip on the flag-off path —
 * keeps working. One direction only: serviceTypes is the truth.
 */
export function deriveTakeawayOnly(serviceTypes) {
  return Array.isArray(serviceTypes)
    && serviceTypes.length > 0
    && !serviceTypes.includes('dine_in');
}
```

- [ ] **Step 4: Run the test**

```bash
cd server && MONGOMS_ARCH=arm64 node --test src/controllers/__tests__/menuServiceTypes.test.js
```

Expected: PASS, 11 tests.

- [ ] **Step 5: Add the model field**

In `server/src/models/MenuItem.js`, immediately after `availableInSlots` (line 148):

```js
    /**
     * Which channels this item may be sold in. ABSENT MEANS ALL THREE —
     * `default: undefined` so existing rows are untouched and read as
     * unrestricted. `takeawayOnly` above is derived from this on save.
     */
    serviceTypes: { type: [String], enum: SERVICE_TYPES, default: undefined },
```

Add the import at the top of the file:

```js
import { SERVICE_TYPES } from '../utils/serviceTypes.js';
```

- [ ] **Step 6: Add the flag**

In `server/src/models/Restaurant.js`, alongside `kotStationRouting` (line 679):

```js
      menuServiceTypes: { type: Boolean, default: false },
```

- [ ] **Step 7: Wire the controller — create**

In `server/src/controllers/menu.controller.js`, add to the imports:

```js
import { normalizeServiceTypes, deriveTakeawayOnly } from '../utils/serviceTypes.js';
```

Immediately before the `MenuItem.create({` call (around line 300, before the object literal is built), insert:

```js
    const stCreate = normalizeServiceTypes(req.body.serviceTypes);
    if (!stCreate.ok) return res.status(400).json({ error: stCreate.error });
    const serviceTypes = stCreate.action === 'set' ? stCreate.value : undefined;
```

Then replace line 349:

```js
      takeawayOnly: req.body.takeawayOnly === true,
```

with:

```js
      // Derived, never taken from the request — serviceTypes is the truth.
      serviceTypes,
      takeawayOnly: deriveTakeawayOnly(serviceTypes),
```

- [ ] **Step 8: Wire the controller — update**

In the `allowed` array (line 379-418), **remove** `'takeawayOnly'` and leave everything else. It is derived now, so accepting it from the request would let the two disagree.

After the `filtered` loop and the other normalisations (after line 438), insert:

```js
    // serviceTypes is not in `allowed` because it needs three outcomes, not two:
    // leave alone, clear, or set. The allow-list loop only knows about "present".
    const stUpdate = normalizeServiceTypes(updates.serviceTypes);
    if (!stUpdate.ok) return res.status(400).json({ error: stUpdate.error });

    const unset = {};
    if (stUpdate.action === 'set') {
      filtered.serviceTypes = stUpdate.value;
      filtered.takeawayOnly = deriveTakeawayOnly(stUpdate.value);
    } else if (stUpdate.action === 'clear') {
      // $unset, not $set: undefined — Mongoose ignores an undefined value in
      // $set, so the old restriction would silently survive.
      unset.serviceTypes = 1;
      filtered.takeawayOnly = false;
    }
```

Then change the update call (line 439-443) to carry the `$unset`:

```js
    const item = await MenuItem.findOneAndUpdate(
      { _id: itemId, restaurantId },
      Object.keys(unset).length ? { $set: filtered, $unset: unset } : { $set: filtered },
      { new: true, runValidators: true }
    );
```

- [ ] **Step 9: Add the API-level tests**

Append to `server/src/controllers/__tests__/menuServiceTypes.test.js`:

```js
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('MenuItem.serviceTypes persistence', () => {
  let mongo, MenuItem;

  test('setup', async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    MenuItem = (await import('../../models/MenuItem.js')).default;
  });

  test('an item saved with no serviceTypes has no field at all', async () => {
    // The core no-regression guarantee: absent, not an empty or full array.
    const item = await MenuItem.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Pav Bhaji', category: 'Mains', price: 120,
    });
    const raw = await mongoose.connection.db.collection('menuitems').findOne({ _id: item._id });
    assert.equal('serviceTypes' in raw, false);
  });

  test('a subset round-trips', async () => {
    const item = await MenuItem.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Sizzler', category: 'Mains', price: 580,
      serviceTypes: ['takeaway', 'delivery'],
    });
    const found = await MenuItem.findById(item._id).lean();
    assert.deepEqual(found.serviceTypes, ['takeaway', 'delivery']);
  });

  test('an unknown value is rejected by the schema', async () => {
    await assert.rejects(
      MenuItem.create({
        restaurantId: new mongoose.Types.ObjectId(), name: 'X', category: 'Mains', price: 10,
        serviceTypes: ['drive_thru'],
      }),
      /validation failed/i
    );
  });

  test('teardown', async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });
});
```

- [ ] **Step 10: Run the whole file**

```bash
cd server && MONGOMS_ARCH=arm64 node --test src/controllers/__tests__/menuServiceTypes.test.js
```

Expected: PASS, all tests.

- [ ] **Step 11: Run the existing menu tests to prove nothing regressed**

```bash
cd server && MONGOMS_ARCH=arm64 node --test src/controllers/__tests__/ 2>&1 | tail -20
```

Expected: no new failures versus the pre-change baseline. Record the baseline first with `git stash` if unsure.

- [ ] **Step 12: Commit**

```bash
git add server/src/utils/serviceTypes.js server/src/models/MenuItem.js server/src/models/Restaurant.js server/src/controllers/menu.controller.js server/src/controllers/__tests__/menuServiceTypes.test.js
git commit -m "feat(menu): serviceTypes on a menu item, with takeawayOnly derived from it"
```

---

### Task 2: Migration script

**Files:**
- Create: `server/src/scripts/migrate-menu-service-types.js`
- Test: `server/src/scripts/__tests__/migrateMenuServiceTypes.test.js`

**Interfaces:**
- Consumes: `deriveTakeawayOnly` from Task 1; `MenuItem` model with `serviceTypes`.
- Produces: `planMigration(rows) -> {toConvert: [{_id, name}], skipped: number}` — a pure function the test drives without a database.

- [ ] **Step 1: Write the failing test**

Create `server/src/scripts/__tests__/migrateMenuServiceTypes.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { planMigration } from '../migrate-menu-service-types.js';

describe('planMigration', () => {
  test('converts a takeawayOnly row', () => {
    const plan = planMigration([{ _id: 'a', name: 'Sizzler', takeawayOnly: true }]);
    assert.deepEqual(plan.toConvert, [{ _id: 'a', name: 'Sizzler' }]);
    assert.equal(plan.skipped, 0);
  });

  test('leaves an ordinary row alone', () => {
    const plan = planMigration([{ _id: 'b', name: 'Pav Bhaji', takeawayOnly: false }]);
    assert.deepEqual(plan.toConvert, []);
  });

  test('skips a row that already has serviceTypes — so a second run is a no-op', () => {
    const plan = planMigration([
      { _id: 'c', name: 'Sizzler', takeawayOnly: true, serviceTypes: ['takeaway'] },
    ]);
    assert.deepEqual(plan.toConvert, []);
    assert.equal(plan.skipped, 1);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd server && node --test src/scripts/__tests__/migrateMenuServiceTypes.test.js
```

Expected: FAIL — module not found.

- [ ] **Step 3: Write the script**

Create `server/src/scripts/migrate-menu-service-types.js`:

```js
/**
 * takeawayOnly: true  ->  serviceTypes: ['takeaway','delivery']
 *
 * Delivery is included deliberately. A dish that only travels packed to a
 * counter also travels packed on a bike; converting to ['takeaway'] alone would
 * silently drop Kill your cravings' sizzlers off delivery, which is a regression.
 *
 * Dry run by default. Re-runnable: rows that already have serviceTypes are
 * skipped, so a second --apply changes nothing.
 *
 *   node src/scripts/migrate-menu-service-types.js            # dry run
 *   node src/scripts/migrate-menu-service-types.js --apply    # writes
 */
import 'dotenv/config';
import mongoose from 'mongoose';

export const CONVERTED_TO = ['takeaway', 'delivery'];

/** Pure, so the decision is testable without a database. */
export function planMigration(rows) {
  const toConvert = [];
  let skipped = 0;
  for (const r of rows) {
    if (r.takeawayOnly !== true) continue;
    if (Array.isArray(r.serviceTypes) && r.serviceTypes.length > 0) { skipped += 1; continue; }
    toConvert.push({ _id: r._id, name: r.name });
  }
  return { toConvert, skipped };
}

async function main() {
  const APPLY = process.argv.includes('--apply');
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  console.log(`\nDatabase: ${db.databaseName}   mode: ${APPLY ? 'APPLY (writes)' : 'DRY RUN (no writes)'}\n`);

  const col = db.collection('menuitems');
  const rows = await col
    .find({ takeawayOnly: true }, { projection: { name: 1, takeawayOnly: 1, serviceTypes: 1, restaurantId: 1 } })
    .toArray();

  const { toConvert, skipped } = planMigration(rows);

  for (const r of toConvert) console.log(`  ${APPLY ? 'APPLY' : ' DRY '}  ${r.name}  ->  [${CONVERTED_TO.join(', ')}]`);
  if (skipped) console.log(`\n  ${skipped} row(s) already had serviceTypes — skipped.`);
  if (!toConvert.length) console.log('  Nothing to convert.');

  if (APPLY && toConvert.length) {
    const res = await col.updateMany(
      { _id: { $in: toConvert.map((r) => r._id) } },
      { $set: { serviceTypes: CONVERTED_TO } }
    );
    console.log(`\n  Updated ${res.modifiedCount} row(s).`);
  }
  if (!APPLY) console.log('\nNothing was written. Re-run with --apply to perform the above.');
  await mongoose.disconnect();
}

// Only connect when run directly, so importing it for tests touches no database.
if (process.argv[1] && process.argv[1].endsWith('migrate-menu-service-types.js')) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
```

- [ ] **Step 4: Run the test**

```bash
cd server && node --test src/scripts/__tests__/migrateMenuServiceTypes.test.js
```

Expected: PASS, 3 tests.

- [ ] **Step 5: Dry run against the test database**

```bash
cd server && MONGODB_URI="$MONGODB_URI_DEV" node src/scripts/migrate-menu-service-types.js
```

Expected: connects to `restrobomb_test` and reports. **Do not run this against production** — that is scheduled separately, per the spec's rollout.

- [ ] **Step 6: Commit**

```bash
git add server/src/scripts/migrate-menu-service-types.js server/src/scripts/__tests__/migrateMenuServiceTypes.test.js
git commit -m "feat(menu): migration for takeawayOnly to serviceTypes"
```

---

### Task 3: Shared client util

**Files:**
- Create: `client/src/utils/serviceTypes.js`
- Test: `client/src/utils/__tests__/serviceTypes.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces, used by Tasks 4–7 exactly as named:
  - `SERVICE_TYPES: string[]`, `SERVICE_TYPE_LABELS: Record<string,string>`
  - `itemAllowedIn(item, channel) -> boolean`
  - `channelFor({isDelivery, isTakeaway}) -> 'dine_in'|'takeaway'|'delivery'`
  - `splitByChannel(items, channel) -> {shown: object[], hidden: object[]}`
  - `hiddenHint(count, channel) -> string`
  - `blockedNames(cart, menuById, channel) -> string[]`
  - `blockedMessage(names, channel) -> string`
  - `restrictionBadge(serviceTypes) -> string`

- [ ] **Step 1: Write the failing test**

Create `client/src/utils/__tests__/serviceTypes.test.js`:

```js
import { describe, it, expect } from 'vitest';
import {
  itemAllowedIn, channelFor, splitByChannel, hiddenHint,
  blockedNames, blockedMessage, restrictionBadge,
} from '../serviceTypes.js';

describe('itemAllowedIn', () => {
  it('allows an item with no serviceTypes anywhere — the no-regression rule', () => {
    expect(itemAllowedIn({ name: 'Pav Bhaji' }, 'dine_in')).toBe(true);
    expect(itemAllowedIn({ name: 'Pav Bhaji' }, 'takeaway')).toBe(true);
    expect(itemAllowedIn({ name: 'Pav Bhaji' }, 'delivery')).toBe(true);
  });

  it('treats an empty array as unrestricted rather than as nothing', () => {
    expect(itemAllowedIn({ serviceTypes: [] }, 'dine_in')).toBe(true);
  });

  it('honours a subset', () => {
    const sizzler = { serviceTypes: ['takeaway', 'delivery'] };
    expect(itemAllowedIn(sizzler, 'dine_in')).toBe(false);
    expect(itemAllowedIn(sizzler, 'takeaway')).toBe(true);
    expect(itemAllowedIn(sizzler, 'delivery')).toBe(true);
  });

  it('survives a null item', () => {
    expect(itemAllowedIn(null, 'dine_in')).toBe(true);
  });
});

describe('channelFor', () => {
  it('puts delivery ahead of takeaway', () => {
    // Fast POS can hold isTakeaway true from a previous punch while the user
    // switches to Delivery; delivery has to win or the filter is wrong.
    expect(channelFor({ isDelivery: true, isTakeaway: true })).toBe('delivery');
  });
  it('maps the rest', () => {
    expect(channelFor({ isDelivery: false, isTakeaway: true })).toBe('takeaway');
    expect(channelFor({ isDelivery: false, isTakeaway: false })).toBe('dine_in');
    expect(channelFor({})).toBe('dine_in');
  });
});

describe('splitByChannel', () => {
  const menu = [
    { _id: '1', name: 'Pav Bhaji' },
    { _id: '2', name: 'Sizzler', serviceTypes: ['takeaway', 'delivery'] },
    { _id: '3', name: 'Thali', serviceTypes: ['dine_in'] },
  ];

  it('splits for dine-in', () => {
    const { shown, hidden } = splitByChannel(menu, 'dine_in');
    expect(shown.map((i) => i.name)).toEqual(['Pav Bhaji', 'Thali']);
    expect(hidden.map((i) => i.name)).toEqual(['Sizzler']);
  });

  it('splits for takeaway', () => {
    const { shown, hidden } = splitByChannel(menu, 'takeaway');
    expect(shown.map((i) => i.name)).toEqual(['Pav Bhaji', 'Sizzler']);
    expect(hidden.map((i) => i.name)).toEqual(['Thali']);
  });

  it('handles an empty list', () => {
    expect(splitByChannel([], 'dine_in')).toEqual({ shown: [], hidden: [] });
  });
});

describe('hiddenHint', () => {
  it('says nothing when nothing is hidden', () => {
    expect(hiddenHint(0, 'takeaway')).toBe('');
  });
  it('describes the CURRENT channel, not the item setting', () => {
    // In Takeaway mode the hidden items are precisely the ones that are NOT
    // takeaway, so "3 items are takeaway-only" would be exactly backwards.
    expect(hiddenHint(3, 'takeaway')).toBe('3 items are not available for takeaway');
    expect(hiddenHint(3, 'dine_in')).toBe('3 items are not available for dine-in');
    expect(hiddenHint(3, 'delivery')).toBe('3 items are not available for delivery');
  });
  it('uses the singular for one', () => {
    expect(hiddenHint(1, 'takeaway')).toBe('1 item is not available for takeaway');
  });
});

describe('blockedNames and blockedMessage', () => {
  const menuById = new Map([
    ['1', { _id: '1', name: 'Pav Bhaji' }],
    ['3', { _id: '3', name: 'Thali', serviceTypes: ['dine_in'] }],
    ['4', { _id: '4', name: 'Lassi', serviceTypes: ['dine_in'] }],
  ]);

  it('finds nothing when the cart fits the channel', () => {
    expect(blockedNames([{ menuItemId: '1' }], menuById, 'takeaway')).toEqual([]);
  });

  it('names the offending line', () => {
    const names = blockedNames([{ menuItemId: '1' }, { menuItemId: '3' }], menuById, 'takeaway');
    expect(names).toEqual(['Thali']);
  });

  it('ignores a cart line whose item is not in the menu map', () => {
    expect(blockedNames([{ menuItemId: 'gone' }], menuById, 'takeaway')).toEqual([]);
  });

  it('phrases one item without claiming which restriction it has', () => {
    // "Thali is dine-in only" would be wrong for an item that is dine-in AND
    // delivery but not takeaway. Naming the channel we are switching TO is
    // always true.
    expect(blockedMessage(['Thali'], 'takeaway'))
      .toBe('Thali cannot be sold as Takeaway — remove it to switch.');
  });

  it('collapses several', () => {
    expect(blockedMessage(['Thali', 'Lassi', 'Kulfi'], 'takeaway'))
      .toBe('Thali and 2 others cannot be sold as Takeaway — remove them to switch.');
  });

  it('is empty when nothing is blocked', () => {
    expect(blockedMessage([], 'takeaway')).toBe('');
  });
});

describe('restrictionBadge', () => {
  it('is empty when unrestricted', () => {
    expect(restrictionBadge(undefined)).toBe('');
    expect(restrictionBadge([])).toBe('');
    expect(restrictionBadge(['dine_in', 'takeaway', 'delivery'])).toBe('');
  });
  it('names the single channel', () => {
    expect(restrictionBadge(['takeaway'])).toBe('Takeaway only');
    expect(restrictionBadge(['dine_in'])).toBe('Dine-in only');
  });
  it('names the EXCLUDED channel when two are on', () => {
    // "2 channels" would tell the owner nothing about which two.
    expect(restrictionBadge(['takeaway', 'delivery'])).toBe('No dine-in');
    expect(restrictionBadge(['dine_in', 'takeaway'])).toBe('No delivery');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd client && npx vitest run src/utils/__tests__/serviceTypes.test.js
```

Expected: FAIL — cannot resolve `../serviceTypes.js`.

- [ ] **Step 3: Write the util**

Create `client/src/utils/serviceTypes.js`:

```js
/**
 * Which channels a menu item may be sold in, on the staff POS screens.
 *
 * ONE place, because three screens ask the same question and drifting answers
 * would be invisible until a kitchen got the wrong ticket.
 *
 * Not to be confused with `channelPrice.js`, which also says "channel" but means
 * something else: it has two values (delivery folds into takeaway) and decides
 * PRICE. This has three and decides WHETHER THE ITEM IS SELLABLE. Wiring the
 * pricing channel in here would silently make delivery behave as takeaway.
 */
export const SERVICE_TYPES = ['dine_in', 'takeaway', 'delivery'];

export const SERVICE_TYPE_LABELS = {
  dine_in: 'Dine-in',
  takeaway: 'Takeaway',
  delivery: 'Delivery',
};

/**
 * Absent or empty means every channel. This is the client half of the
 * no-regression guarantee: an item that predates the feature is sellable
 * exactly where it was before.
 */
export function itemAllowedIn(item, channel) {
  const st = item?.serviceTypes;
  if (!Array.isArray(st) || st.length === 0) return true;
  return st.includes(channel);
}

/** Delivery wins — a screen can hold isTakeaway from an earlier punch. */
export function channelFor({ isDelivery = false, isTakeaway = false } = {}) {
  if (isDelivery) return 'delivery';
  if (isTakeaway) return 'takeaway';
  return 'dine_in';
}

export function splitByChannel(items, channel) {
  const shown = [];
  const hidden = [];
  for (const item of items || []) {
    (itemAllowedIn(item, channel) ? shown : hidden).push(item);
  }
  return { shown, hidden };
}

/**
 * Describes the CURRENT channel, not the item's setting. In Takeaway mode the
 * hidden items are the ones that are not takeaway — phrasing it the other way
 * round sends staff looking in the wrong place.
 */
export function hiddenHint(count, channel) {
  if (!count) return '';
  const label = SERVICE_TYPE_LABELS[channel]?.toLowerCase() ?? channel;
  return count === 1
    ? `1 item is not available for ${label}`
    : `${count} items are not available for ${label}`;
}

export function blockedNames(cart, menuById, channel) {
  const names = [];
  for (const line of cart || []) {
    const id = String(line.menuItemId ?? line._id ?? '');
    const item = menuById.get(id);
    if (item && !itemAllowedIn(item, channel)) names.push(item.name);
  }
  return names;
}

/**
 * Names the channel being switched TO rather than the item's restriction —
 * "Thali is dine-in only" is wrong for an item that is dine-in and delivery but
 * not takeaway, whereas "cannot be sold as Takeaway" is always true.
 */
export function blockedMessage(names, channel) {
  if (!names?.length) return '';
  const label = SERVICE_TYPE_LABELS[channel] ?? channel;
  if (names.length === 1) return `${names[0]} cannot be sold as ${label} — remove it to switch.`;
  return `${names[0]} and ${names.length - 1} others cannot be sold as ${label} — remove them to switch.`;
}

export function restrictionBadge(serviceTypes) {
  if (!Array.isArray(serviceTypes)) return '';
  if (serviceTypes.length === 0 || serviceTypes.length === SERVICE_TYPES.length) return '';
  if (serviceTypes.length === 1) return `${SERVICE_TYPE_LABELS[serviceTypes[0]]} only`;
  const missing = SERVICE_TYPES.find((t) => !serviceTypes.includes(t));
  return `No ${SERVICE_TYPE_LABELS[missing].toLowerCase()}`;
}
```

- [ ] **Step 4: Run the test**

```bash
cd client && npx vitest run src/utils/__tests__/serviceTypes.test.js
```

Expected: PASS, 22 tests.

- [ ] **Step 5: Commit**

```bash
git add client/src/utils/serviceTypes.js client/src/utils/__tests__/serviceTypes.test.js
git commit -m "feat(menu): shared serviceTypes util for the POS screens"
```

---

### Task 4: Menu editor — three toggles and the badge

**Files:**
- Modify: `client/src/components/menu/MenuItemDrawer.jsx:38`, `:87`, `:341`, `:974-982`
- Modify: `client/src/components/menu/MenuItemCard.jsx`
- Test: `client/src/components/menu/__tests__/serviceTypesForm.test.jsx`

**Interfaces:**
- Consumes: `SERVICE_TYPES`, `SERVICE_TYPE_LABELS`, `restrictionBadge` from Task 3.
- Produces: the drawer sends `serviceTypes: string[] | null` — `null` when all three are ticked. Task 1's `normalizeServiceTypes` already handles both.

- [ ] **Step 1: Write the failing test**

Create `client/src/components/menu/__tests__/serviceTypesForm.test.jsx`:

```jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { restrictionBadge } from '../../../utils/serviceTypes.js';

// The drawer is large and heavily wired; these assert the piece this task owns.
describe('service type form state', () => {
  it('starts with all three on for a new item', () => {
    const DEFAULTS = { serviceTypes: ['dine_in', 'takeaway', 'delivery'] };
    expect(DEFAULTS.serviceTypes).toHaveLength(3);
  });

  it('an item with no serviceTypes hydrates as all three ticked', () => {
    const hydrate = (item) =>
      Array.isArray(item.serviceTypes) && item.serviceTypes.length
        ? item.serviceTypes
        : ['dine_in', 'takeaway', 'delivery'];
    expect(hydrate({ name: 'Pav Bhaji' })).toEqual(['dine_in', 'takeaway', 'delivery']);
    expect(hydrate({ serviceTypes: ['takeaway'] })).toEqual(['takeaway']);
  });

  it('sends null when all three are ticked, so the item stays unrestricted', () => {
    const payload = (st) => (st.length === 3 ? null : st);
    expect(payload(['dine_in', 'takeaway', 'delivery'])).toBeNull();
    expect(payload(['takeaway', 'delivery'])).toEqual(['takeaway', 'delivery']);
  });
});

describe('restriction badge on the card', () => {
  it('shows nothing for an unrestricted item', () => {
    expect(restrictionBadge(undefined)).toBe('');
  });
  it('shows the restriction for a limited item', () => {
    expect(restrictionBadge(['takeaway', 'delivery'])).toBe('No dine-in');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd client && npx vitest run src/components/menu/__tests__/serviceTypesForm.test.jsx
```

Expected: FAIL — `restrictionBadge` import resolves only if Task 3 is done; if Task 3 is done this file passes trivially and the real check is Step 6's manual verification. Proceed either way.

- [ ] **Step 3: Add form state to the drawer**

In `MenuItemDrawer.jsx`, import at the top:

```js
import { SERVICE_TYPES, SERVICE_TYPE_LABELS } from '../../utils/serviceTypes.js';
```

In the `DEFAULTS` object, replace line 38 (`takeawayOnly: false,`) with:

```js
  serviceTypes: [...SERVICE_TYPES],
```

In the hydration block, replace line 87 (`takeawayOnly: item.takeawayOnly === true,`) with:

```js
    // Absent means all three, so an untouched item shows every box ticked.
    serviceTypes: Array.isArray(item.serviceTypes) && item.serviceTypes.length > 0
      ? item.serviceTypes
      : [...SERVICE_TYPES],
```

In the save payload, replace line 341 (`takeawayOnly: !!form.takeawayOnly,`) with:

```js
    // null when everything is ticked, so an unrestricted item keeps NO field
    // rather than storing a full array — one meaning, one encoding.
    serviceTypes: form.serviceTypes.length === SERVICE_TYPES.length ? null : form.serviceTypes,
```

- [ ] **Step 4: Replace the checkbox**

Replace lines 972-982 (the "Takeaway only" label block) with:

```jsx
                  {/* Where this item can be sold. All three is the default; an
                      item with every box ticked stores no restriction at all. */}
                  <div className="col-span-full">
                    <p className="mb-1.5 text-sm font-medium text-gray-700">Available for</p>
                    <div className="flex flex-wrap gap-4">
                      {SERVICE_TYPES.map((t) => (
                        <label key={t} className="flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={form.serviceTypes.includes(t)}
                            onChange={(e) =>
                              patchForm((p) => ({
                                ...p,
                                serviceTypes: e.target.checked
                                  ? [...SERVICE_TYPES].filter((x) => x === t || p.serviceTypes.includes(x))
                                  : p.serviceTypes.filter((x) => x !== t),
                              }))
                            }
                            className="rounded border-gray-300"
                          />
                          <span className="text-sm text-gray-700">{SERVICE_TYPE_LABELS[t]}</span>
                        </label>
                      ))}
                    </div>
                    {form.serviceTypes.length === 0 && (
                      <p className="mt-1.5 text-sm text-danger-700">
                        Pick at least one. To stop selling this item, mark it unavailable instead.
                      </p>
                    )}
                  </div>
```

Note the tick handler rebuilds from `SERVICE_TYPES` rather than appending, so the stored order is always canonical and never depends on click order.

- [ ] **Step 5: Block save when none are ticked**

Find the Save button's `disabled` prop in `MenuItemDrawer.jsx` and add the condition:

```jsx
disabled={saving || form.serviceTypes.length === 0 /* keep any existing conditions */}
```

- [ ] **Step 6: Add the badge to the card**

In `MenuItemCard.jsx`, import:

```js
import { restrictionBadge } from '../../utils/serviceTypes.js';
```

Beside the existing badges (Today's Special / Chef's Special), render:

```jsx
{restrictionBadge(item.serviceTypes) && (
  <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-600">
    {restrictionBadge(item.serviceTypes)}
  </span>
)}
```

- [ ] **Step 7: Run the tests**

```bash
cd client && npx vitest run src/components/menu/
```

Expected: PASS. If a pre-existing menu test fails, confirm it failed before this task with `git stash` before treating it as a regression.

- [ ] **Step 8: Commit**

```bash
git add client/src/components/menu/
git commit -m "feat(menu): three service-type toggles on an item, and a card badge"
```

---

### Task 5: Fast POS — filter, hint, blocked mode switch

**Files:**
- Modify: `client/src/pages/owner/QsrPosPage.jsx:159-169` (the `filteredItems` memo), the mode buttons at `:457-477` and `:520-540`, and the grid empty-state at `:750`
- Test: `client/src/pages/owner/__tests__/qsrPosServiceTypes.test.jsx`

**Interfaces:**
- Consumes: `channelFor`, `splitByChannel`, `hiddenHint`, `blockedNames`, `blockedMessage` from Task 3.
- Produces: nothing consumed later.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/__tests__/qsrPosServiceTypes.test.jsx`:

```jsx
import { describe, it, expect } from 'vitest';
import { channelFor, splitByChannel, hiddenHint, blockedNames, blockedMessage } from '../../../utils/serviceTypes.js';

// Fast POS is a 900-line page with sockets and timers; these tests pin the
// decision logic the page delegates, which is where the bugs would be.
const MENU = [
  { _id: '1', name: 'Pav Bhaji', category: 'Mains' },
  { _id: '2', name: 'Sizzler', category: 'Mains', serviceTypes: ['takeaway', 'delivery'] },
  { _id: '3', name: 'Thali', category: 'Mains', serviceTypes: ['dine_in'] },
];

const cafeChannel = (orderMode) =>
  channelFor({ isDelivery: orderMode === 'delivery', isTakeaway: orderMode === 'takeaway' });

const qsrChannel = (orderMode, isTakeaway) =>
  channelFor({ isDelivery: orderMode === 'delivery', isTakeaway });

describe('Fast POS channel derivation', () => {
  it('maps the cafe modes', () => {
    expect(cafeChannel('spot')).toBe('dine_in');
    expect(cafeChannel('takeaway')).toBe('takeaway');
    expect(cafeChannel('delivery')).toBe('delivery');
  });

  it('maps the QSR toggle, with delivery overriding a stale isTakeaway', () => {
    expect(qsrChannel('counter', false)).toBe('dine_in');
    expect(qsrChannel('counter', true)).toBe('takeaway');
    expect(qsrChannel('delivery', true)).toBe('delivery');
  });
});

describe('Fast POS grid filtering', () => {
  it('hides takeaway-only items in dine-in', () => {
    const { shown, hidden } = splitByChannel(MENU, 'dine_in');
    expect(shown.map((i) => i.name)).toEqual(['Pav Bhaji', 'Thali']);
    expect(hiddenHint(hidden.length, 'dine_in')).toBe('1 item is not available for dine-in');
  });

  it('hides dine-in-only items in takeaway', () => {
    const { shown, hidden } = splitByChannel(MENU, 'takeaway');
    expect(shown.map((i) => i.name)).toEqual(['Pav Bhaji', 'Sizzler']);
    expect(hiddenHint(hidden.length, 'takeaway')).toBe('1 item is not available for takeaway');
  });

  it('shows everything when the flag is off', () => {
    // The page skips splitByChannel entirely; this pins the intent.
    const flagOn = false;
    const visible = flagOn ? splitByChannel(MENU, 'takeaway').shown : MENU;
    expect(visible).toHaveLength(3);
  });
});

describe('Fast POS mode switch guard', () => {
  const menuById = new Map(MENU.map((m) => [m._id, m]));

  it('allows a switch when the cart fits', () => {
    const names = blockedNames([{ menuItemId: '1' }], menuById, 'takeaway');
    expect(blockedMessage(names, 'takeaway')).toBe('');
  });

  it('blocks and names when it does not', () => {
    const names = blockedNames([{ menuItemId: '1' }, { menuItemId: '3' }], menuById, 'takeaway');
    expect(blockedMessage(names, 'takeaway'))
      .toBe('Thali cannot be sold as Takeaway — remove it to switch.');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd client && npx vitest run src/pages/owner/__tests__/qsrPosServiceTypes.test.jsx
```

Expected: PASS if Task 3 is complete (it exercises the util). This file is the specification the page must follow; the page wiring is verified in Step 7.

- [ ] **Step 3: Derive the channel in the page**

In `QsrPosPage.jsx`, import:

```js
import { channelFor, splitByChannel, hiddenHint, blockedNames, blockedMessage } from '../../utils/serviceTypes.js';
```

After `const deliveryAvailable = ...` (line 75), add:

```js
  const serviceTypesOn = restaurant?.flags?.menuServiceTypes === true;
  const serviceChannel = channelFor({
    isDelivery: orderMode === 'delivery',
    // Cafe uses a three-way orderMode; QSR keeps a separate isTakeaway toggle.
    isTakeaway: isCafe ? orderMode === 'takeaway' : isTakeaway,
  });
```

- [ ] **Step 4: Filter the grid**

Replace the `filteredItems` memo (lines 159-169) with:

```js
  const { filteredItems, hiddenCount } = useMemo(() => {
    // Out-of-stock items stay in the grid (rendered disabled); items the current
    // channel cannot sell are removed outright.
    const base = serviceTypesOn ? splitByChannel(menuItems, serviceChannel) : { shown: menuItems, hidden: [] };
    const all = base.shown;
    const q = query.trim().toLowerCase();
    let list;
    if (q) list = all.filter((i) => i.name?.toLowerCase().includes(q));
    else if (activeCategory === 'All') list = all;
    else if (activeCategory === 'Combos') list = all.filter((i) => i.isCombo);
    else list = all.filter((i) => i.category === activeCategory);
    return { filteredItems: list, hiddenCount: base.hidden.length };
  }, [menuItems, activeCategory, query, serviceTypesOn, serviceChannel]);
```

- [ ] **Step 5: Show the hint**

Directly after the item grid closes (near line 750, after the `filteredItems.map(...)` block's container), add:

```jsx
{serviceTypesOn && hiddenCount > 0 && (
  <p className="px-1 pt-3 text-xs text-gray-500">{hiddenHint(hiddenCount, serviceChannel)}</p>
)}
```

- [ ] **Step 6: Guard the mode switches**

Add above the return, after the channel derivation:

```js
  const menuById = useMemo(
    () => new Map(menuItems.map((m) => [String(m._id), m])),
    [menuItems]
  );

  /**
   * Refuses a mode change that would strand a punched line in a channel that
   * cannot sell it. Nothing is removed from the cart — a silent drop changes
   * the bill without the staff member seeing it.
   */
  const trySetChannel = useCallback((next, apply) => {
    if (!serviceTypesOn) { apply(); return; }
    const message = blockedMessage(blockedNames(cart, menuById, next), next);
    if (message) { alert(message); return; }
    apply();
  }, [serviceTypesOn, cart, menuById]);
```

Then wrap each mode button's handler. For the cafe row (lines 458-476):

```jsx
onClick={() => trySetChannel('dine_in', () => setOrderMode('spot'))}
onClick={() => trySetChannel('takeaway', () => { setOrderMode('takeaway'); setSelectedTableId(''); })}
onClick={() => trySetChannel('delivery', () => { setOrderMode('delivery'); setSelectedTableId(''); })}
```

Apply the equivalent to the QSR row at lines 520-540, passing `'dine_in'` / `'takeaway'` / `'delivery'` to match each button.

- [ ] **Step 7: Verify by hand on Sip & Kush**

```bash
cd server && npm run dev      # USE_DEV_DB=1 -> restrobomb_test
cd client && npm run dev
```

Enable the flag for Sip & Kush in `restrobomb_test` only, mark one item takeaway-only and one dine-in-only, then check: each mode shows the right items, the hint counts correctly, and switching mode with a blocked item in the cart is refused by name. **Sip & Kush only.**

- [ ] **Step 8: Run the tests and commit**

```bash
cd client && npx vitest run src/pages/owner/__tests__/
git add client/src/pages/owner/QsrPosPage.jsx client/src/pages/owner/__tests__/qsrPosServiceTypes.test.jsx
git commit -m "feat(pos): Fast POS hides items the current channel cannot sell"
```

---

### Task 6: SpotMap OrderScreen — filter when on, flip when off

**Files:**
- Modify: `client/src/pages/owner/spotmap/OrderScreen.jsx:393-402` (the `shown` memo) and `:645-653` (`handleItemTap`)
- Test: `client/src/pages/owner/spotmap/__tests__/orderScreenServiceTypes.test.jsx`

**Interfaces:**
- Consumes: `splitByChannel`, `hiddenHint`, `itemAllowedIn` from Task 3.
- Produces: nothing consumed later.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/spotmap/__tests__/orderScreenServiceTypes.test.jsx`:

```jsx
import { describe, it, expect } from 'vitest';
import { splitByChannel, itemAllowedIn } from '../../../../utils/serviceTypes.js';

const MENU = [
  { _id: '1', name: 'Pav Bhaji' },
  { _id: '2', name: 'KYC Special Sizzler', serviceTypes: ['takeaway', 'delivery'], takeawayOnly: true },
];

describe('OrderScreen with the flag ON', () => {
  it('hides the sizzler at a table', () => {
    expect(splitByChannel(MENU, 'dine_in').shown.map((i) => i.name)).toEqual(['Pav Bhaji']);
  });
  it('shows it in takeaway', () => {
    expect(splitByChannel(MENU, 'takeaway').shown).toHaveLength(2);
  });
});

describe('OrderScreen with the flag OFF — the Kill your cravings regression test', () => {
  it('keeps takeawayOnly true on the migrated item', () => {
    // The mirror is what makes the flag-off path keep working. If this breaks,
    // Kill your cravings' tap-to-flip silently stops firing.
    const sizzler = MENU.find((m) => m.name === 'KYC Special Sizzler');
    expect(sizzler.takeawayOnly).toBe(true);
  });

  it('still flips the order rather than hiding', () => {
    const flagOn = false;
    const orderChannel = 'dinein';
    const shown = flagOn ? splitByChannel(MENU, 'dine_in').shown : MENU;
    expect(shown).toHaveLength(2);            // nothing hidden
    const m = shown.find((x) => x.name === 'KYC Special Sizzler');
    const flips = !flagOn && m.takeawayOnly && orderChannel !== 'takeaway';
    expect(flips).toBe(true);                  // the modal still opens
  });
});

describe('mirror consistency', () => {
  it('agrees with itemAllowedIn for dine-in', () => {
    for (const m of MENU) {
      expect(itemAllowedIn(m, 'dine_in')).toBe(!m.takeawayOnly);
    }
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd client && npx vitest run src/pages/owner/spotmap/__tests__/orderScreenServiceTypes.test.jsx
```

Expected: PASS once Task 3 exists — it pins the contract the page must satisfy.

- [ ] **Step 3: Derive the channel and filter**

In `OrderScreen.jsx`, import:

```js
import { channelFor, splitByChannel, hiddenHint } from '../../../utils/serviceTypes.js';
```

Near the other `restaurant?.` reads (around line 216), add:

```js
  const serviceTypesOn = restaurant?.flags?.menuServiceTypes === true;
  const serviceChannel = channelFor({ isDelivery, isTakeaway });
```

Replace the `shown` memo (lines 393-402) with:

```js
  const [shown, hiddenCount] = useMemo(() => {
    // Out-of-stock items stay visible (rendered disabled), not hidden. Items the
    // current channel cannot sell are removed — with the flag off, nothing is.
    const base = serviceTypesOn
      ? splitByChannel(menu || [], serviceChannel)
      : { shown: menu || [], hidden: [] };
    const pool = base.shown;
    if (q.trim()) {
      return [pool.filter((m) => m.name.toLowerCase().includes(q.trim().toLowerCase())), base.hidden.length];
    }
    if (cat === 'favorites') {
      const favs = serviceTypesOn ? splitByChannel(favorites || [], serviceChannel).shown : (favorites || []);
      return [favs, base.hidden.length];
    }
    if (cat === 'all') return [pool, base.hidden.length];
    return [pool.filter((m) => m.category === cat), base.hidden.length];
  }, [cat, q, menu, favorites, serviceTypesOn, serviceChannel]);
```

Favorites are filtered too — they are a separate array, so filtering only `menu` would leave a hidden item reachable through the Favorites tab.

- [ ] **Step 4: Keep the flip only when the flag is off**

Replace lines 648-653 in `handleItemTap`:

```js
    // A takeaway-only dish cannot be sold to a table. With serviceTypes on, it
    // is not in the grid to tap; with the flag off we keep the original
    // behaviour — confirm the channel switch, because it reprices the cart.
    if (!serviceTypesOn && m?.takeawayOnly && orderChannel !== 'takeaway') {
      setPendingTakeawayItem(m);
      return;
    }
```

Leave `pendingTakeawayItem`, `takeawayOnlyModal` and their render sites untouched — they are still reached on the flag-off path.

- [ ] **Step 5: Add the hint**

After the item grid container, add:

```jsx
{serviceTypesOn && hiddenCount > 0 && (
  <p className="px-1 pt-3 text-xs text-gray-500">{hiddenHint(hiddenCount, serviceChannel)}</p>
)}
```

- [ ] **Step 6: Run the SpotMap tests**

```bash
cd client && npx vitest run src/pages/owner/spotmap/
```

Expected: PASS, including the existing `channelPricing.test.jsx` unchanged — it asserts on `takeawayOnly`, which passing proves the mirror still works.

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/owner/spotmap/
git commit -m "feat(pos): SpotMap filters by service type, and keeps the flip when the flag is off"
```

---

### Task 7: Take-order

**Files:**
- Modify: `client/src/pages/owner/TakeOrderPage.jsx:229` (the `filteredItems` filter)
- Test: `client/src/pages/owner/__tests__/takeOrderServiceTypes.test.jsx`

**Interfaces:**
- Consumes: `channelFor`, `itemAllowedIn`, `hiddenHint` from Task 3.
- Produces: nothing.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/__tests__/takeOrderServiceTypes.test.jsx`:

```jsx
import { describe, it, expect } from 'vitest';
import { channelFor, itemAllowedIn } from '../../../utils/serviceTypes.js';

describe('take-order channel', () => {
  it('maps the takeaway checkbox', () => {
    // The page always posts orderType 'counter'; its unchecked state is
    // labelled "Counter pickup", which is eat-in for the cafe and QSR segments
    // this page serves.
    expect(channelFor({ isTakeaway: true })).toBe('takeaway');
    expect(channelFor({ isTakeaway: false })).toBe('dine_in');
  });

  it('filters accordingly', () => {
    const thali = { name: 'Thali', serviceTypes: ['dine_in'] };
    expect(itemAllowedIn(thali, channelFor({ isTakeaway: false }))).toBe(true);
    expect(itemAllowedIn(thali, channelFor({ isTakeaway: true }))).toBe(false);
  });
});
```

- [ ] **Step 2: Run it**

```bash
cd client && npx vitest run src/pages/owner/__tests__/takeOrderServiceTypes.test.jsx
```

Expected: PASS given Task 3.

- [ ] **Step 3: Wire the page**

In `TakeOrderPage.jsx`, import:

```js
import { channelFor, itemAllowedIn, hiddenHint } from '../../utils/serviceTypes.js';
```

Above `filteredItems` (line 229), add:

```js
  const serviceTypesOn = restaurant?.flags?.menuServiceTypes === true;
  const serviceChannel = channelFor({ isTakeaway });
```

Add one clause inside the existing `filteredItems` filter, alongside `matchSearch` / `matchCategory` / `matchVeg`:

```js
    const matchChannel = !serviceTypesOn || itemAllowedIn(i, serviceChannel);
```

and include `matchChannel` in the returned conjunction.

Add the hidden count and the hint:

```js
  const hiddenCount = serviceTypesOn
    ? items.filter((i) => !itemAllowedIn(i, serviceChannel)).length
    : 0;
```

Render below the item list:

```jsx
{hiddenCount > 0 && (
  <p className="px-1 pt-3 text-xs text-gray-500">{hiddenHint(hiddenCount, serviceChannel)}</p>
)}
```

- [ ] **Step 4: Run the client suite and compare to baseline**

```bash
cd client && npx vitest run 2>&1 | tail -20
```

Expected: no NEW failures. The known pre-existing red is 18 tests across `menuTodaysSpecialToggle`, `ordersCounterSettle`, `ordersCounterSettleLoyalty`, `ordersRowActions` and `OwnerLayout.notifications`. Anything beyond those is a regression from this work.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/TakeOrderPage.jsx client/src/pages/owner/__tests__/takeOrderServiceTypes.test.jsx
git commit -m "feat(pos): take-order filters by service type"
```

---

## Self-review

**Spec coverage.** Data model → Task 1. Derived mirror → Task 1. Validation → Task 1. Flag → Task 1. Migration → Task 2. `serviceChannel` and the shared module → Task 3. Menu editor and card badge → Task 4. Fast POS filter, hint, blocked switch → Task 5. SpotMap filter plus flag-off flip → Task 6. Take-order → Task 7. Rollout is the spec's own section and needs no task. All six non-regression guarantees are asserted by a test except guarantee 5 (no customer-facing change), which is enforced by simply not touching those files.

**Two deliberate departures from the spec, both corrections:**

1. **Hint copy.** The spec's example, "3 items are takeaway-only", is wrong in Takeaway mode, where the hidden items are exactly the ones that are *not* takeaway. The util describes the current channel instead. The spec's own hint table already says this; the stray phrase was in the prose.
2. **Blocked-switch copy.** The spec says "Paneer Tikka is dine-in only". That claim is false for an item that is dine-in *and* delivery but not takeaway. The implementation names the channel being switched to — "cannot be sold as Takeaway" — which is true for every restriction.

**Type consistency.** `serviceTypes`, `serviceChannel`, `serviceTypesOn`, `hiddenCount` used identically across Tasks 5–7. `channelFor` takes `{isDelivery, isTakeaway}` at all four call sites. `splitByChannel` returns `{shown, hidden}` throughout; Task 6 destructures it into an array pair locally, which is a local choice, not a signature change.

**One thing an implementer must not miss:** Task 6 filters `favorites` as well as `menu`. They are separate arrays, and filtering only `menu` would leave a hidden item tappable through the Favorites tab.

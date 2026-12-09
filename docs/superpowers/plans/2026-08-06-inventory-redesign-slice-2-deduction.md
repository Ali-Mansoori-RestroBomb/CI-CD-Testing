# Inventory Redesign — Slice 2 (Deduction Correctness) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make stock deduction true for every sales channel — build a v2 deduction engine that reads `recipes_v2`, writes through `applyStockChange`, fires for aggregator orders and round-adds and reconcile alike, surfaces its own failures, and owns the sold-out flag alone.

**Architecture:** One entry point, `applyOrderStock(order, …)`, takes a whole order and collects every `recipes_v2` scope it touches (item, category, option, bill, order_type). A thin router dispatches to it or to the legacy path based on `Restaurant.flags.inventoryV2`, so no outlet's behaviour changes until it is deliberately cut over. Failures write an `InventoryAlert` instead of vanishing into `console.error`. A single `servable()` is shared by the engine and every read model, so the sold-out flag has exactly one owner.

**Tech Stack:** Node ≥20, ES modules, Mongoose 8, `node:test` + `mongodb-memory-server`.

**Spec:** `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md` §6
**Depends on:** Slice 1 (`docs/superpowers/plans/2026-08-06-inventory-redesign-slice-1-foundation.md`) — complete, 71/71 green
**Worktree:** `/Users/dashdub/Documents/SaaS/inventory-redesign` · branch `feat/inventory-redesign`

## Global Constraints

- **ES modules** (`"type": "module"`). `import`/`export`, never `require`.
- **No live outlet may change behaviour in this slice.** Every new path is gated on `Restaurant.flags.inventoryV2`, which is `false` everywhere. The legacy path must remain byte-identical in behaviour when the flag is off.
- **`applyStockChange` from `server/src/services/v2/stockLedger.service.js` is the only permitted writer of `Ingredient.stock`.** No `$set`/`$inc` on `stock` in production code.
- **The invariant:** `Ingredient.stock === Σ(StockLog.quantity)`. Assert it after every stock-mutating operation in every test.
- **The five ledger `type` names are frozen:** `purchase`, `consumption`, `waste`, `adjustment`, `production`. They are Stock Report column headings.
- **User-facing vocabulary does not change.** Any operator-visible string uses today's words.
- **No shortcut signatures.** Every deduction call site passes the full order line — `variantKey`, `variantLabel`, `selectedModifiers`, `comboSelections`. A helper that accepts only `{ menuItemId, quantity }` is how the legacy bugs happened; do not create one.
- **On this Mac:** prefix every test command with `MONGOMS_ARCH=arm64`, or `mongodb-memory-server` fails with `spawn Unknown system error -88`.
- **Add commits, never amend.** Never push to `origin/main`.

---

## Cutover preconditions for `flags.inventoryV2` — ONE IS STILL OPEN

**STOP. Precondition 4 below is not satisfied and cannot be satisfied in this slice.
No outlet may have `flags.inventoryV2` set until Slice 3 or 4 has shipped.** Nothing on
the v2 side can put stock *in*, so a cut-over outlet's `IngredientV2.stock` only ever
falls, and the number cannot be corrected through any screen the product exposes.

Four gates. Two of the three that previously blocked setting `flags.inventoryV2` are
closed; the third is enforced by the cutover script itself and requires a decision from
whoever runs it. The fourth was found by the whole-slice review and is the one that now
blocks. Kept as a record of what each was and what closed it, because anyone reviewing a
cutover needs to know these were checked rather than forgotten.

### Precondition 1 — something on the v2 side must own `isAvailable` — CLOSED

**Was:** Task 9 stopped the midnight cron force-setting `MenuItem.isAvailable` on v2
outlets, on the grounds that the rule engine owned the field for them. It did not:
`grep -rn "isAvailable" server/src/services/v2/ | grep -v test` returned nothing. The
cron had been the only writer, so on a cut-over outlet the flag would not have changed
owner — it would have stopped having one and frozen wherever it stood.

**Closed by:** `server/src/services/v2/recomputeAvailability.js`
(`recomputeAvailabilityV2`), called from `applyStockChange` in
`stockLedger.service.js` once the ledger and the stock cache have both committed.
Hanging it off the ledger rather than the order engine means every writer publishes —
a delivery and a stock count revive a dish just as a punch darkens it.

It mirrors the legacy contract rather than inventing a second one: manual-mode dishes
are skipped on the same rule, persistence sits behind the same auto-disable switches
(`flags.unifiedInventory` OR `settings.inventory.autoDisableOnZeroStock` — spec §6,
"Availability, stated once"), and the result is announced through the same debounced
`emitAvailabilityChange`, so the PWA, dashboard and KDS need no change. The maths is
`servableFromLines` from Task 2 — the same function every read model calls, not a copy.
A failure is logged, not propagated: the ledger is the source of truth and the flag is
derived from it.

Two guards worth knowing about at cutover time:
- It no-ops unless `flags.inventoryV2` is set. `migrate-inventory-v2.js` drives
  `applyStockChange` for opening balances against outlets whose flag is still **off**
  (by design — the migration refuses to run once it is on), so without the guard,
  migrating a trading outlet would have rewritten the menu it was selling from.
- It resolves `item` scope only. See "Known limits" below.

**And the legacy writer had to be stood down too — the whole-slice review found a third
one.** Tasks 6 and 9 covered the per-dish counter on the punch path, the midnight cron
and `menu.controller.resetAllStock`. Nobody covered legacy `recomputeAvailability` in
`stockMutator.service.js`, which every legacy inbound write path still reaches, because
the migration COPIES rather than deletes and a migrated outlet keeps its legacy `Recipe`
and `Ingredient` rows. It sits behind the *same* two auto-disable switches as the v2
writer, so on an outlet configured the way the CLI recommends (Precondition 3) both were
live on one field: a legacy **waste entry of one gram** put a dish back on the menu that
v2 has no stock for, and a legacy **stock take to zero** darkened a dish v2 can still
make. It now returns `{ affectedMenuItemIds: [], changes: [] }` for a v2 outlet, checked
at the persistence point where the restaurant document is read anyway — so it costs no
extra query, adds no new failure mode to a function reached from ~15 call sites, and is
the one line that could ever make the second writer visible. Its turn-ON twin,
`applyAutoAvailability`, sweeps the **v2** rules on a v2 outlet rather than becoming a
silent no-op; the turn-OFF twin `clearStockDisables` is correct on both engines
unchanged. `soldOutOwnership.test.js` (l)–(q) drive the real mutator against real
documents in both directions, so the suite's title — "sold-out has exactly one owner per
outlet" — is now true rather than aspirational.

### Precondition 2 — cutover must clear stale sold-out marks — CLOSED

**Was:** `set-inventory-v2-flag.js` set the flag and nothing else, so an outlet cut over
carrying a dish left at `isAvailable: false` / `unavailableReason: 'sold_out'` by its
last legacy service would keep that dish dark permanently.

**Closed by:** `setInventoryV2Flag(rid, true)` now also runs `clearStaleSoldOut`, which
revives `isAvailable: false` + `unavailableReason: 'sold_out'` across that outlet's menu
and reports the count as `clearedSoldOut`. It leaves alone both an explicit
`unavailableReason: 'manual'` and anything in `availabilityMode: 'manual'` — the same
hold the recompute itself refuses to override.

**Turning the flag OFF now does the same two steps in the other engine's terms.** It used
to do nothing but write the flag, on the reasoning that the midnight cron takes the field
back — which is false for the outlet shape that matters. The cron only refills dishes
carrying `stockTrackingEnabled` and a `dailyStock`, and a recipe-driven outlet has
neither, so a dish v2 had darkened stayed dark after a rollback with nobody left to
revive it. Since spec §10 offers "reversible by flag" as the mitigation for a bad
migration, that made the CLI's "Nothing on the menu was changed" a defect written down as
a guarantee. A rollback now clears v2's `sold_out` marks and re-derives from the legacy
recipes via legacy's own `applyAutoAvailability`. It is skipped entirely when the outlet
was not on v2 to begin with, so an `off` re-run cannot clear sold-outs the legacy
per-dish counter made this service.

**Clear, then re-derive.** The sweep on its own is only half a cutover: it cannot tell
yesterday's stale mark from a dish that genuinely has no ingredients, so it puts the
second kind back on sale and leaves it there — the incremental recompute only fires when
an ingredient moves, and nothing moves for a dish nobody can order. `setInventoryV2Flag`
therefore follows the sweep with `recomputeWholeMenuV2(rid)` (the v2 counterpart of
legacy's `applyAutoAvailability`, which legacy runs on exactly the same transition) and
reports the count as `recomputed`.

**The announcement is the half this script cannot deliver, and the plan used to claim it
could.** The sweep calls `emitAvailabilityChange` as legacy's `clearStockDisables` does,
but that resolves the server through `getIO()` and `setIO` is called from exactly one
place — `server.js`. Run the documented way (`npm run inventory-v2:flag`) there is no
socket server in the process, so **the emit is a no-op every single time**, and every PWA,
KDS and dashboard already open keeps rendering pre-cutover availability.

Decided: **say so, do not build it.** A CLI process has no clients attached to it — they
are attached to the API workers — so "make the CLI announce" means either standing up a
socket server nobody is connected to, or adding `@socket.io/redis-emitter` and a hard
Redis dependency to a script that today needs only `MONGODB_URI` (and Redis is optional
in this deployment, present only in cluster mode). Meanwhile the operator **already has
to restart the workers** for the 30s flag cache below, and a restart is a *stronger*
refresh than the event: it drops every socket, so every client reconnects and refetches
the menu. `setInventoryV2Flag` therefore returns `announced` — true only when there really
was a socket server — and the CLI prints the concrete remedy (`pm2 reload`) when there was
not, instead of implying an announcement went out. Pinned by `(w)`/`(x)` in
`set-inventory-v2-flag.test.js`.

Ordering that is load-bearing: `__clearFlagCache()` runs **between** the flag write and
the sweep. `recomputeAvailabilityV2` refuses to touch a menu it believes legacy still
owns, and that answer is memoised for 30s — and the cache is routinely already poisoned
with `false`, because opening balances written during migration go through
`applyStockChange`. Clearing after the sweep instead of before makes the whole
re-derivation a silent no-op.

Covered by `soldOutV2.test.js` and the `cutover clears stale sold-out marks` /
`cutover re-derives the menu it just cleared` suites in `set-inventory-v2-flag.test.js`.

### Precondition 3 — the outlet must still HAVE a sold-out mechanism — ENFORCED AT CUTOVER

**The trap:** legacy runs **two** sold-out mechanisms and only one of them was ever
behind `autoDisableOnZeroStock`:

1. the per-dish `stockTrackingEnabled` counter (`deductItemStock`) — **ungated**; and
2. `recomputeAvailability` in `stockMutator.service.js` — gated.

Tasks 6 and 9 already stand (1) down for v2 outlets (the punch path skips
`deductItemStock`, the midnight cron skips the reset). The v2 engine replaces (2), behind
the same gate. For the **default outlet shape** — no `settings.inventory`, no
`flags.unifiedInventory`, which is what every outlet gets — that composes into: (1) is
gone, (2) runs in shadow, and `clearStaleSoldOut` revives whatever was already marked.
Sold-out does not change owner there. It disappears, and its existing marks are erased.
Mirroring the gate for one mechanism while the other is gone is not behaviour-preserving.

**Enforced by:** `assertSoldOutSurvives` in `set-inventory-v2-flag.js`. When an outlet has
`stockTrackingEnabled` dishes (so a working sold-out mechanism today) **and** auto-disable
is off (so v2 will not replace it), the script **refuses** — before writing anything — and
names the two ways forward: turn on
`settings.inventory.autoDisableOnZeroStock` first (the replacement, recommended), or
re-run with `--accept-no-sold-out` to take the loss deliberately. An outlet with
auto-disable already on, or with no tracked dishes at all, is never prompted: nothing is
being removed in either case. Turning the flag **off** is never blocked.

### Precondition 4 — stock must be able to go IN — **OPEN. THIS BLOCKS CUTOVER.**

**The trap:** `applyStockChange` — the only writer of `IngredientV2.stock` — has exactly
two production callers: the order engine, which is always negative on a sale, and the
one-shot migration. Every *inbound* path in the product — roughly fifteen call sites of
`updateIngredientStock`: PO receive, quick purchase, the daily register, a stock take, a
waste entry, an expense with stock lines, a preparation, the brain's internal write-back
— writes the **legacy** `Ingredient.currentStock`, and nothing mirrors them across. So on
a cut-over outlet `IngredientV2.stock` is **monotonically decreasing**.

Reproduced: 1 kg of batter, punch 10 dosas → v2 stock 0 and the dish sold out. The owner
restocks 5 kg through the only write path the product exposes → legacy `currentStock`
goes 1 → 6, `IngredientV2.stock` is **still 0**, and the dish stays dark. The ledger
invariant (`stock === Σ StockLog.quantity`) still holds perfectly; it is the number that
is wrong, and there is no screen that can correct it.

**Second face of the same root — the read model.** Task 10 made the inventory page and
the engine share `servableAnyVariantDetail`, which is true and was worth doing, but
`unifiedInventory.controller.js` still reads legacy `Ingredient` and legacy `Recipe`. On
a v2 outlet the page and the engine therefore share a *function* and answer from
*different stores*: the page prints what legacy thinks and the menu shows what v2 thinks.
Whoever builds Slice 3 has to move both halves — the inbound writers **and** this read —
or the page will simply disagree in a new way.

**Not built here, deliberately.** The inbound writers *are* the stock screens, and the
stock screens are Slices 3, 4 and 6. Building a mirror inside `updateIngredientStock`
now would be a second write path to `IngredientV2.stock` — the exact thing
`applyStockChange` exists to prevent — and it would be thrown away in Slice 3.

**Closes when:** the stock screens write through `applyStockChange`, and
`/inventory/unified` reads `IngredientV2`/`RecipeV2` for a v2 outlet. Until then
`set-inventory-v2-flag.js` may be run only against a test outlet.

### Cutover note — the 30s flag cache is per-process

`isInventoryV2` memoises for 30s in module scope. Under PM2 cluster each worker holds its
own copy, so for up to 30 seconds after the flag flips some workers still route punches to
the **legacy** engine — while the cutover sweep has already run and re-derived the menu
from v2 rules. Pre-existing, not introduced here, but the sweep makes the two newly
load-bearing together. Cut over during a quiet minute, or restart the workers straight
after; the CLI prints this reminder.

### Known limits to weigh before turning the flag on

None of these blocks cutover (Precondition 4 above does). The first is now closed; the
other two are real, deliberate, and unchanged.

- ~~**Combos never sell out.**~~ **CLOSED by Task 12.** `comboServable()` now resolves a
  combo from its components and `recomputeAvailabilityV2` runs a combo pass after the
  leaf pass, keyed off the answers it just computed in memory. On v2 a combo darkens
  when any component becomes unmakeable and revives when it comes back — neither of
  which legacy does, because `stockMutator.service.js:337` re-reads component
  `isAvailable` from the database *before* its own `bulkWrite` and so always sees
  pre-flip values. The one case legacy did get right (a *sibling* already dark) is
  preserved. Cutover is now an improvement on combos, not a regression.

  **Depth is two levels, and both halves of the engine now agree on that.** The
  whole-slice review found the candidate query reaching only one step from the leaf
  while the judgement propagated one level further, so a leaf inside an inner combo
  inside an outer one left the outer on sale over a dark component. The combos query is
  followed by one more `MenuItem.find` for the combos holding those combos; a third
  level is outside both halves and is left alone. `comboServable.test.js` (m)/(m2)/(m3)
  pin the boundary and that a cycle terminates.
- **Only `item` scope gates a dish.** `category`, `option`, `bill` and `order_type`
  rules deduct but never darken. That is deliberate: `bill`/`order_type` are per-order
  packaging (running out of bags must not dark the whole menu), `option` is a modifier
  the dish can be sold without, and `servable()` reads `item` alone — a writer that
  consulted more scopes than the shared read model would put two different answers on
  the same screen. A `category` rule genuinely gating its dishes (a paper cup on every
  beverage) would need `servable()` widened first.
- **`stockLink` needs nothing.** The migration converts `MenuItem.stockLink` into a
  `scope: 'item'` rule with `legacySource: 'stock_link'`, so it is already covered by
  the item scope — and the `(restaurantId, scope, match)` unique index means the legacy
  recipe-vs-stockLink precedence question cannot arise.

---

### Task 1: Close the two Slice 1 carry-overs

Two known defects ship from Slice 1. Both are small and both block confident use of the migration CLI, which this slice's cutover script depends on.

**Files:**
- Modify: `server/src/scripts/migrate-inventory-v2.js` (the CLI guard block at the bottom)
- Create: `server/src/scripts/set-inventory-v2-flag.js`
- Test: `server/src/scripts/set-inventory-v2-flag.test.js`
- Modify: `server/package.json` (scripts block)

**Interfaces:**
- Consumes: `Restaurant` model, `flags.inventoryV2` (added to the schema in Slice 1)
- Produces: `setInventoryV2Flag(restaurantId, enabled) → Promise<{ restaurantId, enabled, previous }>`

- [ ] **Step 1: Fix the CLI crash**

In `server/src/scripts/migrate-inventory-v2.js`, the refusal path returns `recipes: null`, but the CLI dereferences `result.recipes.flagged.length` and throws a `TypeError` — so the one guard protecting a live outlet ends in a stack trace instead of a clean exit.

Immediately after the `console.log(JSON.stringify(result, null, 2))` line, insert:

```js
  if (result.refused) {
    console.log(`\nREFUSED — nothing was written.\n${result.reason}`);
    await mongoose.disconnect();
    process.exit(1);
  }
```

Then make the two list blocks null-safe by changing `result.recipes.flagged` to `result.recipes?.flagged` and `result.recipes.dropped` to `result.recipes?.dropped` (the `partial` block already uses `?.`).

Finally, replace the closing summary line so it cannot claim a rollback that did not happen:

```js
  if (result.ok) {
    console.log('\nMigration verified. Flip flags.inventoryV2 manually when ready.');
  } else if (result.rolledBack) {
    console.log('\nMigration FAILED verification and was rolled back. Nothing changed.');
  } else {
    console.log(`\nMigration FAILED verification and was NOT rolled back.\n${result.rollbackSkipped}`);
  }
```

- [ ] **Step 2: Write the failing test for the flag writer**

Create `server/src/scripts/set-inventory-v2-flag.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, mod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'setFlagTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  mod = await import('./set-inventory-v2-flag.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Restaurant.deleteMany({});
});

describe('setInventoryV2Flag', () => {
  it('(a) turns the flag on and reports the previous value', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush' });
    const res = await mod.setInventoryV2Flag(r._id, true);
    assert.equal(res.enabled, true);
    assert.equal(res.previous, false);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.flags.inventoryV2, true);
  });

  it('(b) turns it off again', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', flags: { inventoryV2: true } });
    const res = await mod.setInventoryV2Flag(r._id, false);
    assert.equal(res.enabled, false);
    assert.equal(res.previous, true);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.flags.inventoryV2, false);
  });

  it('(c) throws on an unknown restaurant rather than silently doing nothing', async () => {
    await assert.rejects(
      mod.setInventoryV2Flag(new mongoose.Types.ObjectId(), true),
      /not found/i,
    );
  });
});
```

- [ ] **Step 3: Run it, confirm it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/set-inventory-v2-flag.test.js`
Expected: FAIL — `Cannot find module './set-inventory-v2-flag.js'`.

- [ ] **Step 4: Write the flag writer**

Create `server/src/scripts/set-inventory-v2-flag.js`:

```js
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

/**
 * The only writer of `Restaurant.flags.inventoryV2`.
 *
 * This flag is load-bearing for safety, not just for feature routing:
 * migrate-inventory-v2.js refuses to run against an outlet that has it set,
 * because re-migrating a trading outlet would roll back inventory it is
 * actively using. So cutover must set this flag BEFORE any v2 traffic
 * reaches the outlet, and clear it before any deliberate re-migration.
 *
 * @param {string|ObjectId} restaurantId
 * @param {boolean} enabled
 * @returns {Promise<{ restaurantId: string, enabled: boolean, previous: boolean }>}
 */
export async function setInventoryV2Flag(restaurantId, enabled) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const before = await Restaurant.findById(rid).select('flags.inventoryV2').lean();
  if (!before) throw new Error(`Restaurant ${restaurantId} not found`);

  await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.inventoryV2': !!enabled } });

  return {
    restaurantId: String(rid),
    enabled: !!enabled,
    previous: before.flags?.inventoryV2 === true,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  const restaurantId = process.argv[2];
  const state = process.argv[3];
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  if (!restaurantId || !['on', 'off'].includes(state)) {
    console.error('Usage: node src/scripts/set-inventory-v2-flag.js <restaurantId> <on|off>');
    process.exit(1);
  }
  await mongoose.connect(uri);
  const result = await setInventoryV2Flag(restaurantId, state === 'on');
  console.log(JSON.stringify(result, null, 2));
  console.log(result.enabled
    ? '\nOutlet is now on inventory v2. The migration script will refuse to re-run against it.'
    : '\nOutlet is back on legacy inventory.');
  await mongoose.disconnect();
}
```

- [ ] **Step 5: Run it, confirm 3/3 pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/set-inventory-v2-flag.test.js`
Expected: PASS — `# pass 3`, `# fail 0`.

- [ ] **Step 6: Confirm the migration CLI still behaves**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/migrate-inventory-v2.test.js`
Expected: `# pass 36`, `# fail 0` — the CLI guard block is not covered by tests, so this confirms no collateral damage.

- [ ] **Step 7: Add the npm script and commit**

In `server/package.json`, below `"migrate:inventory-v2"`:

```json
    "inventory-v2:flag": "node src/scripts/set-inventory-v2-flag.js",
```

```bash
git add server/src/scripts/set-inventory-v2-flag.js server/src/scripts/set-inventory-v2-flag.test.js server/src/scripts/migrate-inventory-v2.js server/package.json
git commit -m "fix(inventory-v2): CLI refusal path, and a writer for flags.inventoryV2

The migration guard refused correctly but the CLI then dereferenced a
null recipes result and died with a TypeError, skipping disconnect. And
the flag the guard reads had no writer anywhere in the repo, so it could
never be set."
```

---

### Task 2: `servable()` — one owner for the sold-out flag

**Files:**
- Create: `server/src/services/v2/servable.js`
- Test: `server/src/services/v2/servable.test.js`

**Interfaces:**
- Consumes: `IngredientV2`, `RecipeV2` (Slice 1), `toBaseQuantity` from `server/src/utils/unitConvert.js`, `resolveLineQuantity` from `server/src/utils/resolveLineQuantity.js`
- Produces:
  - `servableFromLines(lines, ingredientById, variant) → number` — pure, no I/O
  - `servable(restaurantId, menuItemId, variant) → Promise<number>`

The legacy read model (`unifiedInventory.controller.js:108-110`) computes `maxServable` with raw `ri.quantity`, ignoring unit conversion — off by 1000× on a gram line against a kg ingredient. The engine got it right, the read model did not. One function, used by both, removes the class.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/servable.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, IngredientV2, RecipeV2, mod;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'servableTest' });
  IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
  mod = await import('./servable.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await IngredientV2.deleteMany({});
  await RecipeV2.deleteMany({});
});

describe('servableFromLines', () => {
  it('(a) converts units — 200 g against a 2 kg ingredient yields 10, not 0', async () => {
    const id = new mongoose.Types.ObjectId();
    const map = new Map([[String(id), { stock: 2, unit: 'kg', isActive: true }]]);
    const n = mod.servableFromLines([{ ingredientId: id, qty: 200, unit: 'g' }], map);
    assert.equal(n, 10, 'this is the 1000x bug the legacy read model has');
  });

  it('(b) takes the minimum across lines', async () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    const map = new Map([
      [String(a), { stock: 1, unit: 'kg', isActive: true }],   // 5 portions
      [String(b), { stock: 0.3, unit: 'kg', isActive: true }], // 3 portions
    ]);
    const n = mod.servableFromLines(
      [{ ingredientId: a, qty: 200, unit: 'g' }, { ingredientId: b, qty: 100, unit: 'g' }],
      map,
    );
    assert.equal(n, 3);
  });

  it('(c) a missing or inactive ingredient yields 0', async () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    assert.equal(mod.servableFromLines([{ ingredientId: a, qty: 1 }], new Map()), 0);
    const map = new Map([[String(b), { stock: 99, unit: 'kg', isActive: false }]]);
    assert.equal(mod.servableFromLines([{ ingredientId: b, qty: 1 }], map), 0);
  });

  it('(d) resolves a per-variant quantity', async () => {
    const id = new mongoose.Types.ObjectId();
    const map = new Map([[String(id), { stock: 1, unit: 'kg', isActive: true }]]);
    const line = {
      ingredientId: id, qty: 200, unit: 'g',
      variants: [{ key: 'half', label: 'Half', qty: 100 }],
    };
    assert.equal(mod.servableFromLines([line], map), 5, 'base qty when no variant');
    assert.equal(mod.servableFromLines([line], map, { variantKey: 'half' }), 10);
  });

  it('(e) a zero or negative per-unit line is ignored, not treated as sold out', async () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    const map = new Map([
      [String(a), { stock: 5, unit: 'kg', isActive: true }],
      [String(b), { stock: 5, unit: 'kg', isActive: true }],
    ]);
    // A garbage 0-quantity row must not force the dish sold out.
    const n = mod.servableFromLines(
      [{ ingredientId: a, qty: 1, unit: 'kg' }, { ingredientId: b, qty: 0, unit: 'kg' }],
      map,
    );
    assert.equal(n, 5);
  });

  it('(f) no lines at all yields 0, not Infinity', async () => {
    assert.equal(mod.servableFromLines([], new Map()), 0);
  });
});

describe('servable', () => {
  it('(g) reads the item-scope rule and its ingredients', async () => {
    const ing = await IngredientV2.create({
      restaurantId: RID, name: 'Batter', unit: 'kg', stock: 2,
    });
    const menuItemId = new mongoose.Types.ObjectId();
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(menuItemId),
      lines: [{ ingredientId: ing._id, qty: 200, unit: 'g' }],
    });
    assert.equal(await mod.servable(RID, menuItemId), 10);
  });

  it('(h) an item with no rule is unconstrained, not sold out', async () => {
    const n = await mod.servable(RID, new mongoose.Types.ObjectId());
    assert.equal(n, Infinity, 'no recipe means stock does not gate this dish');
  });
});
```

- [ ] **Step 2: Run it, confirm it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/servable.test.js`
Expected: FAIL — `Cannot find module './servable.js'`.

- [ ] **Step 3: Write it**

Create `server/src/services/v2/servable.js`:

```js
import mongoose from 'mongoose';
import IngredientV2 from '../../models/v2/Ingredient.js';
import RecipeV2 from '../../models/v2/Recipe.js';
import { toBaseQuantity } from '../../utils/unitConvert.js';
import { resolveLineQuantity } from '../../utils/resolveLineQuantity.js';

/**
 * How many portions the given recipe lines can yield from current stock.
 *
 * Pure and I/O-free so the engine and every read model can share it. The
 * legacy read model computed this with the raw line quantity and no unit
 * conversion — off by 1000x on a gram line against a kg ingredient — while
 * the engine converted correctly. One function removes that whole class.
 *
 * @param {Array<{ ingredientId: any, qty: number, unit?: string, variants?: Array }>} lines
 * @param {Map<string, { stock: number, unit: string, isActive?: boolean }>} ingredientById
 * @param {{ variantKey?: string, variantLabel?: string }} [variant]
 * @returns {number} portions; 0 when blocked, Infinity when nothing constrains it
 */
export function servableFromLines(lines, ingredientById, variant = {}) {
  if (!Array.isArray(lines) || lines.length === 0) return 0;

  let min = Infinity;
  for (const line of lines) {
    const ing = ingredientById.get(String(line.ingredientId));
    if (!ing || ing.isActive === false) return 0;

    // resolveLineQuantity expects `quantity`/`variantQuantities`; v2 lines use
    // `qty`/`variants`. Adapt rather than duplicating the resolution logic.
    const raw = resolveLineQuantity(
      {
        quantity: line.qty,
        variantQuantities: (line.variants || []).map((v) => ({
          variantKey: v.key, variantLabel: v.label, quantity: v.qty,
        })),
      },
      variant,
    );
    const perPortion = toBaseQuantity(raw, line.unit, ing.unit);
    // A zero/negative row is garbage config, not a sold-out signal.
    if (perPortion <= 0) continue;

    const capacity = Math.floor((Number(ing.stock) || 0) / perPortion);
    if (capacity < min) min = capacity;
  }
  return min;
}

/**
 * Portions servable for one menu item, from its item-scope rule.
 *
 * Returns Infinity when the item has no rule — an item nobody has given a
 * recipe is not gated by stock, and must not read as sold out.
 *
 * @param {string|ObjectId} restaurantId
 * @param {string|ObjectId} menuItemId
 * @param {{ variantKey?: string, variantLabel?: string }} [variant]
 * @returns {Promise<number>}
 */
export async function servable(restaurantId, menuItemId, variant = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const rule = await RecipeV2.findOne({
    restaurantId: rid, scope: 'item', match: String(menuItemId),
  }).lean();
  if (!rule || !(rule.lines || []).length) return Infinity;

  const ids = rule.lines.map((l) => l.ingredientId);
  const ings = await IngredientV2.find({ _id: { $in: ids }, restaurantId: rid })
    .select('_id stock unit isActive')
    .lean();
  const byId = new Map(ings.map((i) => [String(i._id), i]));

  return servableFromLines(rule.lines, byId, variant);
}
```

- [ ] **Step 4: Run it, confirm 8/8 pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/servable.test.js`
Expected: PASS — `# pass 8`, `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/servable.js server/src/services/v2/servable.test.js
git commit -m "feat(inventory-v2): one servable() shared by engine and read models

The legacy read model computed maxServable from the raw line quantity
with no unit conversion — off by 1000x on a gram line against a kg
ingredient — while the deduction engine converted correctly. Sharing one
function removes the divergence rather than fixing one side of it."
```

---

### Task 3: Collect every rule scope an order touches

**Files:**
- Create: `server/src/services/v2/orderScopes.js`
- Test: `server/src/services/v2/orderScopes.test.js`

**Interfaces:**
- Consumes: `RecipeV2`, `MenuItem`
- Produces: `collectOrderDeltas(order, restaurantId, { includeOrderScopes = true }) → Promise<{ deltas: Map<string, number>, scopesHit: Array<{scope, match, lines}>, unresolved: Array<{ reason, detail }> }>` — `deltas` maps ingredientId → total quantity consumed (always positive)

An order touches up to five scopes. The legacy code only ever looked at two, and its round-add and reconcile paths dropped variant and modifier context entirely by passing `{ menuItemId, quantity }` shortcuts.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/orderScopes.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, IngredientV2, RecipeV2, MenuItem, mod;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'orderScopesTest' });
  IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  mod = await import('./orderScopes.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([IngredientV2.deleteMany({}), RecipeV2.deleteMany({}), MenuItem.deleteMany({})]);
});

async function ing(name, unit = 'kg', stock = 100) {
  return IngredientV2.create({ restaurantId: RID, name, unit, stock });
}

describe('collectOrderDeltas', () => {
  it('(a) item scope, scaled by line quantity', async () => {
    const batter = await ing('Batter');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: batter._id, qty: 100, unit: 'g' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 3 }] },
      RID,
    );
    assert.equal(deltas.get(String(batter._id)), 0.3, '3 x 100g = 300g = 0.3kg');
  });

  it('(b) per-variant quantity is honoured', async () => {
    const batter = await ing('Batter');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{
        ingredientId: batter._id, qty: 100, unit: 'g',
        variants: [{ key: 'half', label: 'Half', qty: 60 }],
      }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1, variantKey: 'half' }] },
      RID,
    );
    assert.equal(deltas.get(String(batter._id)), 0.06, 'the legacy round-add path lost this');
  });

  it('(c) option scope fires from selectedModifiers', async () => {
    const cheese = await ing('Cheese');
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Burger', price: 120, category: 'Mains',
      modifierGroups: [{
        id: 'g1', name: 'Add-ons',
        options: [{ id: 'o1', label: 'Extra cheese', price: 30 }],
      }],
    });
    await RecipeV2.create({
      restaurantId: RID, scope: 'option', match: 'Extra cheese',
      lines: [{ ingredientId: cheese._id, qty: 30, unit: 'g' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      {
        orderType: 'dine_in',
        items: [{
          menuItemId: mi._id, quantity: 2,
          selectedModifiers: [{ modifierGroupId: 'g1', optionId: 'o1', label: 'Extra cheese' }],
        }],
      },
      RID,
    );
    assert.equal(deltas.get(String(cheese._id)), 0.06, '2 x 30g');
  });

  it('(d) category scope fires once per matching line, keyed by category NAME', async () => {
    // MenuItem.category is a required String — there is no categoryId field and
    // no MenuCategory model in this codebase. Category rules key on that string.
    const leaf = await ing('Banana leaf', 'piece');
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'S-Indian mains',
    });
    await RecipeV2.create({
      restaurantId: RID, scope: 'category', match: 'S-Indian mains',
      lines: [{ ingredientId: leaf._id, qty: 1, unit: 'piece' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 4 }] },
      RID,
    );
    assert.equal(deltas.get(String(leaf._id)), 4);
  });

  it('(e) bill scope fires exactly once per order, whatever the line count', async () => {
    const tissue = await ing('Tissue', 'piece');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Tea', price: 20, category: 'Drinks' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'bill', match: '',
      lines: [{ ingredientId: tissue._id, qty: 1, unit: 'piece' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 7 }, { menuItemId: mi._id, quantity: 3 }] },
      RID,
    );
    assert.equal(deltas.get(String(tissue._id)), 1, 'once per bill, not per line or per unit');
  });

  it('(f) order_type scope fires once, and only for a matching type', async () => {
    const bag = await ing('Carry bag', 'piece');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Tea', price: 20, category: 'Drinks' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'order_type', match: 'delivery',
      lines: [{ ingredientId: bag._id, qty: 1, unit: 'piece' }],
    });

    const hit = await mod.collectOrderDeltas(
      { orderType: 'delivery', items: [{ menuItemId: mi._id, quantity: 2 }] }, RID);
    assert.equal(hit.deltas.get(String(bag._id)), 1);

    const miss = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 2 }] }, RID);
    assert.equal(miss.deltas.has(String(bag._id)), false);
  });

  it('(g) combo selections deduct their components', async () => {
    const batter = await ing('Batter');
    const component = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains' });
    const combo = await MenuItem.create({ restaurantId: RID, name: 'Combo', price: 150, category: 'Combos' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(component._id),
      lines: [{ ingredientId: batter._id, qty: 100, unit: 'g' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      {
        orderType: 'dine_in',
        items: [{ menuItemId: combo._id, quantity: 2, comboSelections: [{ menuItemId: component._id }] }],
      },
      RID,
    );
    assert.equal(deltas.get(String(batter._id)), 0.2, 'the legacy reconcile path lost this');
  });

  it('(h) one order hitting several scopes sums them per ingredient', async () => {
    const shared = await ing('Shared');
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Thing', price: 50, category: 'Mains',
    });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: shared._id, qty: 10, unit: 'g' }],
    });
    await RecipeV2.create({
      restaurantId: RID, scope: 'category', match: 'Mains',
      lines: [{ ingredientId: shared._id, qty: 5, unit: 'g' }],
    });
    await RecipeV2.create({
      restaurantId: RID, scope: 'bill', match: '',
      lines: [{ ingredientId: shared._id, qty: 2, unit: 'g' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 2 }] }, RID);
    // item 2x10 + category 2x5 + bill 1x2 = 32g
    assert.equal(deltas.get(String(shared._id)), 0.032);
  });

  it('(i) an item with no rule anywhere contributes nothing and is not an error', async () => {
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Untracked', price: 10, category: 'Misc' });
    const res = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] }, RID);
    assert.equal(res.deltas.size, 0);
    assert.equal(res.unresolved.length, 0);
  });

  it('(j) a line with no menuItemId is reported as unresolved, not silently skipped', async () => {
    const res = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ name: 'Mystery item', quantity: 1 }] }, RID);
    assert.equal(res.unresolved.length, 1);
    assert.match(res.unresolved[0].reason, /no_menu_item/);
  });
});
```

- [ ] **Step 2: Run it, confirm it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/orderScopes.test.js`
Expected: FAIL — `Cannot find module './orderScopes.js'`.

- [ ] **Step 3: Write it**

Create `server/src/services/v2/orderScopes.js`:

```js
import mongoose from 'mongoose';
import RecipeV2 from '../../models/v2/Recipe.js';
import IngredientV2 from '../../models/v2/Ingredient.js';
import MenuItem from '../../models/MenuItem.js';
import { toBaseQuantity } from '../../utils/unitConvert.js';
import { resolveLineQuantity } from '../../utils/resolveLineQuantity.js';

const round6 = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;

/** Resolve one v2 rule line to a base-unit quantity for the given variant. */
function lineQuantity(line, ingredientUnit, variant) {
  const raw = resolveLineQuantity(
    {
      quantity: line.qty,
      variantQuantities: (line.variants || []).map((v) => ({
        variantKey: v.key, variantLabel: v.label, quantity: v.qty,
      })),
    },
    variant,
  );
  return toBaseQuantity(raw, line.unit, ingredientUnit);
}

/**
 * Everything one order consumes, across every rule scope it touches.
 *
 * An order can hit five scopes: `item` and `category` per line, `option` per
 * selected modifier, and `bill` and `order_type` once for the whole order.
 * The legacy engine only ever consulted two of them, and its round-add and
 * reconcile callers passed `{ menuItemId, quantity }` shortcuts that dropped
 * variant, modifier and combo context outright. This takes the whole order
 * and there is no shortcut signature to pass instead.
 *
 * @param {{ orderType?: string, items: Array }} order
 * @param {string|ObjectId} restaurantId
 * @param {{ includeOrderScopes?: boolean }} [opts]
 *   `includeOrderScopes: false` leaves the two once-per-order scopes — `bill` and
 *   `order_type` — out. Pass it whenever `order` is only PART of a bill: a Flash
 *   POS round, an Edit-panel qty change, a per-item void. "One bag per bill" means
 *   one bag per bill, so a token that runs to four rounds must buy one bag, not
 *   four, and dropping a line must not hand back a bag the still-open bill is
 *   using. Only a whole-order call — a punch, or a full cancel — owns them.
 *   `stockRouter` sets it from its `partial` option (Task 5).
 * @returns {Promise<{ deltas: Map<string, number>, scopesHit: Array, unresolved: Array }>}
 *   `deltas` is ingredientId -> positive quantity consumed, in the ingredient's own unit.
 */
export async function collectOrderDeltas(order, restaurantId, opts = {}) {
  const includeOrderScopes = opts.includeOrderScopes !== false;
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const items = Array.isArray(order?.items) ? order.items : [];
  const deltas = new Map();
  const scopesHit = [];
  const unresolved = [];

  // 1. Which menu items does this order reference, directly or via a combo?
  const menuItemIds = new Set();
  for (const line of items) {
    if (line.menuItemId) menuItemIds.add(String(line.menuItemId));
    else unresolved.push({ reason: 'no_menu_item', detail: `Order line "${line.name || '(unnamed)'}" has no menuItemId, so nothing could be deducted for it` });
    for (const sel of line.comboSelections || []) {
      if (sel.menuItemId) menuItemIds.add(String(sel.menuItemId));
    }
  }

  // 2. Categories, for category-scope rules. MenuItem.category is a required
  //    String — this codebase has no categoryId field and no MenuCategory
  //    model — so category rules key on that name.
  const menuItems = menuItemIds.size
    ? await MenuItem.find({ _id: { $in: [...menuItemIds] }, restaurantId: rid })
        .select('_id category')
        .lean()
    : [];
  const categoryByItem = new Map(menuItems.map((m) => [String(m._id), m.category || null]));

  // 3. Option labels actually selected on this order.
  const optionLabels = new Set();
  for (const line of items) {
    for (const sm of line.selectedModifiers || []) {
      if (sm.label) optionLabels.add(sm.label);
    }
  }

  // 4. Load every rule this order could touch, in one query.
  const matchClauses = [
    { scope: 'item', match: { $in: [...menuItemIds] } },
    { scope: 'category', match: { $in: [...new Set([...categoryByItem.values()].filter(Boolean))] } },
    { scope: 'option', match: { $in: [...optionLabels] } },
    { scope: 'bill' },
  ];
  if (order?.orderType) matchClauses.push({ scope: 'order_type', match: String(order.orderType) });

  const rules = await RecipeV2.find({ restaurantId: rid, $or: matchClauses }).lean();
  if (!rules.length) return { deltas, scopesHit, unresolved };

  // 5. Ingredient units, needed to convert every line into base quantities.
  const ingIds = [...new Set(rules.flatMap((r) => (r.lines || []).map((l) => String(l.ingredientId))))];
  const ings = await IngredientV2.find({ _id: { $in: ingIds }, restaurantId: rid })
    .select('_id unit')
    .lean();
  const unitById = new Map(ings.map((i) => [String(i._id), i.unit]));

  const ruleFor = (scope, match) =>
    rules.find((r) => r.scope === scope && String(r.match || '') === String(match || ''));

  const add = (rule, multiplier, variant) => {
    if (!rule || !(rule.lines || []).length || multiplier <= 0) return;
    const yieldVal = Number(rule.yield) || 1;
    for (const line of rule.lines) {
      const id = String(line.ingredientId);
      const per = lineQuantity(line, unitById.get(id), variant);
      if (per <= 0) continue;
      deltas.set(id, round6((deltas.get(id) || 0) + (per * multiplier) / yieldVal));
    }
    scopesHit.push({ scope: rule.scope, match: rule.match, lines: rule.lines.length });
  };

  // 6. Per line: item scope (plus combo components), category scope, option scope.
  for (const line of items) {
    const qty = Number(line.quantity) || 1;
    const variant = { variantKey: line.variantKey, variantLabel: line.variantLabel };

    if (line.menuItemId) {
      add(ruleFor('item', String(line.menuItemId)), qty, variant);
      const cat = categoryByItem.get(String(line.menuItemId));
      if (cat) add(ruleFor('category', cat), qty, variant);
    }

    for (const sel of line.comboSelections || []) {
      if (!sel.menuItemId) continue;
      add(ruleFor('item', String(sel.menuItemId)), qty, variant);
      const cat = categoryByItem.get(String(sel.menuItemId));
      if (cat) add(ruleFor('category', cat), qty, variant);
    }

    for (const sm of line.selectedModifiers || []) {
      if (!sm.label) continue;
      add(ruleFor('option', sm.label), qty, variant);
    }
  }

  // 7. Once per ORDER: bill and order_type. Skipped when this call covers only
  //    part of a bill — see `includeOrderScopes` above.
  if (includeOrderScopes) {
    add(ruleFor('bill', ''), 1, {});
    if (order?.orderType) add(ruleFor('order_type', String(order.orderType)), 1, {});
  }

  return { deltas, scopesHit, unresolved };
}
```

- [ ] **Step 4: Run it, confirm 10/10 pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/orderScopes.test.js`
Expected: PASS — `# pass 10`, `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/orderScopes.js server/src/services/v2/orderScopes.test.js
git commit -m "feat(inventory-v2): collect every rule scope one order touches

Takes the whole order rather than a {menuItemId, quantity} shortcut —
the shortcut signature is exactly how the legacy round-add and reconcile
paths came to drop variant, modifier and combo context."
```

---

### Task 4: `applyOrderStock` / `restoreOrderStock`, with visible failures

**Files:**
- Create: `server/src/services/v2/orderStock.service.js`
- Test: `server/src/services/v2/orderStock.service.test.js`
- Modify: `server/src/models/InventoryAlert.js` (add one enum value)

**Interfaces:**
- Consumes: `collectOrderDeltas` (Task 3), `applyStockChange` + `verifyLedgerInvariant` (Slice 1)
- Produces:
  - `applyOrderStock(order, restaurantId, meta) → Promise<{ applied: number, deltas: object, unresolved: Array, alerted: boolean }>`
  - `restoreOrderStock(order, restaurantId, meta) → Promise<{ applied: number, … }>`
  - `meta`: `{ performedBy?, referenceType? }` — `referenceType` defaults to `'order'`

The legacy engine swallowed every error into `console.error` behind a fire-and-forget response, so a failed deduction was invisible forever. And `orderRound.service.js` carries a comment claiming a stock failure "must abort before the items reach the bill" — unreachable, because the function it called could not throw.

- [ ] **Step 1: Add the alert type**

In `server/src/models/InventoryAlert.js`, extend the `alertType` enum to:

```js
      enum: ['expiring', 'low_stock', 'overstock', 'waste_pattern', 'stock_apply_failed'],
```

- [ ] **Step 2: Write the failing test**

Create `server/src/services/v2/orderStock.service.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, IngredientV2, RecipeV2, StockLogV2, MenuItem, InventoryAlert, ledger, mod;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'orderStockTest' });
  IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
  StockLogV2 = (await import('../../models/v2/StockLog.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  InventoryAlert = (await import('../../models/InventoryAlert.js')).default;
  ledger = await import('./stockLedger.service.js');
  mod = await import('./orderStock.service.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    IngredientV2.deleteMany({}), RecipeV2.deleteMany({}), StockLogV2.deleteMany({}),
    MenuItem.deleteMany({}), InventoryAlert.deleteMany({}),
  ]);
});

async function seedDosa(stockKg = 5) {
  const batter = await ledger.createIngredient(RID, { name: 'Batter', unit: 'kg', stock: stockKg });
  const mi = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains' });
  await RecipeV2.create({
    restaurantId: RID, scope: 'item', match: String(mi._id),
    lines: [{ ingredientId: batter._id, qty: 100, unit: 'g' }],
  });
  return { batter, mi };
}

describe('applyOrderStock', () => {
  it('(a) deducts, writes consumption rows, and preserves the invariant', async () => {
    const { batter, mi } = await seedDosa(5);
    const order = { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 3 }] };

    const res = await mod.applyOrderStock(order, RID, {});
    assert.equal(res.applied, 1);

    const fresh = await IngredientV2.findById(batter._id).lean();
    assert.equal(fresh.stock, 4.7, '5kg minus 300g');

    const rows = await StockLogV2.find({ ingredientId: batter._id, type: 'consumption' }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].quantity, -0.3);
    assert.equal(String(rows[0].referenceId), String(order._id));

    const inv = await ledger.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
  });

  it('(b) restore is the exact inverse', async () => {
    const { batter, mi } = await seedDosa(5);
    const order = { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 3 }] };

    await mod.applyOrderStock(order, RID, {});
    await mod.restoreOrderStock(order, RID, {});

    const fresh = await IngredientV2.findById(batter._id).lean();
    assert.equal(fresh.stock, 5);
    const inv = await ledger.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true);
  });

  it('(c) an order touching nothing is a clean no-op', async () => {
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Untracked', price: 10, category: 'Misc' });
    const res = await mod.applyOrderStock(
      { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] },
      RID, {},
    );
    assert.equal(res.applied, 0);
    assert.equal(res.alerted, false);
  });

  it('(d) an unresolvable line raises an alert instead of vanishing', async () => {
    await seedDosa(5);
    const res = await mod.applyOrderStock(
      { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ name: 'Mystery', quantity: 1 }] },
      RID, {},
    );
    assert.equal(res.unresolved.length, 1);
    assert.equal(res.alerted, true);

    const alerts = await InventoryAlert.find({ restaurantId: RID, alertType: 'stock_apply_failed' }).lean();
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].suggestedAction, /Mystery/);
  });

  it('(e) a thrown failure raises an alert AND rethrows — callers decide', async () => {
    const { mi } = await seedDosa(5);
    const order = { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] };

    // An invalid referenceType makes applyStockChange throw before writing.
    await assert.rejects(
      mod.applyOrderStock(order, RID, { referenceType: 'not_a_real_reference' }),
      /referenceType/,
    );

    const alerts = await InventoryAlert.find({ restaurantId: RID, alertType: 'stock_apply_failed' }).lean();
    assert.equal(alerts.length, 1, 'the failure must be visible to the owner, not just thrown');
    const inv = await ledger.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, 'a failed apply must leave stock consistent');
  });

  it('(f) deducting is scoped to one restaurant', async () => {
    const { batter, mi } = await seedDosa(5);
    const otherRid = new mongoose.Types.ObjectId();
    const res = await mod.applyOrderStock(
      { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] },
      otherRid, {},
    );
    assert.equal(res.applied, 0);
    const fresh = await IngredientV2.findById(batter._id).lean();
    assert.equal(fresh.stock, 5);
  });
});
```

- [ ] **Step 3: Run it, confirm it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/orderStock.service.test.js`
Expected: FAIL — `Cannot find module './orderStock.service.js'`.

- [ ] **Step 4: Write it**

Create `server/src/services/v2/orderStock.service.js`:

```js
import mongoose from 'mongoose';
import InventoryAlert from '../../models/InventoryAlert.js';
import { collectOrderDeltas } from './orderScopes.js';
import { applyStockChange } from './stockLedger.service.js';

/**
 * Record a deduction problem where an owner will actually see it.
 *
 * The legacy engine swallowed every failure into console.error behind a
 * fire-and-forget response, so a deduction that never happened was invisible
 * forever — the stock report simply drifted. An alert row is the difference
 * between a silent wrong number and a visible one.
 */
async function raiseAlert(restaurantId, orderId, detail) {
  try {
    await InventoryAlert.create({
      restaurantId,
      ingredientId: new mongoose.Types.ObjectId(), // not ingredient-specific
      ingredientName: 'Order stock',
      alertType: 'stock_apply_failed',
      severity: 'critical',
      details: { orderId: orderId ? String(orderId) : null },
      suggestedAction: detail,
    });
    return true;
  } catch (err) {
    // An alert that cannot be written must not mask the original problem.
    console.error('[orderStock] could not record stock_apply_failed alert:', err.message);
    return false;
  }
}

async function applySigned(order, restaurantId, meta, sign) {
  const { deltas, unresolved } = await collectOrderDeltas(order, restaurantId, {
    includeOrderScopes: meta.includeOrderScopes !== false,
  });

  let alerted = false;
  if (unresolved.length) {
    alerted = await raiseAlert(
      restaurantId, order?._id,
      unresolved.map((u) => u.detail).join(' · '),
    );
  }

  const changes = [...deltas.entries()]
    .filter(([, qty]) => qty > 0)
    .map(([ingredientId, qty]) => ({ ingredientId, delta: sign * qty }));

  if (!changes.length) {
    return { applied: 0, deltas: Object.fromEntries(deltas), unresolved, alerted };
  }

  try {
    const res = await applyStockChange(restaurantId, changes, {
      type: sign < 0 ? 'consumption' : 'adjustment',
      referenceType: meta.referenceType || 'order',
      referenceId: order?._id,
      performedBy: meta.performedBy,
      note: meta.note,
    });
    return { applied: res.applied, deltas: Object.fromEntries(deltas), unresolved, alerted };
  } catch (err) {
    // Raise the alert, then rethrow. Unlike the legacy path this does NOT
    // swallow — orderRound.service.js carries a comment claiming a stock
    // failure must abort before the items reach the bill, which was
    // unreachable because the function it called could never throw.
    await raiseAlert(restaurantId, order?._id, `Stock could not be applied: ${err.message}`);
    throw err;
  }
}

/**
 * Deduct everything one order consumes, across every rule scope it touches.
 *
 * @param {{ _id?: any, orderType?: string, items: Array }} order - the WHOLE order
 * @param {string|ObjectId} restaurantId
 * @param {{ performedBy?: any, referenceType?: string, note?: string }} meta
 */
export async function applyOrderStock(order, restaurantId, meta = {}) {
  return applySigned(order, restaurantId, meta, -1);
}

/**
 * Give back everything an order consumed. Exact inverse of applyOrderStock,
 * computed from the same rules rather than from a stored deduction, so a
 * recipe edited between order and cancel restores what the rules say today.
 */
export async function restoreOrderStock(order, restaurantId, meta = {}) {
  return applySigned(order, restaurantId, { ...meta, referenceType: meta.referenceType || 'order_cancel' }, +1);
}
```

- [ ] **Step 5: Run it, confirm 6/6 pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/orderStock.service.test.js`
Expected: PASS — `# pass 6`, `# fail 0`.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/v2/orderStock.service.js server/src/services/v2/orderStock.service.test.js server/src/models/InventoryAlert.js
git commit -m "feat(inventory-v2): applyOrderStock, with failures the owner can see

Deduction failures now write an InventoryAlert and rethrow, instead of
disappearing into console.error behind a fire-and-forget response."
```

---

### Task 5: The flag-gated router

**Files:**
- Create: `server/src/services/v2/stockRouter.js`
- Test: `server/src/services/v2/stockRouter.test.js`

**Interfaces:**
- Consumes: `applyOrderStock` / `restoreOrderStock` (Task 4), the legacy `deductRecipeStock` / `restoreRecipeStock` / `deductPackaging` / `restorePackaging`
- Produces:
  - `routeOrderDeduction(order, restaurantId, meta) → Promise<{ engine: 'v2'|'legacy' }>`
  - `routeOrderRestore(order, restaurantId, meta) → Promise<{ engine: 'v2'|'legacy' }>`
  - `isInventoryV2(restaurantId) → Promise<boolean>` (memoised for 30s)

This is the seam that lets every call site be rewritten once, while no outlet's behaviour changes until it is cut over.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/stockRouter.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, IngredientV2, RecipeV2, MenuItem, Ingredient, ledger, mod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockRouterTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  Ingredient = (await import('../../models/Ingredient.js')).default;
  ledger = await import('./stockLedger.service.js');
  mod = await import('./stockRouter.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    Restaurant.deleteMany({}), IngredientV2.deleteMany({}), RecipeV2.deleteMany({}),
    MenuItem.deleteMany({}), Ingredient.deleteMany({}),
  ]);
  mod.__clearFlagCache();
});

async function outlet(v2) {
  return Restaurant.create({ name: 'Outlet', flags: { inventoryV2: v2 } });
}

describe('routeOrderDeduction', () => {
  it('(a) an outlet with the flag off uses the legacy engine and leaves v2 untouched', async () => {
    const r = await outlet(false);
    const v2ing = await ledger.createIngredient(r._id, { name: 'Batter', unit: 'kg', stock: 5 });
    const mi = await MenuItem.create({ restaurantId: r._id, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: v2ing._id, qty: 100, unit: 'g' }],
    });

    const res = await mod.routeOrderDeduction(
      { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] },
      r._id, {},
    );
    assert.equal(res.engine, 'legacy');
    const fresh = await IngredientV2.findById(v2ing._id).lean();
    assert.equal(fresh.stock, 5, 'v2 stock must not move for a legacy outlet');
  });

  it('(b) an outlet with the flag on uses the v2 engine', async () => {
    const r = await outlet(true);
    const v2ing = await ledger.createIngredient(r._id, { name: 'Batter', unit: 'kg', stock: 5 });
    const mi = await MenuItem.create({ restaurantId: r._id, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: v2ing._id, qty: 100, unit: 'g' }],
    });

    const res = await mod.routeOrderDeduction(
      { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 2 }] },
      r._id, {},
    );
    assert.equal(res.engine, 'v2');
    const fresh = await IngredientV2.findById(v2ing._id).lean();
    assert.equal(fresh.stock, 4.8);
  });

  it('(c) an unknown restaurant falls back to legacy rather than throwing', async () => {
    const res = await mod.routeOrderDeduction(
      { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [] },
      new mongoose.Types.ObjectId(), {},
    );
    assert.equal(res.engine, 'legacy');
  });

  it('(d) the flag lookup is cached, so a punch does not re-query per call', async () => {
    const r = await outlet(true);
    assert.equal(await mod.isInventoryV2(r._id), true);
    // Flip it behind the cache — the cached answer must persist.
    await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.inventoryV2': false } });
    assert.equal(await mod.isInventoryV2(r._id), true, 'still cached');
    mod.__clearFlagCache();
    assert.equal(await mod.isInventoryV2(r._id), false, 'fresh after clear');
  });
});

describe('routeOrderRestore', () => {
  it('(e) restore routes by the same flag', async () => {
    const r = await outlet(true);
    const v2ing = await ledger.createIngredient(r._id, { name: 'Batter', unit: 'kg', stock: 5 });
    const mi = await MenuItem.create({ restaurantId: r._id, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: v2ing._id, qty: 100, unit: 'g' }],
    });
    const order = { _id: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 2 }] };

    await mod.routeOrderDeduction(order, r._id, {});
    const res = await mod.routeOrderRestore(order, r._id, {});
    assert.equal(res.engine, 'v2');
    const fresh = await IngredientV2.findById(v2ing._id).lean();
    assert.equal(fresh.stock, 5);
  });
});
```

- [ ] **Step 2: Run it, confirm it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/stockRouter.test.js`
Expected: FAIL — `Cannot find module './stockRouter.js'`.

- [ ] **Step 3: Write it**

Create `server/src/services/v2/stockRouter.js`:

```js
import Restaurant from '../../models/Restaurant.js';
import { applyOrderStock, restoreOrderStock } from './orderStock.service.js';
import { deductRecipeStock, restoreRecipeStock } from '../inventory.service.js';
import { deductPackaging, restorePackaging } from '../packaging.service.js';

/**
 * The seam between the legacy deduction engine and the v2 one.
 *
 * Every order call site talks to this, so the wiring is rewritten once while
 * an outlet's behaviour changes only when someone deliberately sets
 * flags.inventoryV2 for it. With the flag off — which is everywhere, today —
 * the legacy path runs exactly as before.
 */

const CACHE_MS = 30_000;
const flagCache = new Map(); // restaurantId -> { value, at }

/** Test seam: drop the memoised flag answers. */
export function __clearFlagCache() {
  flagCache.clear();
}

/**
 * Is this outlet on inventory v2? Memoised for 30s — a punch resolves several
 * stock calls and must not re-query per call.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<boolean>}
 */
export async function isInventoryV2(restaurantId) {
  const key = String(restaurantId);
  const hit = flagCache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  let value = false;
  try {
    const r = await Restaurant.findById(restaurantId).select('flags.inventoryV2').lean();
    value = r?.flags?.inventoryV2 === true;
  } catch (err) {
    // A lookup failure must not take the punch down; legacy is the safe default.
    console.error('[stockRouter] flag lookup failed, defaulting to legacy:', err.message);
    value = false;
  }
  flagCache.set(key, { value, at: Date.now() });
  return value;
}

/**
 * Deduct stock for an order through whichever engine this outlet is on.
 *
 * @param {object} order - the WHOLE order, so no context is lost
 * @param {string|ObjectId} restaurantId
 * @param {{ performedBy?: any, referenceType?: string, partial?: boolean }} meta
 *   `partial: true` says `order` covers only PART of a bill — a Flash POS round,
 *   an Edit-panel qty bump, an added line. Both engines then leave the
 *   once-per-bill work alone: legacy skips its packaging pipeline, and v2 skips
 *   the `bill` and `order_type` rule scopes. Tasks 6 and 7 pass it at seven call
 *   sites; the punch and the full cancel pass nothing, because they own the bill.
 * @returns {Promise<{ engine: 'v2'|'legacy' }>}
 */
export async function routeOrderDeduction(order, restaurantId, meta = {}) {
  if (await isInventoryV2(restaurantId)) {
    await applyOrderStock(order, restaurantId, { ...meta, includeOrderScopes: meta.partial !== true });
    return { engine: 'v2' };
  }
  // Legacy: recipes and packaging are two separate pipelines.
  await deductRecipeStock(order.items, restaurantId, { orderId: order._id, performedBy: meta.performedBy });
  if (meta.partial !== true) {
    await deductPackaging(order, restaurantId, { performedBy: meta.performedBy });
  }
  return { engine: 'legacy' };
}

/**
 * Give stock back for an order through whichever engine this outlet is on.
 *
 * @param {object} order - the WHOLE order
 * @param {string|ObjectId} restaurantId
 * @param {{ performedBy?: any, referenceType?: string, partial?: boolean }} meta
 *   `partial: true` — same meaning, in reverse: a per-item void or a dropped line
 *   leaves the bill in place, so neither the legacy packaging restore nor the v2
 *   `bill`/`order_type` scopes are given back. Only a cancel restores everything.
 * @returns {Promise<{ engine: 'v2'|'legacy' }>}
 */
export async function routeOrderRestore(order, restaurantId, meta = {}) {
  if (await isInventoryV2(restaurantId)) {
    await restoreOrderStock(order, restaurantId, { ...meta, includeOrderScopes: meta.partial !== true });
    return { engine: 'v2' };
  }
  await restoreRecipeStock(order.items, restaurantId, { orderId: order._id, performedBy: meta.performedBy });
  if (meta.partial !== true) {
    await restorePackaging(order, restaurantId, { performedBy: meta.performedBy });
  }
  return { engine: 'legacy' };
}
```

`collectOrderDeltas` takes the matching `includeOrderScopes` option (Task 3) and
guards its once-per-order block on it. Building the router without `partial` is
not a cosmetic omission: the seven call sites in Tasks 6 and 7 would still pass
the flag, it would be ignored, and every round and every edit would charge a
whole bill's packaging and bill-scope rules again.

- [ ] **Step 4: Run it, confirm 5/5 pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/stockRouter.test.js`
Expected: PASS — `# pass 5`, `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/stockRouter.js server/src/services/v2/stockRouter.test.js
git commit -m "feat(inventory-v2): flag-gated router between legacy and v2 engines

Every call site talks to this seam, so the wiring is rewritten once while
no outlet's behaviour changes until flags.inventoryV2 is set for it."
```

---

### Task 6: Wire the order lifecycle through the router

**Files:**
- Modify: `server/src/controllers/order.controller.js` (punch paths ~758 and ~1396; cancel ~3008; void ~3540; decrement ~3633)
- Modify: `server/src/controllers/orderApproval.controller.js:35-45`
- Test: `server/src/controllers/v2OrderWiring.test.js`

**Interfaces:**
- Consumes: `routeOrderDeduction` / `routeOrderRestore` (Task 5)
- Produces: no new exports — this rewires existing call sites

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/v2OrderWiring.test.js`. This asserts on the *source*, because the call sites live inside large controllers whose full request path is impractical to stand up here — and the defect being prevented is precisely a call site that still uses a shortcut signature.

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const order = readFileSync(new URL('./order.controller.js', import.meta.url), 'utf8');
const approval = readFileSync(new URL('./orderApproval.controller.js', import.meta.url), 'utf8');

describe('order lifecycle is wired through the stock router', () => {
  it('(a) order.controller no longer calls the legacy engine directly', () => {
    for (const fn of ['deductRecipeStock(', 'restoreRecipeStock(', 'deductPackaging(', 'restorePackaging(']) {
      assert.equal(order.includes(fn), false, `order.controller must not call ${fn} directly — route it`);
    }
  });

  it('(b) order.controller calls the router', () => {
    assert.match(order, /routeOrderDeduction\(/);
    assert.match(order, /routeOrderRestore\(/);
  });

  it('(c) orderApproval routes its restore', () => {
    assert.equal(approval.includes('restoreRecipeStock('), false);
    assert.match(approval, /routeOrderRestore\(/);
  });
});
```

The `{ menuItemId, quantity }` shortcut assertion lives in **Task 7**, which owns
`orderRound.service.js` and `orderReconcile.service.js`. Asserting it here would
be unreachable — this task does not modify either file.

- [ ] **Step 2: Run it, confirm it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/v2OrderWiring.test.js`
Expected: FAIL — tests (a) and (c) fail; the legacy calls are still there. Test
(b) also fails, since the router is not imported yet.

- [ ] **Step 3: Rewire the two punch paths**

In `server/src/controllers/order.controller.js`, replace the import at line 44-46:

```js
import { routeOrderDeduction, routeOrderRestore, isInventoryV2 } from '../services/v2/stockRouter.js';
```

(remove the `deductRecipeStock`/`restoreRecipeStock` and `deductPackaging`/`restorePackaging` imports. Keep `deductItemStock` — it is a module-private function in this file and is still needed for legacy outlets.)

At **both** punch sites, replace the three-call block:

```js
        await deductItemStock(orderItems, restaurantId, io);
        await deductRecipeStock(orderItems, restaurantId, { orderId: order._id, performedBy: req.user?.id });
        await deductPackaging(order, restaurantId, { performedBy: req.user?.id });
```

with:

```js
        // The per-dish counter is the LEGACY sold-out mechanism. It must keep
        // running for outlets still on legacy — removing it would stop their
        // dishes selling out, which is a live behaviour change and exactly what
        // this slice's flag gate exists to prevent. On v2 the rule engine owns
        // sold-out instead, so running both would be the two-owners bug.
        if (!(await isInventoryV2(restaurantId))) {
          await deductItemStock(orderItems, restaurantId, io);
        }
        await routeOrderDeduction(order, restaurantId, { performedBy: req.user?.id });
```

Add `isInventoryV2` to the import from the router.

Passing `order` rather than `orderItems` is the point: the router needs `orderType` for order-type scope and the full lines for variants and modifiers.

- [ ] **Step 4: Rewire cancel, void and decrement**

At the cancel site (~3008), replace the `restoreRecipeStock` + `restorePackaging` pair with:

```js
    await routeOrderRestore(order, restaurantId, { performedBy: req.user?.id });
```

At the void site (~3540), replace `restoreRecipeStock([item], …)` with a single-line order that keeps the item's full context:

```js
      await routeOrderRestore(
        { _id: order._id, orderType: order.orderType, items: [item] },
        restaurantId,
        { performedBy: req.user?.id, partial: true },
      );
```

At the decrement site (~3633), the same shape with a quantity of 1:

```js
      await routeOrderRestore(
        { _id: order._id, orderType: order.orderType, items: [{ ...item.toObject(), quantity: 1 }] },
        restaurantId,
        { performedBy: req.user?.id, partial: true },
      );
```

`partial: true` preserves today's behaviour: a per-item void gives back recipe stock but not the bill's packaging, because the bill still exists. It carries the same meaning on v2, where it also holds back the `bill` and `order_type` rule scopes — handing one bag back per voided line is the same double count as buying one per round, in reverse. Task 7 documents the flag in full.

- [ ] **Step 5: Rewire orderApproval**

In `server/src/controllers/orderApproval.controller.js`, replace the two try/catch
blocks (lines ~35-45) inside its exported `restoreOrderStock` helper with one.

**Keep that export's name and signature.** It is a different function from the v2
service's `restoreOrderStock`, and `roomService.controller.js:10` imports it —
rewiring the body routes room service too, which is intended.

```js
  try {
    await routeOrderRestore(order, restaurantId, { performedBy: opts.performedBy });
  } catch (err) {
    console.error('[orderApproval] stock restore failed (non-fatal):', err.message);
  }
```

and update the imports to `import { routeOrderRestore } from '../services/v2/stockRouter.js';`.

- [ ] **Step 6: Run the wiring test and the legacy suites**

Run:
```bash
cd server && MONGOMS_ARCH=arm64 node --test \
  src/controllers/v2OrderWiring.test.js \
  src/services/recipeDeduction.test.js \
  src/services/restoreRecipeStock.test.js \
  src/services/stockMutator.service.test.js
```
Expected: wiring 3/3 pass; the legacy suites unchanged and green — with the flag off everywhere, the router runs exactly the legacy path.

Also update the two `console.warn` strings at the void and decrement sites, which
still name `restoreRecipeStock`. They are prose, not calls, so test (a) passes
either way — but they would now name a function the file no longer calls.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/controllers/orderApproval.controller.js server/src/controllers/v2OrderWiring.test.js
git commit -m "refactor(inventory-v2): route the order lifecycle through the stock router

Punch, cancel, void, decrement and approval-reject all pass the whole
order now. With flags.inventoryV2 off everywhere this is behaviour-neutral."
```

---

### Task 7: Rounds and reconcile stop dropping context

**Files:**
- Modify: `server/src/services/orderRound.service.js:44`
- Modify: `server/src/services/orderReconcile.service.js:52-72`
- Modify: `server/src/models/v2/StockLog.js` — `referenceType` needs a `reconcile` value **before** Step 4 tags any row with it. `applyStockChange` validates every row before writing, so the missing enum value is not a mislabelled row: it is a `ValidationError` thrown out of `reconcileOrder`, losing the edit. Additive; no existing row or test depends on the old list.
- Modify: `server/src/services/v2/stockRouter.js` — both router functions need the `partial` option Step 3 and Step 4 pass (see below).
- Test: `server/src/services/v2/roundReconcileContext.test.js`

**Interfaces:**
- Consumes: `routeOrderDeduction` / `routeOrderRestore`
- Produces: no new exports

**Every call site in this task is PARTIAL, and must say so.** A round, a qty bump, an
added line, a dropped line — each covers part of a bill that already exists. Without
`partial: true`:

- a **legacy** outlet deducts bill-scope packaging it never deducted before, once per
  round and once per edit — a new side effect on every live outlet;
- a **v2** outlet fires the `bill` and `order_type` rule scopes on every call. Measured:
  one token through a punch, two rounds and one reconcile bump consumed **four** bags and
  **four** tissues where the rules say one per bill. Restore mirrors it — a dropped line
  or a void hands a whole bill's bag back while the bill is still open.

`partial: true` is one flag governing both engines: legacy skips its packaging pipeline,
v2 passes `includeOrderScopes: false` down to `collectOrderDeltas`. Only a whole-order
call — a punch, or a full cancel — passes no flag.

Both files build `{ menuItemId, quantity }` objects, so a round-added Half Dosa deducts a Full Dosa's ingredients, its add-ons deduct nothing, and its packaging is never counted. `orderRound.service.js` also carries a comment promising an abort that could not happen.

**The source assertion moved out of Task 6 is DROPPED, not inherited.** Two reasons,
both established by evidence rather than taste:

1. Its regex ends `\}\s*\]`, which matches `orderReconcile.service.js:52` (`…}], restaurantId`)
   but NOT `orderRound.service.js:45`, which ends `})`. It would have passed
   vacuously for half the task.
2. Task 6's review replayed that style of assertion against nine mutations of the
   real source and six survived, including a guard-polarity flip. Source-text
   assertions here do not earn their place.

Test the behaviour instead — see Step 1.

**The Step 1 test below pins the ENGINE, and passes before and after this task.**
That is deliberate (it proves the engine is not the thing that is broken), but it
is NOT sufficient: it does not touch `addRoundToOrder` or `reconcileOrder`, so it
cannot fail if the rewiring is wrong or absent. Step 1b adds the test that can.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/roundReconcileContext.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, IngredientV2, RecipeV2, MenuItem, ledger, router;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'roundContextTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  ledger = await import('./stockLedger.service.js');
  router = await import('./stockRouter.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    Restaurant.deleteMany({}), IngredientV2.deleteMany({}),
    RecipeV2.deleteMany({}), MenuItem.deleteMany({}),
  ]);
  router.__clearFlagCache();
});

describe('a round-added line keeps its full context', () => {
  it('(a) variant, modifier and order-type scopes all fire on a round add', async () => {
    const r = await Restaurant.create({ name: 'Outlet', flags: { inventoryV2: true } });
    const batter = await ledger.createIngredient(r._id, { name: 'Batter', unit: 'kg', stock: 10 });
    const cheese = await ledger.createIngredient(r._id, { name: 'Cheese', unit: 'kg', stock: 10 });
    const bag = await ledger.createIngredient(r._id, { name: 'Carry bag', unit: 'piece', stock: 100 });

    const mi = await MenuItem.create({
      restaurantId: r._id, name: 'Dosa', price: 90, category: 'Mains',
      modifierGroups: [{ id: 'g1', name: 'Add', options: [{ id: 'o1', label: 'Extra cheese', price: 20 }] }],
    });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(mi._id),
      lines: [{
        ingredientId: batter._id, qty: 100, unit: 'g',
        variants: [{ key: 'half', label: 'Half', qty: 60 }],
      }],
    });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'option', match: 'Extra cheese',
      lines: [{ ingredientId: cheese._id, qty: 30, unit: 'g' }],
    });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'order_type', match: 'delivery',
      lines: [{ ingredientId: bag._id, qty: 1, unit: 'piece' }],
    });

    // The shape a round-add must pass: a whole order, not {menuItemId, quantity}.
    await router.routeOrderDeduction(
      {
        _id: new mongoose.Types.ObjectId(),
        orderType: 'delivery',
        items: [{
          menuItemId: mi._id, quantity: 1, variantKey: 'half',
          selectedModifiers: [{ modifierGroupId: 'g1', optionId: 'o1', label: 'Extra cheese' }],
        }],
      },
      r._id, {},
    );

    const [b, c, g] = await Promise.all([
      IngredientV2.findById(batter._id).lean(),
      IngredientV2.findById(cheese._id).lean(),
      IngredientV2.findById(bag._id).lean(),
    ]);
    assert.equal(b.stock, 9.94, 'the HALF quantity, not the full one');
    assert.equal(c.stock, 9.97, 'the add-on deducted at all');
    assert.equal(g.stock, 99, 'the delivery bag counted');

    const inv = await ledger.verifyLedgerInvariant(r._id);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
  });
});
```

- [ ] **Step 2: Run it, confirm it passes already**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/roundReconcileContext.test.js`
Expected: PASS — this pins the engine's behaviour so the wiring changes below cannot regress it. If it fails, stop: the engine is wrong, not the wiring.

- [ ] **Step 1b: Write the test that actually fails**

In the same file, add cases that drive the REAL `addRoundToOrder` and
`reconcileOrder` with `flags.inventoryV2: true`, against the same variant /
add-on / order-type fixtures:

- a round-added **Half** Dosa deducts the half quantity, not the full one
- its add-on deducts at all
- a reconcile qty increase deducts the delta **with the line's variant honoured**
- a reconcile removal restores what that variant actually consumed

These fail before Steps 3–4 and pass after. Run them and paste the real failure
output before implementing — the engine test in Step 1 cannot substitute for this,
because it never calls either service.

Both services take a hydrated Order doc, so build the fixture with
`Order.create(...)` and pass the doc, not a plain object.

- [ ] **Step 3: Rewire the round-add**

In `server/src/services/orderRound.service.js`, replace the import and the deduction block. The current code maps `newLines` down to `{ menuItemId, quantity }`; pass the lines themselves:

```js
import { routeOrderDeduction } from './v2/stockRouter.js';
```

```js
  // 2. Stock first — a failure here aborts before the items reach the bill.
  //    True ON V2 ONLY: applyOrderStock rethrows. The legacy path still cannot
  //    throw, so for an outlet that has not been cut over this abort remains
  //    aspirational — which is what the original version of this comment
  //    claimed unconditionally, and why it was wrong. Do not restate it
  //    unconditionally here. This is one of the three deduction call sites in
  //    the slice that deliberately do NOT catch — the other two are the qty-bump
  //    and added-line deductions in orderReconcile.service.js. Punch and cancel
  //    do catch, because there the order is already committed.
  //    partial: true — a round joins a bill that already paid for its packaging
  //    and its bill-scope rules at punch, so neither engine charges them again.
  await routeOrderDeduction(
    { _id: order._id, orderType: order.orderType, items: newLines },
    restaurantId,
    { referenceType: 'order', partial: true },
  );
```

- [ ] **Step 4: Rewire reconcile**

In `server/src/services/orderReconcile.service.js`, replace the import with:

```js
import { routeOrderDeduction, routeOrderRestore } from './v2/stockRouter.js';
```

Then replace each of the four shortcut calls, keeping the full item object and only overriding `quantity` where a delta is being applied.

**`item` here is a Mongoose subdocument, so `{ ...item }` DOES NOT WORK.** Verified
empirically: spreading one yields `["__parentArray","__index","$__parent","$__","_doc"]`
— no `menuItemId`, no `variantKey`, nothing the engine reads. It would silently
deduct zero and every assertion about "context preserved" would still pass, because
the context would be absent rather than wrong. Use `item.toObject()` before
spreading, exactly as the decrement site in `order.controller.js` already does.
Passing the bare `[item]` with no spread is fine — property access works on a
subdocument; only the spread is broken.

```js
      try {
        await routeOrderRestore(
          { _id: order._id, orderType: order.orderType, items: [item] },
          restaurantId, { referenceType: 'reconcile', partial: true },
        );
      } catch (e) { /* unchanged handling */ }
```

```js
        await routeOrderDeduction(
          { _id: order._id, orderType: order.orderType, items: [{ ...item.toObject(), quantity: newQty - item.quantity }] },
          restaurantId, { referenceType: 'reconcile', partial: true },
        );
```

```js
        try {
          await routeOrderRestore(
            { _id: order._id, orderType: order.orderType, items: [{ ...item.toObject(), quantity: item.quantity - newQty }] },
            restaurantId, { referenceType: 'reconcile', partial: true },
          );
        } catch (e) { /* unchanged handling */ }
```

```js
    await routeOrderDeduction(
      { _id: order._id, orderType: order.orderType, items: [resolved] },
      restaurantId, { referenceType: 'reconcile', partial: true },
    );
```

- [ ] **Step 5: Run the wiring test plus the legacy suites**

Run:
```bash
cd server && MONGOMS_ARCH=arm64 node --test \
  src/controllers/v2OrderWiring.test.js \
  src/services/v2/roundReconcileContext.test.js \
  src/services/recipeDeduction.test.js
```
Expected: all green — including the Step 1b cases, which failed before Steps 3-4.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/orderRound.service.js server/src/services/orderReconcile.service.js server/src/services/v2/roundReconcileContext.test.js
git commit -m "fix(inventory-v2): rounds and reconcile keep variant and modifier context

Both built {menuItemId, quantity} shortcuts, so a round-added Half Dosa
deducted a Full Dosa's ingredients, its add-ons deducted nothing, and its
packaging was never counted. orderRound's comment promising an abort on
stock failure is now true — the router throws where the legacy path could not."
```

**Cutover notes — known and deliberately NOT fixed in this task.** Both are real,
both are out of scope for a wiring change, and both need to reach whoever cuts an
outlet over:

1. **A v2 reconcile can half-apply and then 500.** The two deduction calls in
   `orderReconcile.service.js` (the qty bump and the added line) are uncaught, and on
   v2 the engine rethrows. So a failure part-way through a multi-line edit leaves
   stock moved for the lines already processed while the bill itself is unchanged —
   and an operator retry re-applies those deltas on top. Legacy is immune only
   because its engine could never throw. This is a transactionality question
   (compensating writes, or an idempotency key on the edit), not a wiring one; it
   belongs with the ledger work, not here. The restore calls are already caught, so
   only the deduction direction is exposed.

2. **An Edit-panel *added* line can never carry `selectedModifiers`.** `resolveLine`
   returns exactly `{ menuItemId, name, price, quantity, variantKey }`, so add-ons on
   a newly added line deduct nothing — even on v2, even though the engine handles
   option scope correctly. Pre-existing and unchanged by this task; the variant does
   survive, which is what Step 1b asserts. `client/src/pages/owner/OrderReconcilePanel.jsx`
   sends exactly those five fields, so the two must stay in sync: widening
   `resolveLine` alone buys nothing until the panel sends modifiers too.

---

### Task 8: Aggregator orders actually deduct

**Files:**
- Create: `server/src/services/v2/aggregatorItems.js`
- Test: `server/src/services/v2/aggregatorItems.test.js`
- Modify: `server/src/controllers/aggregator.webhook.controller.js` (after `Order.create`, ~line 79)

**Interfaces:**
- Consumes: `MenuItem.externalIds.{swiggyItemId,zomatoItemId}`, `routeOrderDeduction`
- Produces: `resolveAggregatorItems(items, restaurantId, vendor) → Promise<{ items: Array, unmapped: Array<{ externalItemId, name }> }>`

Swiggy and Zomato orders deduct **nothing** today. It is not simply a missing call: aggregator lines carry `name`, `quantity`, `price` and `externalItemId` but **no `menuItemId`**, so every deduction path keys off a field that isn't there. They must be resolved through `MenuItem.externalIds` first, and anything unmapped must become a visible alert rather than a silent zero.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/aggregatorItems.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, MenuItem, mod;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'aggItemsTest' });
  MenuItem = (await import('../../models/MenuItem.js')).default;
  mod = await import('./aggregatorItems.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => { await MenuItem.deleteMany({}); });

describe('resolveAggregatorItems', () => {
  it('(a) maps a swiggy item id to its menu item', async () => {
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-123' },
    });
    const { items, unmapped } = await mod.resolveAggregatorItems(
      [{ name: 'Dosa', quantity: 2, externalItemId: 'SW-123' }], RID, 'swiggy',
    );
    assert.equal(unmapped.length, 0);
    assert.equal(String(items[0].menuItemId), String(mi._id));
    assert.equal(items[0].quantity, 2);
  });

  it('(b) maps zomato through its own field', async () => {
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Idli', price: 60, category: 'Mains',
      externalIds: { zomatoItemId: 'ZO-9' },
    });
    const { items } = await mod.resolveAggregatorItems(
      [{ name: 'Idli', quantity: 1, externalItemId: 'ZO-9' }], RID, 'zomato',
    );
    assert.equal(String(items[0].menuItemId), String(mi._id));
  });

  it('(c) does NOT cross vendors — a swiggy id must not match a zomato mapping', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Idli', price: 60, category: 'Mains',
      externalIds: { zomatoItemId: 'X-1' },
    });
    const { items, unmapped } = await mod.resolveAggregatorItems(
      [{ name: 'Idli', quantity: 1, externalItemId: 'X-1' }], RID, 'swiggy',
    );
    assert.equal(items.length, 0);
    assert.equal(unmapped.length, 1);
  });

  it('(d) an unmapped item is reported, not silently dropped', async () => {
    const { items, unmapped } = await mod.resolveAggregatorItems(
      [{ name: 'Mystery', quantity: 3, externalItemId: 'NOPE' }], RID, 'swiggy',
    );
    assert.equal(items.length, 0);
    assert.equal(unmapped.length, 1);
    assert.equal(unmapped[0].externalItemId, 'NOPE');
    assert.equal(unmapped[0].name, 'Mystery');
  });

  it('(e) a mixed order resolves what it can and reports the rest', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-1' },
    });
    const { items, unmapped } = await mod.resolveAggregatorItems(
      [
        { name: 'Dosa', quantity: 1, externalItemId: 'SW-1' },
        { name: 'Ghost', quantity: 1, externalItemId: 'SW-2' },
      ],
      RID, 'swiggy',
    );
    assert.equal(items.length, 1);
    assert.equal(unmapped.length, 1);
  });

  it('(f) an unknown vendor resolves nothing rather than guessing', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
      externalIds: { swiggyItemId: 'SW-1' },
    });
    const { items, unmapped } = await mod.resolveAggregatorItems(
      [{ name: 'Dosa', quantity: 1, externalItemId: 'SW-1' }], RID, 'ubereats',
    );
    assert.equal(items.length, 0);
    assert.equal(unmapped.length, 1);
  });
});
```

- [ ] **Step 2: Run it, confirm it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/aggregatorItems.test.js`
Expected: FAIL — `Cannot find module './aggregatorItems.js'`.

- [ ] **Step 3: Write it**

Create `server/src/services/v2/aggregatorItems.js`:

```js
import mongoose from 'mongoose';
import MenuItem from '../../models/MenuItem.js';

/** Which MenuItem.externalIds field a vendor's ids live in. */
const VENDOR_FIELD = {
  swiggy: 'externalIds.swiggyItemId',
  zomato: 'externalIds.zomatoItemId',
};

/**
 * Turn aggregator order lines into lines the deduction engine can use.
 *
 * Aggregator lines carry name/quantity/price/externalItemId and NO menuItemId,
 * so every deduction path — legacy and v2 alike — keys off a field that is not
 * there and silently deducts nothing. Resolving through MenuItem.externalIds is
 * what makes Swiggy and Zomato sales visible to inventory at all.
 *
 * Vendor mappings are deliberately not interchangeable: a Swiggy id must not
 * match a Zomato mapping, or one aggregator's catalogue would deduct against
 * the other's.
 *
 * @param {Array<{ name?, quantity?, externalItemId? }>} items
 * @param {string|ObjectId} restaurantId
 * @param {string} vendor - 'swiggy' | 'zomato'
 * @returns {Promise<{ items: Array, unmapped: Array<{ externalItemId, name }> }>}
 */
export async function resolveAggregatorItems(items, restaurantId, vendor) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const field = VENDOR_FIELD[String(vendor || '').toLowerCase()];
  const source = Array.isArray(items) ? items : [];

  if (!field) {
    return {
      items: [],
      unmapped: source.map((i) => ({ externalItemId: i.externalItemId || null, name: i.name || null })),
    };
  }

  const ids = [...new Set(source.map((i) => i.externalItemId).filter(Boolean))];
  const matches = ids.length
    ? await MenuItem.find({ restaurantId: rid, [field]: { $in: ids } })
        .select(`_id ${field}`)
        .lean()
    : [];

  const byExternal = new Map();
  for (const m of matches) {
    const key = field === VENDOR_FIELD.swiggy
      ? m.externalIds?.swiggyItemId
      : m.externalIds?.zomatoItemId;
    if (key) byExternal.set(String(key), m._id);
  }

  const resolved = [];
  const unmapped = [];
  for (const line of source) {
    const menuItemId = line.externalItemId ? byExternal.get(String(line.externalItemId)) : null;
    if (!menuItemId) {
      unmapped.push({ externalItemId: line.externalItemId || null, name: line.name || null });
      continue;
    }
    resolved.push({ ...line, menuItemId, quantity: Number(line.quantity) || 1 });
  }

  return { items: resolved, unmapped };
}
```

- [ ] **Step 4: Run it, confirm 6/6 pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/aggregatorItems.test.js`
Expected: PASS — `# pass 6`, `# fail 0`.

- [ ] **Step 5: Wire it into the webhook**

In `server/src/controllers/aggregator.webhook.controller.js`, add the imports:

```js
import { resolveAggregatorItems } from '../services/v2/aggregatorItems.js';
import { routeOrderDeduction, routeOrderRestore } from '../services/v2/stockRouter.js';
```

**Do NOT add an `AggregatorAlert` import — it is already there at line 13.** A second
`import AggregatorAlert` in the same module is a duplicate declaration: a SyntaxError
that stops the server booting.

Immediately after the `const newOrder = await Order.create({ … })` call, add:

```js
      // Aggregator sales have never reached inventory: these lines carry an
      // externalItemId and no menuItemId, so every deduction path keyed off a
      // field that was not there. Resolve, then deduct through the same router
      // every other channel uses.
      try {
        const { items: resolvedItems, unmapped } = await resolveAggregatorItems(
          orderItems, restaurantId, vendorLower,
        );
        if (resolvedItems.length) {
          await routeOrderDeduction(
            { _id: newOrder._id, orderType: 'delivery', items: resolvedItems },
            restaurantId,
            { referenceType: 'order' },
          );
        }
        for (const u of unmapped) {
          await AggregatorAlert.create({
            restaurantId,
            orderId: newOrder._id,
            type: 'unmapped_item',
            payload: {
              vendor: vendorLower,
              externalItemId: u.externalItemId,
              name: u.name,
              reason: 'not mapped to a menu item, so its stock was not deducted',
            },
          });
        }
      } catch (err) {
        // Never fail the webhook over stock — the aggregator would retry the
        // order and we would duplicate it. The alert above is the record.
        console.error('[aggregator] stock deduction failed:', err.message);
      }
```

`AggregatorAlert` has exactly `restaurantId · orderId · type · payload · dismissedAt`
— **no `vendor` and no `message`.** Mongoose runs strict by default, so those two
would have been dropped without an error and the operator would have seen a bare
`unmapped_item` naming nothing. Everything descriptive goes in `payload`.
`'unmapped_item'` is in the type enum; do not add a new enum value.

- [ ] **Step 5b: A rejected aggregator order must give the stock back**

Deducting on create without this is a one-way ratchet: every Swiggy rejection
silently eats its ingredients, and stock only ever falls.

`reportOrderStatus` in the same file sets `order.status = 'cancelled'` inline when
`statusCode === 6` (~line 202). It does not go through `cancelOrder`, so none of
Task 6's restore wiring reaches it. Restore there, resolving the lines the same way:

```js
  } else if (statusCode === 6) {
    order.status = 'cancelled';
    // A rejection has to unwind the deduction made when the order arrived, or
    // aggregator stock only ever falls. This is NOT cancelOrder — that handler
    // is never reached on this path.
    try {
      const { items: resolvedItems } = await resolveAggregatorItems(
        order.items, restaurantId, order.externalVendor,
      );
      if (resolvedItems.length) {
        await routeOrderRestore(
          { _id: order._id, orderType: order.orderType, items: resolvedItems },
          restaurantId, { referenceType: 'order_cancel' },
        );
      }
    } catch (err) {
      console.error('[aggregator] stock restore on reject failed:', err.message);
    }
  }
```

Test it: an order that deducted on arrival and is then rejected leaves stock exactly
where it started. Assert on the round trip, not on either half alone.

Note the asymmetry with `pending_approval`: an aggregator order deducts the moment it
arrives, before any operator accepts it. That matches how a dine-in punch behaves and
is what makes the reject restore necessary.

- [ ] **Step 6: Run the aggregator suites**

Run:
```bash
cd server && MONGOMS_ARCH=arm64 node --test \
  src/services/v2/aggregatorItems.test.js \
  src/controllers/aggregator.webhook.controller.test.js
```
Expected: both green. The webhook test is vitest-style in some repos — if `node --test` reports "no test suite", run it via `npx vitest run src/controllers/aggregator.webhook.controller.test.js` instead and say which you used.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/v2/aggregatorItems.js server/src/services/v2/aggregatorItems.test.js server/src/controllers/aggregator.webhook.controller.js
git commit -m "fix(inventory-v2): Swiggy and Zomato orders finally deduct stock

Aggregator lines carry externalItemId and no menuItemId, so every
deduction path keyed off a missing field and silently deducted nothing.
Resolve through MenuItem.externalIds, deduct through the shared router,
and raise an unmapped_item alert for anything that cannot be resolved."
```

**Deviations from the plan as written, both deliberate:**

1. **`OrderItemSchema` gained `externalItemId`.** The webhook already set it on
   every aggregator line, but strict mode dropped it, so a stored aggregator
   order identified its dishes by nothing at all and Step 5b's re-resolve found
   zero lines every time.

2. **The resolved `menuItemId` is persisted on the line too, at arrival.** Step
   5b re-resolved at reject time, which only ever fixed the Dyno 5→6 path.
   Every *other* death path — `cancelOrder`, the drawer's Reject
   (`orderApproval.rejectOrder`), room-service reject — hands raw `order.items`
   to `routeOrderRestore`, so with no `menuItemId` on the line nothing
   item-level came back. That is the common path, not an edge case: orders land
   as `pending_approval` unless the outlet opted into `settings.aggregator.autoAccept`
   (default off), and `OrderDetailDrawer.jsx` offers Approve/Reject on any
   `pending_approval` order with no source check. Persisting the id at arrival
   is also what `aggregatorSync.ingestOne` has always done, and it does not push
   aggregator sales into any new read model — `todaySummary`'s `topItems` already
   groups them as `{ menuItemId: null, name }`, and the id merges those rows
   rather than creating them. Step 5b's re-resolve is gone as a result: the Dyno
   6 path is now an ordinary whole-order restore.

**Cutover notes — known and deliberately NOT fixed in this task:**

1. **Dyno `0 → 6` is still refused.** `VALID_TRANSITIONS` has no entry for code
   0, so a customer who cancels on Swiggy *before* the operator accepts gets a
   `sync_failed` alert and the order sits at `pending_approval` forever with its
   stock still deducted. Changing the accepted transition set is a Dyno contract
   question, not an inventory one, and it belongs with whoever confirms the 5/6
   placeholder codes with Dyno. The leak is recoverable in the meantime: the
   drawer's Reject on that `pending_approval` order now restores the stock.

2. **A restore recomputes from today's mappings.** Editing a dish's
   `externalIds` (or its recipe) between arrival and rejection over- or
   under-restores, because `restoreOrderStock` is the rules' inverse rather than
   a replay of the stored deduction. Inherent to the engine's design and
   documented on `restoreOrderStock` itself; it is not aggregator-specific.

3. **`aggregatorSync.service.test.js` is a pre-existing flake.** It sleeps a
   hard-coded 20 ms waiting on a fire-and-forget call; it fails roughly 1 run in
   3 at HEAD and 1 in 6 at `af61b5c7`, i.e. before this slice touched anything.
   Not caused here, not fixed here.

4. **`stockAppliedAt` is written and read only on the aggregator paths.**
   Aggregator orders never deducted anything before this slice, so an aggregator
   order carrying no marker provably consumed nothing and must not be
   "restored". Every other channel has deducted at punch for years and its
   in-flight orders carry no marker, so gating those on it would stop restoring
   stock that really was taken. Widening the gate needs a backfill first.

5. **`updateOrderStatus` still has no terminal-status guard.** It accepts a PATCH
   to `cancelled` on an already-rejected order, which is how the double-restore
   was reachable in the first place. The `stockRestoredAt` claim makes the stock
   consequence harmless, but the status churn itself (and the `dynoStatusCode = 5`
   it parks on a dead order) is untouched.

---

### Task 9: One owner for sold-out, per outlet

**Files:**
- Test: `server/src/services/v2/soldOutOwnership.test.js`
- Modify: `server/src/controllers/order.controller.js` (a comment on `deductItemStock` only)
- Modify: `server/src/services/cron.service.js` (a comment on `startStockResetCron` only)

**Interfaces:**
- Consumes: `isInventoryV2` (Task 5)
- Produces: no new exports

Two systems write `MenuItem.isAvailable`: `deductItemStock` force-sets it from a per-dish counter, while the ingredient engine sets it from stock. Whichever ran last wins.

**An earlier draft of this task deleted the legacy counter outright. That was wrong, and Task 5's review caught it.** For an outlet still on legacy, that counter *is* the sold-out mechanism, and the midnight cron's `isAvailable: true` reset is what lets a sold-out dish come back tomorrow. Deleting either would stop legacy outlets' dishes selling out, or strand them sold out forever — a live behaviour change, which is precisely what this slice's flag gate exists to prevent.

The two systems are not in conflict *within one outlet* once Task 6's guard is in place: legacy outlets run the counter, v2 outlets run the rule engine, never both. That mutual exclusion is what this task pins. The legacy counter and its cron are deleted in **Slice 7**, once the last outlet has cut over.

**One half of that is false as written, and this task must fix it, not document it.**
`startStockResetCron` (`cron.service.js:494`) is a single platform-wide `updateMany`:

```js
{ stockTrackingEnabled: true, dailyStock: { $gt: 0 } }
```

No `restaurantId` filter, no flag check. Verified: `migrate-inventory-v2.js` never clears
`stockTrackingEnabled`, and `menu.controller.js:341` still lets an owner set it. So a
cut-over outlet carrying any dish with `stockTrackingEnabled: true` gets
`isAvailable: true` force-set at midnight — overriding whatever the v2 rule engine
decided. That is the two-owners bug exactly, and **Task 6's guard does not prevent it**:
the guard is on the punch path, and this is a cron.

So Task 9 gains real work: the reset must skip outlets on v2. Everything else about
"do not delete the legacy mechanism" stands.

**And read "STOP — cutover preconditions" at the top of this plan before setting the
flag anywhere.** Skipping v2 outlets is right, but it does not hand `isAvailable` to the
rule engine — nothing under `services/v2/` writes that field yet. It leaves the field
with no writer on a cut-over outlet. That is fine while the flag is off everywhere,
which is the whole slice; it is not fine the moment someone turns it on.

Note for a later slice, not this one: `menu.controller.js` will still happily enable
`stockTrackingEnabled` on a v2 outlet. Harmless once the cron skips them — the counter
is only *written* on the guarded punch path — but it is a confusing switch to leave
in the UI. Slice 5 owns the menu screens.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/soldOutOwnership.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { readFileSync } from 'node:fs';

let mongod, Restaurant, router;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'soldOutOwnerTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  router = await import('./stockRouter.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Restaurant.deleteMany({});
  router.__clearFlagCache();
});

function ownerFixture() {
  return {
    name: 'Owner',
    email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999',
    passwordHash: 'x',
  };
}

describe('sold-out has exactly one owner per outlet', () => {
  // (a) and (b) below duplicate stockRouter.test.js. Keep them only if you can
  // say what they add; otherwise drop them and lead with (c).
  it("(a) a legacy outlet routes to the legacy engine, so its per-dish counter still governs", async () => {
    const r = await Restaurant.create({ name: 'Legacy', owner: ownerFixture() });
    assert.equal(await router.isInventoryV2(r._id), false);
  });

  it('(b) a v2 outlet routes to the rule engine', async () => {
    const r = await Restaurant.create({
      name: 'Cut over', owner: ownerFixture(), flags: { inventoryV2: true },
    });
    assert.equal(await router.isInventoryV2(r._id), true);
  });

  // (c) and (d) are BEHAVIOURAL, not source-text. Task 6's review replayed
  // source assertions against nine mutations of the real source and six
  // survived — including a guard-polarity flip. Do not assert on file contents.

  it('(c) the midnight reset leaves a v2 outlet alone', async () => {
    // The real two-owners bug, and Task 6's guard does NOT cover it: the guard
    // is on the punch path, this is a cron. Seed TWO outlets — one legacy, one
    // v2 — each with a sold-out, stock-tracked dish, run the reset body, and
    // assert the legacy dish came back and the v2 dish did not.
  });

  it('(d) the midnight reset still revives a legacy outlet, or dishes strand sold out forever', async () => {
    // The other half. Whatever excludes v2 outlets must not exclude legacy ones.
  });
});
```

Extract the cron's `updateMany` into an exported function so the body can be
driven directly — `cron.schedule` is not something a test should wait on.

- [ ] **Step 2: Run it, confirm it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/soldOutOwnership.test.js`
Expected: FAIL — both assertions.

- [ ] **Step 3: Document why the legacy counter stays**

Do **not** delete anything. Add a comment above `async function deductItemStock(…)` in `server/src/controllers/order.controller.js`:

```js
/**
 * LEGACY sold-out mechanism: a per-dish counter (MenuItem.stockRemaining),
 * decremented per sale and reset nightly by startStockResetCron.
 *
 * Still live, and deliberately so. For an outlet not yet on inventory v2 this
 * IS how dishes sell out; deleting it would silently stop that. Its call site
 * is guarded by isInventoryV2, so it never runs alongside the v2 rule engine —
 * the two-owners bug was both mechanisms writing isAvailable for one outlet,
 * not the existence of two mechanisms across different outlets.
 *
 * Retires in Slice 7, once the last outlet has cut over.
 */
```

- [ ] **Step 4: Make the reset cron skip v2 outlets — this is the real fix**

In `server/src/services/cron.service.js`, extract the reset body into an exported
function (so it is testable without `cron.schedule`) and exclude cut-over outlets:

```js
/**
 * Resets the legacy per-dish counter and clears yesterday's sold-out marks.
 * For a LEGACY outlet this is what lets a dish that sold out come back the next
 * day — removing the isAvailable reset would strand it sold out forever.
 *
 * v2 outlets are excluded. The original query had no restaurant filter at all,
 * so a cut-over outlet still carrying stockTrackingEnabled dishes (migration
 * never clears the field, and the menu editor still sets it) had isAvailable
 * force-set to true at midnight, overriding the rule engine. That is the
 * two-owners bug; Task 6's guard does not reach it, because that guard is on
 * the punch path and this is a cron.
 *
 * Retires in Slice 7 with deductItemStock.
 */
export async function resetDailyStock() {
  const v2 = await Restaurant.find({ 'flags.inventoryV2': true }).select('_id').lean();
  const query = { stockTrackingEnabled: true, dailyStock: { $gt: 0 } };
  if (v2.length) query.restaurantId = { $nin: v2.map((r) => r._id) };
  return MenuItem.updateMany(query, [
    { $set: { stockRemaining: '$dailyStock', isAvailable: true, unavailableReason: null } },
  ]);
}
```

`startStockResetCron` then just schedules it, keeping its existing try/catch and
log line. Check whether `Restaurant` is already imported in `cron.service.js`
before adding an import — a duplicate declaration is a SyntaxError, and that
exact trap was live in Task 8's plan.

- [ ] **Step 5: Run it plus the order suites**

Run:
```bash
cd server && MONGOMS_ARCH=arm64 node --test \
  src/services/v2/soldOutOwnership.test.js \
  src/controllers/v2OrderWiring.test.js \
  src/services/stockMutator.service.test.js
```
Expected: all green.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/services/cron.service.js server/src/services/v2/soldOutOwnership.test.js
git commit -m "docs(inventory-v2): pin one sold-out owner per outlet

deductItemStock force-set MenuItem.isAvailable from a per-dish counter
while recomputeAvailability set it from ingredient stock — whichever ran
last won. The midnight cron then set every tracked item back to available
regardless of whether its ingredients existed."
```

---

### Task 10: The read model stops disagreeing with the engine

**Files:**
- Modify: `server/src/controllers/unifiedInventory.controller.js:105-118`
- Test: `server/src/controllers/unifiedInventoryServable.test.js`

**Interfaces:**
- Consumes: `servableFromLines` (Task 2)
- Produces: no new exports

`maxServable` is computed with the raw recipe quantity and no unit conversion, so a 200 g line against a kg ingredient reads `floor(stock/200)` instead of `floor(stock/0.2)` — a factor of 1000. The page contradicts what the engine will actually do.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/unifiedInventoryServable.test.js`:

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { servableFromLines } from '../services/v2/servable.js';

describe('unified inventory maxServable uses the shared calculation', () => {
  it('(a) 200g lines against 2kg of stock yield 10 portions, not 0', () => {
    const id = 'ing-1';
    const map = new Map([[id, { stock: 2, unit: 'kg', isActive: true }]]);
    assert.equal(servableFromLines([{ ingredientId: id, qty: 200, unit: 'g' }], map), 10);
  });

  // (b) is BEHAVIOURAL, not source-text. Task 6's review replayed source
  // assertions against nine mutations of the real source and six survived;
  // Task 9's suite then let the single most dangerous prod mutation through.
  // Do not assert on file contents.

  it('(b) the endpoint reports the same servable count the engine would honour', async () => {
    // Seed a real outlet: an Ingredient in kg with 2 kg of stock, a Recipe whose
    // line is 200 g, and a MenuItem linked to it. Call the unified endpoint and
    // assert linkedDishes[0].maxServable === 10.
    //
    // Before the fix this reads 0 (floor(2 / 200)) — a factor of 1000 — so the
    // test fails on the number, not on the presence of an import.
  });
});
```

- [ ] **Step 2: Run it, confirm (b) fails on the NUMBER**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/unifiedInventoryServable.test.js`
Expected: (a) passes, (b) fails with `0 !== 10`. If it fails for any other reason —
a missing fixture field, a 500 — fix the test until it fails for the right reason
before touching the controller.

- [ ] **Step 3: Use the shared helper**

In `server/src/controllers/unifiedInventory.controller.js`, add the import:

```js
import { servableFromLines } from '../services/v2/servable.js';
```

Replace the `linked` mapping block so each dish's servable count is computed from the recipe's whole line set with unit conversion, rather than from one line's raw quantity:

```js
      const linked = perUnitRecipes.map(({ recipe, menuItem }) => {
        // Shared with the deduction engine. The previous inline version used
        // the raw line quantity with no unit conversion, so a 200g line against
        // a kg ingredient read 1000x too low and the page contradicted what the
        // engine would actually do.
        const lines = (recipe.ingredients || []).map((x) => ({
          ingredientId: x.ingredientId, qty: x.quantity, unit: x.unit,
        }));
        const byId = new Map(
          (recipe.ingredients || []).map((x) => {
            const ref = ingredients.find((z) => String(z._id) === String(x.ingredientId));
            return [String(x.ingredientId), { stock: ref?.currentStock || 0, unit: ref?.unit, isActive: true }];
          }),
        );
        const n = servableFromLines(lines, byId);
        return {
          menuItemId: String(menuItem._id),
          name: menuItem.name,
          isAvailable: menuItem.isAvailable,
          availabilityMode: menuItem.availabilityMode,
          maxServable: Number.isFinite(n) ? n : null,
        };
      });
```

- [ ] **Step 4: Run it, confirm 2/2 pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/unifiedInventoryServable.test.js`
Expected: PASS — `# pass 2`, `# fail 0`.

- [ ] **Step 5: Run the whole v2 suite**

Run:
```bash
cd server && MONGOMS_ARCH=arm64 node --test \
  src/models/v2/Ingredient.test.js src/models/v2/Recipe.test.js src/models/v2/StockLog.test.js \
  src/services/v2/stockLedger.service.test.js src/services/v2/servable.test.js \
  src/services/v2/orderScopes.test.js src/services/v2/orderStock.service.test.js \
  src/services/v2/stockRouter.test.js src/services/v2/roundReconcileContext.test.js \
  src/services/v2/aggregatorItems.test.js src/services/v2/soldOutOwnership.test.js \
  src/scripts/migrate-inventory-v2.test.js src/scripts/set-inventory-v2-flag.test.js \
  src/controllers/v2OrderWiring.test.js src/controllers/unifiedInventoryServable.test.js
```
Expected: `# fail 0` across all files.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/unifiedInventory.controller.js server/src/controllers/unifiedInventoryServable.test.js
git commit -m "fix(inventory-v2): the inventory page stops disagreeing with the engine

maxServable used the raw recipe quantity with no unit conversion, so a
200g line against a kg ingredient read 1000x too low. Both sides now call
the same servableFromLines."
```

---

## Done when

- Every order channel — POS, PWA, kiosk, round-adds, reconcile **and Swiggy/Zomato** — deducts through one entry point that receives the whole order.
- A deduction failure writes an `InventoryAlert` the owner can see, and rethrows so callers can decide.
- `MenuItem.isAvailable` has **exactly one** writer per outlet — the legacy mechanisms for a legacy outlet, and `services/v2/recomputeAvailability.js` for a v2 one. All three legacy routes to the field (the per-dish counter on the punch path, the midnight cron plus `resetAllStock`, and `recomputeAvailability` in `stockMutator.service.js`) stand down for a v2 outlet; the v2 writer refuses to touch a legacy one. Both legacy mechanisms retire in Slice 7.
- The inventory page's `maxServable` and the engine's `servable()` are the same function.
- `flags.inventoryV2` has a writer, and the migration CLI exits cleanly when it refuses.
- With the flag off — which is every outlet — behaviour is unchanged and the legacy suites are green.

### Task 11: The v2 engine publishes sold-out

**Files:**
- Modify: `server/src/services/v2/stockLedger.service.js` (after `applyStockChange` commits)
- Create: `server/src/services/v2/recomputeAvailability.js`
- Modify: `server/src/scripts/set-inventory-v2-flag.js` (clear stale marks on cutover)
- Test: `server/src/services/v2/soldOutV2.test.js`

**Interfaces:**
- Consumes: `servable` / `servableFromLines` (Task 2), `RecipeV2`, `IngredientV2`
- Produces: `recomputeAvailabilityV2(restaurantId, ingredientIds) → Promise<{ changed: [] }>`

**DONE.** Both cutover preconditions at the top of this plan are satisfied; see that
section for what closed each and for the known limits (scope coverage and `stockLink`;
the combo limit listed there is closed by Task 12) that a cutover decision has to weigh.

**This task was missing from the plan and was the reason Slice 2 could not be cut over.**
Task 9's review established it: `grep -rn "isAvailable" server/src/services/v2/` (minus
tests) returned nothing. The engine deducted correctly across six scopes and then told
nobody. Meanwhile Task 9 stopped the midnight cron force-setting the field on v2
outlets — correctly — so on a cut-over outlet `isAvailable` had **no writer at all**.
The spec's "the engine is sole owner of sold-out" (§6) was simply not true yet.

Mirror the legacy contract exactly, because the consumers already exist and must not
learn a second protocol. `recomputeAvailability` in `stockMutator.service.js` is the
reference: it computes `maxServable` per linked MenuItem, flips `isAvailable`, skips
manual-mode dishes, and emits `menu:availability_changed`. Read it before writing this.

Requirements:

- Runs after `applyStockChange` has committed, for the ingredients it touched — never
  before, or a failed write would flip a menu.
- Uses the shared `servable()` from Task 2. No second copy of the maths; that is the
  defect Task 10 is fixing one file away.
- **Respects `availabilityMode`.** A `manual` dish keeps the owner's intent, exactly as
  legacy does. Getting this wrong overrides a deliberate human decision.
- Emits `menu:availability_changed` with the same payload shape the PWA, dashboard and
  KDS already consume.
- A failure here must not fail the stock write. The ledger is the source of truth; the
  flag is derived and can be recomputed.

Then close the second half of the cutover gate: `set-inventory-v2-flag.js` must clear
stale `isAvailable: false / unavailableReason: 'sold_out'` marks when it sets the flag,
or the cut-over outlet inherits yesterday's legacy sold-outs permanently. Do not clear a
`manual` unavailability — that is the owner's, not the counter's.

Test behaviourally: deduct an ingredient to below one portion and assert the dish goes
unavailable and the event fires; restore it and assert it comes back; pin that a
`manual` dish is untouched in both directions; and assert a cutover clears a stale
`sold_out` mark but leaves a manual one.

**Both cutover preconditions at the top of this plan are satisfied by this task.** When
it is done, delete that STOP section's blocking language and record what satisfied it.

**As built.** Created `server/src/services/v2/recomputeAvailability.js`
(`recomputeAvailabilityV2`) and hooked it into `applyStockChange` after both writes
commit; created `server/src/services/v2/inventoryFlag.js`, which now holds the memoised
`isInventoryV2` read that `stockRouter.js` re-exports — extracted so the availability
writer can share one cache without closing an import cycle
(router → orderStock → ledger → router). `set-inventory-v2-flag.js` clears stale
sold-out marks on the way in and reports `clearedSoldOut`.

Three deviations, each with reasoning:
1. The recompute returns legacy's `{ affectedMenuItemIds, changes }`, not the
   `{ changed: [] }` in the Interfaces line above — the task body's "mirror the return
   shape" is the stronger instruction and the two disagreed.
2. It also maintains `unavailableReason` (`'sold_out'` on darken, `null` on revive).
   Legacy leaves it stale, which is how a dish ends up dark with no explanation on the
   customer menu; writing it also keeps the cutover sweep's own predicate meaningful
   for marks that v2 itself made. **Narrowed after review:** `MenuItemDrawer.jsx` exposes
   `unavailableReason` as a free-text box that does **not** set `availabilityMode`, so a
   dish can sit in `auto` mode carrying a sentence a human wrote ("Back on Monday"). The
   engine now rewrites the field only where its current value is one of the two platform
   markers (`'sold_out'`, `'manual'`) or empty; anything else is left exactly as found,
   in both directions.
3. It keeps legacy's auto-disable gate (`flags.unifiedInventory` OR
   `settings.inventory.autoDisableOnZeroStock`), per spec §6: availability "stays behind
   the per-outlet auto-disable setting, defaulting off on migration so no outlet's menu
   changes the day it cuts over". An outlet therefore keeps whatever it had opted into
   across the cutover, and an owner who never asked for auto-darkening does not get it
   as a side effect of the flag. With the gate off the recompute runs in shadow: it
   computes the flip, logs it, and changes nothing. **Consequence caught in review:** for
   the default outlet shape this gate is what makes cutover *remove* sold-out rather than
   re-home it, because the other legacy mechanism is ungated and Tasks 6/9 have already
   stood it down. The gate stays — it is what the spec asks for — and the cutover script
   refuses that combination instead. See Precondition 3 at the top of this plan.

Then, from the same review:

4. **Availability is judged on ANY variant, not the base quantity.**
   `isServableAnyVariant` in `servable.js` collects every `{ key, label }` descriptor the
   rule's lines mention and asks `servableFromLines` once per descriptor, exactly as
   legacy folds (`stockMutator.service.js:210-234`). Passing no variant read the base
   `qty`, and legacy `Recipe.ingredients[].quantity` is `required` so the migration always
   carries one across — every `variants[]` row on every migrated dish was silently
   ignored, and a Biryani with 80 g of rice left read `sold_out` while the kitchen could
   still cook the Half. Self-contradictory as well as a lost sale: `orderScopes.js:121`
   resolves the ordered variant, so the engine would then deduct 60 g for a Half it had
   just taken off the menu.
5. **The "nothing happened" result is a fresh object per call**, not a shared
   module-level literal handed out from six paths by reference.
6. **The cutover sweep clears, announces and re-derives** — see Precondition 2 above.

---

### Task 12: Combos resolve from their components

**Files:**
- Modify: `server/src/services/v2/servable.js`
- Modify: `server/src/services/v2/recomputeAvailability.js`
- Modify: `server/src/controllers/unifiedInventory.controller.js`
- Test: `server/src/services/v2/comboServable.test.js`

**Interfaces:**
- Consumes: `servableFromLines`, `isServableAnyVariant` (Tasks 2, 11)
- Produces: `comboServable(comboItems, servableByItem) → number`

Spec §236 requires `servable()` to resolve "combos from components". It does not, and
the migration creates no rule for a combo `MenuItem` — a combo carries `isCombo: true`
and `comboItems[]`, not a recipe of its own. So on v2 a combo never goes sold out even
when a component is unmakeable.

**The legacy baseline is weaker than it looks, and that matters for what "parity" means
here.** `stockMutator.service.js:337` re-reads component `isAvailable` from the database
*before* its own `bulkWrite` at step 6, so it always sees pre-flip values. Verified:
legacy does NOT darken a combo when a single component flips, does NOT revive it when
the component comes back, and darkens only when a *sibling* component was already dark.
So the v2 gap is a regression in that narrow case — not "any outlet selling combos" —
and the fix should be better than legacy, not bug-compatible with it.

- Add `comboServable(comboItems, servableByItem)`: the `min` across components. A
  component with no entry is not a constraint (it has no rule, so it is not gated) —
  reuse the `Infinity`-means-ungated convention from `servable()` rather than inventing
  a second one.
- In `recomputeAvailabilityV2`, run a **second pass after the leaf pass**, keyed off the
  `nextIsAvailable` values just computed **in memory**. Do not re-read from the database
  — that stale read is precisely what makes legacy's version inert. One extra
  `MenuItem.find` for the combos; batching must stay constant, which Task 11's review
  measured and pinned.
- Respect `availabilityMode === 'manual'` on the combo itself, exactly as leaves do.
- Combos one level deep, as legacy. A combo containing a combo is out of scope; make it
  terminate rather than recurse, and say so in a comment.

Also close the variant hole Task 11's fix surfaced one file away:
`unifiedInventory.controller.js:135` calls `servableFromLines` with no variant, so a
variant dish's displayed `maxServable` is computed on the base quantity and now
disagrees with the menu flag the engine sets. It is a different question from Task 11's
(portions of one variant, versus is-it-makeable-at-all), so decide what the page should
show and say why — but the page and the engine must stop contradicting each other.

Then remove the combo caveat from the preconditions section.

**As built.** `comboServable(comboItems, servableByItem)` added to `servable.js` — the
min across components, in `servable()`'s own `Infinity`-means-ungated convention, with a
component's `quantity` dividing its portions. `recomputeAvailabilityV2` gained a combo
pass that runs after the leaf pass off an in-memory `leafAnswer` map; the combo lookup is
issued in `Promise.all` with the ingredient read (both depend only on `rules`), and the
components come back in the SAME find as the ruled dishes.

Measured with `mongoose.set('debug')`, counting driver ops on a pass that flips:

| fixture | ops |
|---|---|
| 1 dish, no combos (Task 11 baseline) | `recipes_v2.find`, `ingredients_v2.find`, `menuitems.find` ×2, `restaurants.findOne`, `menuitems.bulkWrite` = **6** |
| 25 dishes × 20 combos | + `recipes_v2.find` (the combos' own rules) = **7** |
| 50 dishes × 40 combos | **7** — identical |
| 25 × 20, every combo carrying its own rule on an ingredient that did NOT move | + `ingredients_v2.find` (top-up) = **8** |

Two more than Task 11 at worst, and flat in both dishes and combos: doubling the fixture
does not move the count. `comboServable.test.js` (q) pins that by measuring twice.

**Amended by the closing pass (finding I6):** one further `menuitems.find` — the combos
holding the combos above — so the rows with combos read 8 and 9 rather than 7 and 8, and
(q) now pins `{ rules: 2, ingredients: 1, menu: 3 }`. Still flat: it is one query per
level, not one per combo, and the doubling assertion is unchanged and still the point.
The row with no combos is untouched; the extra query is skipped when nothing in the blast
radius is a combo.

Six decisions worth recording:

1. **The combo pass is keyed on every dish being re-judged, not only the ones that flip.**
   The answer is composed in memory, so the combo set must be known before the leaf pass
   runs. Re-deciding an unchanged combo writes nothing (the flip is compared against the
   stored flag) and heals one that drifted. Legacy gates on `changes`, which is part of
   why its combo handling is so situational.
2. **A LEAF component the leaf pass did not judge contributes its published flag**, read
   from the same widened find. That is what keeps the sibling-already-dark case — the one
   thing legacy gets right — working: a combo does not revive because one part came back.
   A component whose document is gone contributes 0; a combo cannot be assembled from a
   dish that no longer exists.

   The argument for reading a published flag is "nothing in this pass changed it", and
   that is only true of a leaf. A component that is **itself a combo** may be one this
   very pass is about to darken, and reading its pre-flip flag published an outer combo
   as available in the same `bulkWrite` that took its inner combo off the menu. So the
   combo pass runs in two rounds: round one judges every combo from leaf answers and
   published flags, round two re-judges it with round one's verdicts substituted in for
   any component that is a combo. Exactly two rounds — that is what keeps it one level
   deep, and what makes a self-referential combo, or an A-holds-B-holds-A pair, terminate
   instead of spinning. `comboServable` itself stays non-recursive; depth is the
   caller's to choose, and its docblock now says so instead of promising one level.
3. **A combo that carries its own item-scope rule is gated by BOTH** its rule and its
   components, and the leaf pass defers it rather than deciding it twice — deciding it
   in both would put one dish into `changes` and `affectedMenuItemIds` twice, and both
   go out through the debounced emitter.

   The justification recorded here at first was **wrong** and is corrected: it claimed
   `orderScopes` resolves a combo line into the combo's own item scope PLUS each
   selected component's, so a punch consumes both. Measured, it does not. `orderScopes`
   reaches component item scopes only through `line.comboSelections`, which is the
   **build-your-combo** (`ComboTemplate`) path — and `order.controller.js:260` rejects a
   line carrying both `comboTemplateId` and `menuItemId`, so such a line has no
   `MenuItem` for this pass to gate at all. `MenuItem.isCombo` + `comboItems[]` and
   `comboSelections` are disjoint features; a fixed-combo punch produces deltas for the
   combo's own rule only.

   The gating stays, on the real justification: spec §236 requires a combo to resolve
   from its components, and the minimum of the two is the conservative reading. Selling
   a combo whose parts are gone is the failure that matters; a combo left dark that
   could have been assembled is a lost sale, not a broken promise to a customer.

   The **own-rule verdict is read from the combo's own rule explicitly**, via a
   `RecipeV2.find` keyed on the combo ids, never inferred from a gap in `leafAnswer`.
   `rules` holds only rules touching an ingredient that moved, so a gap means "has no
   rule" and "has a rule nobody re-evaluated" equally — and reading it as the first put
   a combo with 0 g of cake in it back on the menu the moment a component restocked. Its
   ingredients are topped up with a conditional second `ingredients_v2.find`, empty
   whenever the own rule's ingredients are the ones that moved.

   The same ambiguity has a second face: the combos query was keyed on
   `comboItems.menuItemId` alone, so a combo whose OWN rule moved while no component's
   did was absent from the result set entirely — the combo pass never ran for it and the
   leaf pass published it on its own rule alone, over a dark component. The query is now
   `$or: [{ _id: { $in: menuItemIds } }, { 'comboItems.menuItemId': { $in: menuItemIds } }]`,
   still one query, and "gated by BOTH" now holds in either single-move direction.
4. **Combo flips are announced with `reason: 'combo'`**, legacy's own label, via a second
   `emitAvailabilityChange` call — the emitter buckets per restaurant and debounces, so
   the two calls merge into one payload carrying each dish's own reason.
5. **The unified-inventory variant hole is closed by making the page ask the dish-level
   question.** `servableAnyVariant(lines, ingredientById)` returns the most portions of
   ANY size the rule still yields, and `isServableAnyVariant` is now defined as
   `servableAnyVariant(...) > 0` — literally one function, so the page's number is > 0
   exactly when the engine leaves the dish on the menu. The alternatives both keep the
   contradiction: the base quantity (the old behaviour) or the worst variant would print
   "0 portions" on a row the menu still shows as available, with nothing on screen saying
   which is right. Best-size-still-cookable is also the question the page's own
   `dishesAffected` summary already asks.
6. **The fold changed what the number MEANS, so the page had to say which size it is
   in.** The base quantity erred low, which is safe; best-size-still-cookable errs high.
   An owner whose Biryani sells mostly Full reads "3 servings" and gets two. So
   `servableAnyVariantDetail` returns the winning descriptor alongside the count, the
   controller sends `maxServableVariant`, and `LinkedDishesCell` renders "4 servings · Half"
   on a sized dish and the bare count on a dish that has no sizes. `statusTone`'s `< 5`
   amber threshold is left alone — it is now less sensitive on exactly the sized dishes,
   but there is no principled replacement number, and the qualifier is what lets the
   operator do the arithmetic themself. The same pass floors `servableAnyVariant` at
   zero: `servableFromLines` reports the raw ratio and stock really can go negative, so
   the plain path printed "-50 servings" where the sized path printed "0". The `⏸` in the
   sold-out pill became an inline `<svg>`; this client has no icon library and no emoji.

Two tests were renumbered rather than added to. `soldOutV2.test.js` (l) pinned
`MenuItem.find` at 1 and now pins 2, the extra find this task was granted (it has no
combos, so its `RecipeV2.find` count is untouched). `comboServable.test.js` (q) pinned
`RecipeV2.find` at 1 and now pins 2 — the combos' own rules, which cannot be inferred and
have to be read. Neither is a weakening of the property those tests protect, and (q) now
proves it directly rather than by ceiling: it measures at six combos, doubles the menu to
twelve, and asserts the three counts are *identical*.

---

## Whole-slice review — the closing pass

Twelve tasks were each reviewed and fixed on their own. A review of the slice as a whole
then found interactions no per-task review could see: three of the twelve fixes gated
three of four routes to one field, two engines answered from two stores through one
function, and a claim was released before the work it protected. All of the following are
unreachable today — the flag is off everywhere — which is exactly why the slice is safe
to merge and why none of it could be found by running it.

| # | Finding | Disposition |
|---|---|---|
| C1 | Legacy `recomputeAvailability` was an ungated **third** writer of `isAvailable`, reached by every legacy inbound path on a migrated outlet | **Fixed.** Gated at the persistence point (no extra query); `applyAutoAvailability` routes to the v2 sweep. `soldOutOwnership.test.js` (l)–(q) |
| C2 | Nothing on the v2 side can put stock **in**: `IngredientV2.stock` only ever falls, and `/inventory/unified` still reads the legacy store | **Recorded, not built** — Precondition 4 above, blocking. The inbound writers are the stock screens, i.e. Slices 3/4/6; a mirror inside `updateIngredientStock` would be a second writer of `stock` and thrown away next slice |
| I3 | A failed restore stamped `stockRestoredAt` and never released it, so the real cancel returned nothing | **Fixed.** `withWholeOrderRestoreClaim` releases conditionally on the stamp it wrote, keeping the claim race-safe. All three call sites use the wrapper |
| I4 | The cutover announcement is a no-op in the only way cutover is run | **Fixed by telling the truth**, not by building an emitter — see Precondition 2 for the reasoning. `announced` in the result, `pm2 reload` in the CLI output |
| I5 | Turning the flag off was not a rollback | **Fixed.** Symmetric clear + re-derive, skipped when the outlet was never on v2. Test (g) rewritten: it had encoded the defect as a guarantee |
| I6 | A combo holding a combo was never a candidate, so the outer stayed on sale over a dark component | **Fixed.** One more `MenuItem.find` reaching one level up, matching the one extra round of judgement. (m) rewritten, (m2)/(m3) added, (q) re-pinned at the new constant and still proves invariance by doubling |
| M7 | Restoring an aggregator bill with an unmapped line wrote a spurious `critical` `stock_apply_failed` on every restore | **Fixed** in `orderStock.service.js`, so it covers the drawer Reject and an ordinary cancel too, not just the Dyno path. Narrowed to `no_menu_item` on the restore direction only — a punch that cannot be calculated still alerts |
| M8 | `scopesHit` computed per punch and never read; `servable()` has no production caller | `scopesHit` **removed**. `servable()` **kept with a justification**: it is the only executable statement of the no-rule-is-Infinity convention that `comboServable` depends on by name, and deleting it would leave that convention documented against nothing. Delete it in Slice 3/6 if no read model reaches for it |
| M9 | `LinkedDishesCell` rendered the literal token `svg` — "4 svg" on screen | **Fixed:** "4 servings", "1 serving", with the size qualifier unchanged |
| M10 | Spec risk row claimed packaging is unaffected; on v2 a dish-scope rule migrates into the item rule and a round does buy the box | **Spec corrected**, scoped to legacy vs v2 |
| — | `maxServable` changes for every Growth+ outlet, and the endpoint is not behind `unifiedInventoryPage` | **Added to the spec risks table** as the third undeclared live change |

One disagreement, recorded rather than implemented as stated: the review described the
`maxServable` change as reaching "the unflagged `/inventory/stock` and `/inventory/restock`
routes". There are no such API routes — `grep -rn maxServable server/src` has one producer,
`GET /inventory/unified`. Those two are **dashboard** routes (`AllStock.jsx`,
`Restock.jsx`), and they do call that endpoint unflagged, so the conclusion holds and the
spec row says it that way; only the mechanism differs. Neither screen renders the field
today.

---

## Not in this slice

Screens are Slices 3–6. Slice 7 deletes the legacy collections, the per-dish counter (`deductItemStock` and `startStockResetCron`) and the `_v2` suffix. The legacy `deductRecipeStock` / `packaging.service` / per-dish counter all remain in place, reached through the router, until the last outlet cuts over — deleting any of them before that is a live behaviour change for whoever is still on legacy.

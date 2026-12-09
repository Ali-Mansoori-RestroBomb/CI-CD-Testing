# Final fix report — C1 (rollback destroys live outlets) + I2 (silent per-line loss)

Branch: `feat/inventory-redesign`, working dir `/Users/dashdub/Documents/SaaS/inventory-redesign`.
Files touched:
- `server/src/scripts/migrate-inventory-v2.js`
- `server/src/scripts/migrate-inventory-v2.test.js`
- `server/src/models/Restaurant.js` (schema addition, required for C1 to function — see below)

## Finding C1 — rollback destroys a live outlet's inventory

Implemented both guards in `runMigration`, plus a warning docstring on `rollback`.

**Schema gap found first.** `Restaurant.flags` in `server/src/models/Restaurant.js` had no
`inventoryV2` field. The Restaurant schema has no `strict: false`, so Mongoose silently drops
unknown paths on write — Guard 1's `restaurant.flags.inventoryV2` read would always be
`undefined` and the guard would be permanently inert, and `Restaurant.create({ flags: {
inventoryV2: true } })` in a test would silently lose the flag. `task-11-brief.md` and
`task-11-report.md` already reference `flags.inventoryV2` as the intended (not-yet-built)
cutover marker for Slice 2, so I added the field now:

```js
inventoryV2: { type: Boolean, default: false },
```

with a doc comment noting it's set manually by a human, never by the migration script, and that
its presence is what `runMigration` refuses to run against.

**Guard 1** (outlet already live on v2): added verbatim as specified — `Restaurant.findById`
check at the top of `runMigration`, returns `{ ok: false, refused: true, reason, rolledBack:
false }` without touching any v2 collection.

**Guard 2** (never auto-delete data that predates this invocation): implemented with one
deliberate deviation from the literal spec, explained below.

### Deviation: `preExisting` scoped to legacy-less rows, not all rows

The brief's exact snippet was:
```js
const preExisting = await IngredientV2.countDocuments({ restaurantId: rid });
```
I implemented it as:
```js
const preExisting = await IngredientV2.countDocuments({
  restaurantId: rid,
  legacyId: { $exists: false },
});
```

**Why:** the literal version broke existing test `(b) a broken invariant aborts and rolls
everything back` (in `describe('runMigration')`), which the brief explicitly required to keep
passing unmodified. I verified this empirically, not just by inspection — ran the literal
version first and got the failure below, then reasoned through why and fixed it.

Test (b) calls `runMigration(RID)` twice: first clean and successful (creates one
legacy-derived IngredientV2 row + ledger), then corrupts that row's `stock` and calls
`runMigration(RID)` again, expecting the second call to detect the broken invariant and roll
back completely (`rolledBack: true`, 0 v2 docs left). With the literal `preExisting` query, the
second call sees `preExisting === 1` (the row from the first call) and — per Guard 2 as
specified — skips the rollback, returning `rolledBack: false` instead. The brief's own text says
"a genuine first run always has `preExisting === 0` ... which is what existing tests (b) and (c)
exercise" — that's incorrect for (b): it is a second invocation on the same restaurant, not a
first run, so `preExisting` is not zero once you count every existing row indiscriminately.
Test (c) doesn't exercise the guard at all — it calls `rollback()` directly.

The actual risk C1 describes is an **organic** row: one with no `legacyId`, created directly via
`createIngredient`/the v2 API after cutover (the reviewer's `Sugar` example), which this
migration invocation did not create and cannot reproduce. A row *with* a `legacyId` is by
construction exactly reproducible by `migrateIngredients` (that's the whole idempotency
contract already documented on that function) — deleting and re-deriving it on a failed re-run
loses nothing. Scoping `preExisting` to `legacyId: { $exists: false }` protects exactly the
organic-data scenario the finding reproduces (confirmed by new test (p), which plants an organic
`Sugar` and checks it survives), while leaving the pre-cutover idempotent-rollback path — which
test (b) is really exercising — unchanged. Guard 1 (the `flags.inventoryV2` check) is still the
primary defense for the reviewer's literal repro (migrate → cut over → drift → re-run); Guard 2
is now correctly scoped as the narrower, targeted defense-in-depth for organic data specifically.

I did not touch test (b)'s assertions — only the guard's filter.

Also added a `rollback()` docstring warning that it is an unconditional delete across all three
v2 collections regardless of origin, and must never be called on a cut-over outlet — noting that
`runMigration`'s two guards protect the call path through it, but a direct caller bypasses them.

## Finding I2 — per-line silent loss on four of five conversion paths

Applied the same `lost = source.length - lines.length` / `partial.push(...)` pattern used by the
already-correct modifier-option path to the other four sites in `migrateRecipes`:

1. **Recipe → item** — `ref: String(r.menuItemId)`, detail references "Recipe converted, but N
   of its M lines...".
2. **stockLink → item** — `ref: String(mi._id)`. Note: `stockLink` only ever produces a
   single-element source array (`[{ ingredientId, quantity, unit, variantQuantities }]`), so
   `lost` can only be 0 or 1, and when it's 1 the whole conversion is dropped instead (existing
   `dropped` branch) — a `partial` outcome is structurally unreachable here today. Added the
   check anyway per the brief's instruction to apply it at all five sites uniformly, and as
   guard against a future change to `stockLink`'s shape; it is inert but harmless.
3. **PackagingRule → bill/order_type/item** — `ref: String(pr._id)` (matching the existing
   `dropped` branch's convention for this site).
4. **`Ingredient.productionRecipe` → production** — `ref: String(newId)` (the v2 ingredient id).
5. **Preparation BOM → production** — `ref: String(mixId)` (the v2 mix id).

All five keep the existing wholly-empty → `dropped` branches untouched, and `partial` push only
happens after a successful `upsert(...)` call, so `partial` and `dropped` stay mutually
exclusive at every site, as required. `partial` is already excluded from `verifyMigration`'s
arithmetic, so the reconciliation gate did not move.

## Tests added

- `(n) a recipe that half-resolves converts, and records the lost lines` — in
  `describe('migrateRecipes')`, after (m). Verbatim from the brief.
- `(o) runMigration refuses outright when the outlet is already live on v2` — in
  `describe('runMigration')`, after (d). **Needed extra fields**: `Restaurant.create` requires
  `owner.name`, `owner.email`, `owner.phone`, `owner.passwordHash` (all `required: true` in the
  schema, none mentioned in the brief's snippet). Added minimal values:
  ```js
  owner: { name: 'Live Owner', email: `live-${Date.now()}@example.com`, phone: '9999999999', passwordHash: 'x' },
  ```
- `(p) a failed re-run does NOT delete rows that predate the invocation` — in
  `describe('runMigration')`, after (o). Verbatim from the brief. This is the test that pins C1
  — it reproduces the reviewer's scenario (migrated Ghee + organic Sugar, drift, re-run) and
  confirms nothing is deleted.

## TDD evidence

Ran the target suite with the literal (unscoped) `preExisting` query first, to confirm the
conflict was real and not a misreading on my part:

```
# tests 36
# pass 34
# fail 2
not ok 3 - (b) a broken invariant aborts and rolls everything back
  Expected values to be strictly equal: false !== true   (rolledBack)
not ok 6 - (o) runMigration refuses outright when the outlet is already live on v2
  ValidationError: owner.passwordHash / owner.phone / owner.email / owner.name required
```

Fixed (o) by adding the owner fields. Fixed (b) by scoping `preExisting` to
`legacyId: { $exists: false }` as described above. Re-ran — clean:

```
$ cd /Users/dashdub/Documents/SaaS/inventory-redesign/server
$ MONGOMS_ARCH=arm64 node --test src/scripts/migrate-inventory-v2.test.js
...
ok 1 - migrateIngredients (9 subtests, all ok)
ok 2 - migrateRecipes      (14 subtests, all ok — includes (n))
ok 3 - migrateLedger       (5 subtests, all ok)
ok 4 - runMigration        (7 subtests, all ok — includes (o), (p); (b) still ok)
# tests 36
# suites 4
# pass 36
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 3699.700875
```

Pristine, no warnings, no unexpected output. Existing tests (a), (a2), (b), (c), (d) all pass
unmodified (assertions untouched) — confirmed individually in the run above.

## Wider regression check

```
$ MONGOMS_ARCH=arm64 node --test src/services/v2/stockLedger.service.test.js src/models/v2/Ingredient.test.js
# tests 25
# suites 4
# pass 25
# fail 0
```

Also spot-checked the other Restaurant-model test files for fallout from the schema addition
(`flags.inventoryV2`) — all pass except `src/models/__tests__/Restaurant.connect.test.js`, which
fails to even load (`ReferenceError: beforeAll is not defined` — it's written for Jest, not
`node:test`). Confirmed via `git log` this file predates my changes (commit `526f15ba`,
unrelated `feat(connect)` work) and its own `before/beforeAll` mismatch — not something my edit
touched or caused.

## Concerns for the merge decision

1. **Deviation flagged above**: `preExisting` is scoped to `legacyId: { $exists: false }`
   rather than counting all v2 rows, specifically to keep test (b) passing without editing it.
   I believe this is the more correct implementation of the finding's actual intent (protect
   unreproducible organic data; don't block idempotent re-runs of the migration's own output),
   but it is a real, deliberate departure from the brief's literal code snippet and should be
   reviewed as such rather than rubber-stamped.
2. **Restaurant schema change**: added `flags.inventoryV2: Boolean` ahead of Slice 2, since C1's
   guard cannot function without it (Mongoose silently drops the unset field otherwise). This is
   additive and non-breaking, but it means this branch now defines a field whose consumer
   (Slice 2's cutover flow) doesn't exist yet — worth a note to whoever picks up Slice 2 so they
   don't redefine it.
3. `stockLink`'s `partial` check (site 2 of I2) is currently unreachable dead code given the
   single-element source array — flagged in case a future reviewer wonders why it's there.

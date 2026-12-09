# Final whole-slice review — Slice 5, Recipes & mixes editor

Range `2b5677e1..11b9be78` (18 commits), branch `feat/inventory-redesign`, HEAD `11b9be78`.
Repo treated read-only; all mutation testing done in a throwaway git worktree under the
session scratchpad, removed afterwards. Repo confirmed clean at `11b9be78` on exit.

## Verdict

**Ready to merge to `test`**, with three Important items I would fix first — none of them
data-loss, all of them "a control that does nothing or refuses". No Critical findings.

Rationale for the qualified yes: `flags.inventoryV2` is off on 51 of 52 production outlets,
the legacy screens are intact behind the legacy branch, and every one of the six load-bearing
properties survived direct mutation. Nothing here can hurt a live outlet today. The Important
items are all reachable the moment the flag goes on for a pilot outlet, so they are
merge-then-fix, not enable-then-discover.

## Suites — actually run, output read

- `server`: `node --test $(grep -rl "from 'node:test'" src/services/v2 src/controllers/v2 src/models/v2 --include='*.test.js')`
  → **`# tests 406 / # pass 406 / # fail 0`**, 39.5s.
- `client`: `npx vitest run src/pages/owner/inventory/v2 src/components/inventory src/api/__tests__/recipesV2.test.js`
  → **18 files, 150 passed (150)**, 14.5s.

Both match the expected counts. Neither was piped through `head`/`tail`.

## Load-bearing properties — mutation-verified, not read-verified

Each property was broken deliberately in a worktree copy and the relevant suite re-run.
"Red" means the suite caught the mutation.

| # | Property | Mutation applied | Result |
|---|---|---|---|
| 1 | Writes go through `.save()` | `await doc.save()` → `Recipe.findOneAndUpdate(…, {upsert:true})` | **RED** (31/33, 2 fail) ✅ |
| 2 | Tabs are a view over ONE doc; save sends whole `lines` | `toPayload(lines)` → `toPayload(shown)` | **RED** (1 fail) ✅ |
| 3 | Variant keys are `priceVariants[].key` verbatim | `key: v.key` → key derived from `label` | **RED** (1 fail) ✅ |
| 3 | (client half) sheet must prefer server `variantOptions` | `setVariantOptions(...)` removed | **RED** (1 fail) ✅ |
| 4 | `production` refused on write | `if (scope==='production')` → `if (false)` in `saveRecipe` | **RED** (2 fail) ✅ |
| 4 | `production` refused on delete | guard deleted from `deleteRecipe` | **RED** (1 fail) ✅ |
| 4 | `production` excluded from list | `{scope:{$ne:'production'}}` → `{}` | **RED** (1 fail) ✅ |
| — | tenancy on the empty-save delete | `deleteOne({restaurantId,scope,match})` → drops `restaurantId` | **RED** (1 fail) ✅ |
| — | `yield` refused | guard → `if (false)` | **RED** (1 fail) ✅ |
| 6 | bill/order_type scope routing | `PACKAGING_ONLY_SCOPES` → empty set | **RED** (2 fail) ✅ |

**Property 5** (mount point) verified structurally: `grep` finds exactly one import of
`v2/stock.routes.js`, at `server/src/routes/inventory.routes.js:10`, mounted once at `:41`
under `/:restaurantId/inventory/v2`. The parent's unlock gate at `:29-34` uses
`MUTATING = new Set(['POST','PATCH','PUT','DELETE'])` — the slice's new `PUT /recipes/:scope/:match`
is the router's first `PUT`, and it **is** covered. `UNLOCK_EXEMPT` (`/inventory/alerts/`)
does not match any recipe path. All four recipe routes carry `...guards`, which includes
`requireInventoryV2`. ✅

**Property 6** verified: `StockLinkPage.jsx`, `RecipesMixes.jsx`, `PackagingRules.jsx` all
still exist on disk and are still the `legacy=` branch at `App.jsx:265/270/274`. ✅

Every property holds. Nothing in a later task weakened an earlier guard.

## Comment accuracy — every cited file opened

Given six false comments have shipped on this project, I opened each cited file and, where
reading could not settle it, probed the behaviour empirically.

**Verified TRUE:**

- `recipe.controller.js` — "pre('validate') … a plain Error, NOT a Mongoose ValidationError …
  a hook error propagates out of `.save()` exactly as constructed, unwrapped". Probed:
  `name=Error`, `hasErrors=false`, `instanceof ValidationError = false`. The regex branch is
  genuinely the one that catches it, and the `ValidationError` branch genuinely exists for
  something else — probed an out-of-enum `when.orderType`, which yields
  `name=ValidationError, hasErrors=true`. Both halves of a subtle claim are correct.
- `RecipeEditorSheet.jsx` — "a `bill` line MAY still carry `when.orderType` … an `order_type`
  line can carry no condition at all". Correct against `Recipe.js:105-126`.
- `orderScopes.js:16` builds `variantKey: v.key`; `:53` compares `when.variantKey !== variant?.variantKey`
  verbatim. Property 3's premise is real.
- `orderScopes.js:102-110` — `MenuItem.category` is a plain required String, no category model. Correct (`MenuItem.js:89`).
- `ingredient.controller.js:167` and `stockActions.controller.js:252` only *read* `scope:'production'`. Correct.
- `menu.controller.js` `deleteItem` hard-deletes via `findOneAndDelete` (`:531`). Correct.
- `Recipe.js:21-22` — `Order.orderType` enum is `dine_in|delivery|counter` (`Order.js:99`). Correct.

**Verified FALSE — see Minor 5 and Minor 10 below:**

- `recipeCoverage.js` docblock: "a dish that can no longer sell is simply not a document in
  this collection." `MenuItem.isAvailable` exists (`MenuItem.js:133`, default `true`), and I
  confirmed by probe that a dish created with `isAvailable:false` persists as a document.
- `recipeCoverage.test.js` comment claiming its fixture discriminates "the Mongo `$in`, or the
  identity-set `.filter()`". It discriminates neither singly. Demonstrated below.

**Pre-existing, correctly flagged by the ledger as not-this-slice:** `Recipe.js:70-71` cites
"the sparse index below". `grep -n sparse` returns only that comment; neither index at
`:128-129` is sparse and there is no index on `legacyId` at all. Confirmed false; not
introduced here.

## The eighth vacuous test — found

`server/src/services/v2/recipeCoverage.test.js`, test *"does NOT count option, bill or
order_type rules as dish coverage"*.

Its comment asserts, at length, that the fixture is built so that removing **either** scope
filter would be caught:

> "If the scope filter were ever missing or wrong — the Mongo `$in`, or the identity-set
> `.filter()` in recipeCoverage.js — either of these would land in `byCategory`/`byItem` and
> flip this dish to covered."

Measured, three mutations:

| Mutation | Suite |
|---|---|
| Drop the Mongo `scope: { $in: ['item','category'] }` only | **33/33 GREEN** |
| Drop the in-memory `.filter((r) => r.scope === …)` only | **33/33 GREEN** |
| Drop **both** | **32/33 RED** |

The two filters are redundant with each other, so the test can only see their simultaneous
removal. The comment's central claim — that it catches "either of these" — is false, and it is
false in exactly the confident, specific register that makes a reader stop checking. Production
risk is genuinely low (either filter alone is sufficient), which is why this is Minor rather
than Important; the defect is the test and the comment, not the behaviour.

## Findings

### Critical

None.

### Important

**I1 — `client/src/pages/owner/inventory/v2/RecipeEditorSheet.jsx:114-116`.** `addLine` hardcodes
`when: { orderType: 'delivery' }` for any line added on the Packaging tab, but for an
`order_type`-scope rule the Packaging tab is the *only* tab that renders lines
(`PACKAGING_ONLY_SCOPES`), and `Recipe.js:119-122` refuses `when.orderType` on an `order_type`
rule as redundant — so the first save of every newly added line on an `order_type` rule is
refused with a 400 the owner has to decode. Verified end-to-end: a client probe drove the real
sheet and captured the outgoing payload
`{"lines":[{"ingredientId":"i1","qty":1,"unit":"litre","when":{"orderType":"delivery","variantKey":null}}]}`,
and a server probe confirmed that exact document is refused by `.save()`. There is a recovery
path (the "Always" button clears it), so this is friction rather than a dead end. The
ledger's own deferred minor *"tab-aware add untested"* is precisely the missing test that
would have caught this.

**I2 — `client/src/pages/owner/inventory/v2/RecipesV2.jsx` + `client/src/App.jsx:274`.** On a v2
outlet there is now no way to *create* a `bill` or `order_type` rule. `setEditing` is only ever
called with `kind:'dish'` (the uncovered list) or with the scope of a rule that already exists
(the rule list) — there is no "new rule" affordance anywhere on the screen. Meanwhile Task 9
redirects `/inventory/packaging` to this screen for v2 outlets, and `PackagingRules.jsx` — the
screen that used to create those rules — is now unreachable on v2. An outlet whose migration
produced no packaging rule cannot express "one carry bag per delivery" at all. This is a
cross-task interaction: Task 7 shipped a landing screen with no create path, Task 9 removed the
only other door, and neither task's review could see both halves. The ledger recorded the
*category*-scope half of this as "a genuine product gap … for the final review"; the packaging
half is a capability regression rather than a pre-existing gap, because the legacy screen was
reachable before Task 9 and is not after.

**I3 — `RecipeEditorSheet.jsx:9, 71-76`.** The "Served with" tab renders byte-identical content
to "Ingredients". `shown` branches only on `tab === 'packaging'`, so both non-packaging tabs
resolve to the same `lines.filter((l) => !isConditioned(l))`, and `allowVariants` is `true` for
both. Probed on a two-line fixture: Ingredients shows 1 row, "Served with" shows the same 1 row,
same input. The string `'served'` appears nowhere else in the v2 code and no test touches the
tab. It is a third tab that does nothing — either give it a predicate or drop it to two tabs
before an owner learns to distrust the tab bar.

### Minor

**M4 — `server/src/services/v2/recipeCoverage.test.js`** — the vacuous test documented above:
neither scope filter is individually discriminated, contradicting the test's own comment.

**M5 — `server/src/services/v2/recipeCoverage.js:16-20`** — docblock concludes "a dish that can
no longer sell is simply not a document in this collection"; false, `MenuItem.isAvailable`
(`MenuItem.js:133`) can be `false` on a live document (probe-confirmed). Consequence beyond the
comment: an 86'd dish counts toward the landing screen's headline "*N* dishes consume nothing",
under copy that reads "These sell without moving any stock" — of a dish that is not selling.
The premise the comment actually checked (no `isActive`/`archived` path) is true; the conclusion
overreaches.

**M6 — `RecipeEditorSheet.jsx:142-149, 165-171`** — on a `bill`/`order_type` rule the Ingredients
and Served tabs render the empty state "This consumes nothing yet — add what it uses." beside a
live "Add ingredient" button that appends a line those tabs can never display. Probed: two
clicks on the Ingredients tab of a bill rule → 0 visible rows. The lines are dropped at save
(`toPayload` filters `qty === ''`), so no data is corrupted, but the control is dead and the
copy invites the owner to use it.

**M7 — `server/src/controllers/v2/recipe.controller.js` (getRecipe) + `RecipeLineRow.jsx`** —
`variantOptions` is populated only for `scope === 'item'`, but the schema permits
`when.variantKey` on `category` and `option` rules. A migrated category rule carrying a size
condition renders its condition row with the "Only for size" select suppressed
(`variantOptions.length > 0`), so the condition is invisible and uneditable. It does round-trip
intact through `toPayload`, so there is no silent data loss — but the owner cannot see why the
line behaves as it does.

**M8 — `RecipeLineRow.jsx`** — `id={`ing-${line.ingredientId}`}` / `qty-` / `unit-` / `ot-` / `vk-`
collide when two lines in the same tab reference the same ingredient, producing duplicate DOM
ids and ambiguous `<label for>`. Ledger-deferred under Task 6; real but cosmetic.

**M9 — `client/src/api/recipesV2.js:18`** — `deleteRecipe` is exported and route-backed but
called by nothing outside its own unit test; the editor deletes by saving an empty `lines`
array. The server `DELETE` route is unreachable from any UI. Dead export / YAGNI — keep the
server route (it is guarded and tested) but the client binding is unused.

**M10 — `client/src/pages/owner/inventory/v2/UnitPicker.jsx:3-16`** — the docblock describes the
component as picking "an ingredient's STOCK unit" and reasons entirely about the ingredient's
own base unit. `RecipeLineRow` now reuses it for a *recipe line's* unit, where the live hazard is
mismatch against the ingredient's family (the ledger's deferred cross-family minor: 500 g on a
`piece` ingredient deducts 500 pieces). The comment is accurate for its original call site and
silent about the new one.

## Triage of the ledger's deferred minors

**Must fix before merging to `test`:**

- **Task 6 — "tab-aware add untested."** This is the gap that produced I1. The missing test is
  cheap and it is the one that would have caught a real refusal-on-save. Fixing I1 without
  adding this test just moves the blind spot.

**Must fix before `flags.inventoryV2` is enabled on any outlet (not a merge blocker):**

- **Task 3 — "cross-family unit unvalidated (500 g on a piece ingredient deducts 500 pieces)."**
  The only deferred item that can silently produce a *wrong number* in stock. Harmless while the
  flag is off on 51/52 outlets, unacceptable the day Sip & Kush turns it on. `UnitPicker` offers
  every unit regardless of the ingredient's family, so this is easy to hit by accident, not just
  by malice.

**Can stand:**

- *Task 1 — model imported as `Recipe` vs sibling `RecipeV2`.* Cosmetic; the mixed convention pre-exists.
- *Task 2 — "Deleted ingredient"/"Deleted dish" fallbacks untested.* Display-only strings on an
  already-broken-data path; no behaviour rides on them.
- *Task 2 — `-` sentinel untested server-side.* Not actually untested end-to-end: the cross-tenant
  `bill` tests drive `match:'-'` through `saveRecipe`/`deleteRecipe`, and the client suite asserts
  the encoding. Covered in substance.
- *Task 2 — `getRecipe` reads the full doc while `listRecipes` uses `.select()`.* Single-document
  read; the projection would save nothing measurable.
- *Task 3 — raw Mongoose enum text leaked as a 400 message.* Ugly, reachable only by a
  hand-crafted request; the UI cannot produce an out-of-enum `orderType`.
- *Task 3 — `item` match not checked to be a local dish.* The resulting rule is inert: deduction
  joins `ruleFor('item', …)` against menu items on *this* order, so a foreign id never matches,
  and the list renders it as "Deleted dish".
- *Task 3 — duplicate `ingredientId`s accepted.* Correct behaviour, not a defect: `deltas` sums,
  which is what two lines of the same ingredient should mean.
- *Task 3 — no cap on `lines.length`.* Behind auth, the plan gate, the v2 flag and the inventory
  password. Not the thinnest ice on the pond.
- *Task 3 — `Recipe.js:70-71` "sparse index below" comment is false.* Confirmed false, but
  pre-existing and correctly scoped out by the ledger.
- *Task 6 — duplicate DOM ids (M8).* Real, cosmetic, no functional consequence in the current UI.
- *Task 6 — partial ARIA tab pattern.* `role="tablist"`/`role="tab"`/`aria-selected` are present;
  the missing `tabpanel` wiring is a polish item.
- *Task 6 — line-identity fragility.* The identity-based `replace`/`onRemove` are correct because
  `filter`/`map` preserve object references; the index-in-key issue costs a remount, not data.
- *Task 7 — missing `<SearchIcon/>`.* Cosmetic.
- *Task 7 — `category` vs `categoryName` fixture naming.* Genuinely inert — the component reads
  neither. Worth noting only because it conceals that uncovered rows never surface the category
  the server already returns.
- *Task 7 — no search-filter test.* Six-line `useMemo` over `matchName`.
- *Task 8 — no test for category/option scope returning `[]`.* Same guard as the tested cases.
- *Task 8 — unreachable `filter(v => v?.key)`.* Defensive against data Mongoose validation
  already prevents; harmless.
- *Task 9 — brief cites "Spec §3" for a quote that lives at §2.5.* Documentation-only, in a brief
  rather than in shipped code.

The Task 7 ruling's recorded product gap ("owners still cannot cover a whole category from this
screen") is **not** merely deferrable — combined with Task 9's packaging redirect it becomes I2
above, which is a capability regression rather than a gap that was always there.

## Properties I could not verify

None. All six were verified, five of them by mutation rather than by reading.

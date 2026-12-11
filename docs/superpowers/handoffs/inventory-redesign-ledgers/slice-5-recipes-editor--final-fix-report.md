# Slice 5 final fix wave — report

Worktree: `/Users/dashdub/Documents/SaaS/inventory-redesign`, branch `feat/inventory-redesign`.
Base HEAD: `11b9be78`.

## Fix 1 (Important) — `order_type` new-line save 400

**File:** `client/src/pages/owner/inventory/v2/RecipeEditorSheet.jsx`

`addLine` hardcoded `when: { orderType: 'delivery', ... }` whenever `tab === 'packaging'`,
regardless of scope. `RecipeSchema.pre('validate')` in `server/src/models/v2/Recipe.js:119-122`
refuses `when.orderType` on an `order_type`-scope rule as redundant (the rule's own `match`
already names the channel), so the first save of any new line on an `order_type` rule 400'd.

Fixed by deriving legality from `scope` instead of hardcoding the channel:

```js
const canSeedOrderTypeCondition = scope !== 'order_type';
...
when: tab === 'packaging' && canSeedOrderTypeCondition
  ? { orderType: 'delivery', variantKey: null }
  : { orderType: null, variantKey: null },
```

Only `order_type` needed excluding — this component's `SCOPE_FOR` map never produces `scope
=== 'production'` (the other scope the schema refuses `when.orderType` on), since `RecipesV2.jsx`
never opens the editor with `kind: 'production'`.

**Test added:** `recipeEditorSheet.test.jsx` — `'a new line on an order_type-scope target
carries no orderType condition, so it can be saved'`. Opens an `order_type` target, switches to
Packaging, clicks Add ingredient, fills quantity (needed so `toPayload`'s
`qty !== '' && qty != null` filter doesn't drop the new line before it reaches the save
assertion), saves, asserts `body.lines[0].when.orderType` is `null`.

**Proof of bite:** reverted the `addLine` guard back to the unconditional `tab === 'packaging'`
form and re-ran only this test:
```
AssertionError: expected 'delivery' to be null
 ❯ recipeEditorSheet.test.jsx:195:42
```
Restored the fix; full client suite green again (see below).

## Fix 2 (Important) — no way to create a packaging rule on v2

**Files:** `client/src/pages/owner/inventory/v2/RecipesV2.jsx`,
`client/src/pages/owner/inventory/v2/__tests__/recipesV2.test.jsx`

`App.jsx` redirects `/inventory/packaging` → `/inventory/recipes` for v2 outlets
(`client/src/App.jsx:274`), but `RecipesV2.jsx` only ever opened the editor with `kind: 'dish'`
(from the uncovered-dishes list or an existing rule row). A `bill`/`order_type` rule with no
prior migrated data had no coverage card and no rules-list row, so there was no way to create
one — a real regression versus the legacy `PackagingRules.jsx`, which the redirect now shadows
for v2 outlets.

Did **not** revert the redirect — pointing a v2 outlet at the legacy screen would write the
legacy `PackagingRule` collection, which nothing in v2 reads (the silent-divergence trap the
rebuild exists to kill).

Added a quiet, below-the-fold section after the rules list: a small "Not a dish's own recipe"
row with an "Every bill" button (`kind: 'bill', id: '-'`) and three order-type buttons —
Dine-in / Delivery / Takeaway (`kind: 'order_type', id: 'dine_in'|'delivery'|'counter'`). Codes
and labels verified against `ORDER_TYPE_LABEL` in
`server/src/controllers/v2/recipe.controller.js:22`. `id: '-'` for bill matches
`recipe.controller.js`'s `match === '-' ? '' : match` handling (verified at lines 86, 111, 143,
265) — the server reads a literal `-` path segment as the empty match. Buttons use the same
`border-slate-200` secondary-button language as the sibling screens (e.g.
`AllStockV2.jsx`'s "Add ingredient" button) but at `text-xs` and tucked under a
`border-slate-100` divider so the screen still leads with the coverage card, per spec §3.

**Tests added:** two new cases in `recipesV2.test.jsx` — clicking "Every bill" calls
`getRecipe('r1', 'bill', '-')`; clicking "Delivery" calls `getRecipe('r1', 'order_type',
'delivery')`.

**Proof of bite:** removed the new `<section>` entirely and re-ran the two tests — both failed
(`getByRole('button', { name: /^every bill$/i })` / `/^delivery$/i` not found: 2 failed, 1
passed, 4 skipped). Restored the section; full client suite green again.

Also fixed a now-stale comment in `recipesV2.test.jsx` ("same three tabs") to "two tabs",
consistent with Fix 3 below.

## Fix 3 (Important) — "Served with" tab was a silent duplicate

**File:** `client/src/pages/owner/inventory/v2/RecipeEditorSheet.jsx`

`shown` only ever branched on `packaging` vs. not, so the `served` tab rendered exactly what
`ingredients` did. `option`-scope rules (what a modifier consumes) are separate documents keyed
`(scope: 'option', match: <option label>)`, and this editor loads exactly one document per
`target` — so the tab could never legitimately show option-scope data without its own load
path, which doesn't exist. `'served'` appeared nowhere else in the codebase and had no tests.

Removed the `['served', 'Served with']` entry from `TABS`. Left a comment above `TABS`
explaining why (option-scope rules need a separate load path, not implemented) instead of just
silently deleting it. Updated the file's top docblock ("The three tabs are a VIEW..." → "The two
tabs are a VIEW...").

No dedicated test needed for a removal — the existing tab-routing tests
(`recipeEditorSheet.test.jsx`) already assert only `Ingredients`/`Packaging` tab behavior and
continue to pass; a `getByRole('tab', { name: /served/i })` would now correctly find nothing.

## Fix 4 (Minor) — scope-exclusion test doesn't discriminate singly

**File:** `server/src/services/v2/recipeCoverage.test.js`

The implementation filters scope in two places: the Mongo query
(`scope: { $in: ['item', 'category'] }`) and a JS `.filter()` on the fetched docs. The existing
test's comment claimed "either of these" missing would flip the result — false. I verified this
empirically rather than just reasoning about it:

- Removed the Mongo `$in` alone (fetch all scopes, keep the JS filter) → all 5
  `recipeCoverage.test.js` cases still pass.
- Restored, then removed the JS-level scope discrimination alone (keep the Mongo `$in`) → all 5
  cases still pass.
- Removed both together → `does NOT count option, bill or order_type rules as dish coverage`
  fails (`covered` reads `1` instead of `0` — Sandwich flips to covered), confirming the double
  removal is what the test actually catches.

**Decision: fixed the comment, did not strengthen the test.** Reasoning: the two filters apply
the *identical* condition (`scope ∈ {item, category}`) in series — Mongo runs first and already
returns zero rows for this fixture's five non-item/category rules, so the JS filter's own
correctness is structurally unobservable from the fetched-`rules` shape alone in any fixture:
whatever the JS filter does to an already-correctly-scoped result set, the result is the same.
Making a black-box test discriminate "JS filter is right, Mongo filter is wrong" from "both are
right" would require either mutating the seams apart (which doesn't exist for two identical
conditions in series) or a white-box spy on the exact Mongo query shape passed to `Recipe.find`
— disproportionate machinery for a Minor-severity gap when the test already correctly proves the
one thing that matters operationally: a rule with a non-item/non-category scope can never leak
into coverage. Rewrote the comment to state exactly that (dropping either filter alone stays
green; only dropping both fails) instead of the false "either of these" claim.

Also corrected the same false claim ("a dish that can't sell is never a row in this collection")
in the adjacent "No 'skips inactive dishes' test" comment at the bottom of the same file — not
explicitly named in the fix list, but it's the same conflation as Fix 5 below and I'd just
identified it as false; leaving a comment I know is wrong felt worse than the small scope creep.

## Fix 5 (Minor) — false comment in `recipeCoverage.js`

**File:** `server/src/services/v2/recipeCoverage.js`

The comment claimed "a dish that can no longer sell is simply not a document in this
collection." False: `MenuItem.isAvailable` (default `true`, flipped to `false` by
`recomputeAvailability.js` when a dish is 86'd — verified at
`server/src/services/v2/recomputeAvailability.js:82-85`) persists on the document; only a hard
delete (`menu.controller.js`'s `deleteItem`, verified using `findOneAndDelete` at line 531)
removes the row. `coverageFor`'s query has no `isAvailable` filter, so 86'd dishes are still
fetched and still counted (covered or uncovered, same as any other dish) — which is the correct
behavior per the fix instructions, unchanged.

Rewrote the comment to state: MenuItem has no `isActive`/`archived` field; the only "can't sell
right now" state is `isAvailable: false`, which is a plain field on a surviving document, not a
soft-delete, and this query deliberately doesn't filter on it since an 86'd dish still needs a
recipe for when it's turned back on; the only thing that truly removes a dish from
consideration is the hard delete in `deleteItem`.

## Global constraints check

- No emoji; only inline `<svg>` (none added — no new icons needed for these fixes).
- `min-h-[44px]` kept on all new interactive controls (Fix 2's four buttons).
- Every comment added or edited was checked against the file it makes a claim about before
  writing it (Recipe.js:105-126, recipe.controller.js:22/86/111/143/265, App.jsx:274,
  recomputeAvailability.js:82-85, menu.controller.js:531, MenuItem.js schema) — including the
  two comments the brief flagged as currently false (Fix 5, and the matching claim in Fix 4's
  test file).
- Did not touch `.save()` write path, whole-array save, `priceVariants[].key`, production
  guards, `routes/v2/stock.routes.js` mounting, or the `shown` scope split for `bill`/`order_type`
  (only extended `addLine`'s condition-seeding logic, which is a different code path).

## Test results

**Server** (`cd server && node --test $(grep -rl "from 'node:test'" src/services/v2
src/controllers/v2 src/models/v2 --include='*.test.js' | tr '\n' ' ')`):
```
# tests 406
# pass 406
# fail 0
```
Unchanged from baseline — Fixes 4/5 were comment-only on the server side, no new server tests.

**Client** (`cd client && npx vitest run src/pages/owner/inventory/v2 src/components/inventory
src/api/__tests__/recipesV2.test.js`):
```
Test Files  18 passed (18)
     Tests  153 passed (153)
```
150 baseline + 3 new (1 in `recipeEditorSheet.test.jsx` for Fix 1, 2 in `recipesV2.test.jsx` for
Fix 2).

## Deviations from the brief

1. Fix 4: chose "fix the comment" over "strengthen the test" (brief said "your call") — reasoning
   above.
2. Also corrected the twin false claim in `recipeCoverage.test.js`'s bottom comment block (not
   explicitly listed as one of the five fixes) for consistency with Fix 5 — scope creep of one
   comment edit, flagged here rather than left silent.
3. Also fixed two now-stale "three tabs" references (the sheet's own docblock, and a test
   comment in `recipesV2.test.jsx`) that Fix 3's tab removal made inaccurate — not fixing them
   would have shipped new false comments about the tab count, which the brief explicitly says
   not to do.

## Concerns

- `RecipesV2.jsx`'s new section has no dedicated visual QA (no screenshot/browser check was run,
  only DOM-level RTL assertions) — worth a manual look before this ships, especially the
  `text-xs`/`text-slate-400` "quiet" treatment against the rest of the page in both themes if the
  dashboard supports dark mode elsewhere.
- The pre-existing UX quirk noted while reading the code (not fixed, out of scope): for a
  `bill`/`order_type` target the editor still opens on the `Ingredients` tab by default, which is
  always empty for those scopes (`PACKAGING_ONLY_SCOPES`) — the owner has to click "Packaging"
  once before seeing or adding anything. Fix 2's new buttons make this reachable more often, so
  it may be worth a follow-up to default `tab` to `'packaging'` when
  `PACKAGING_ONLY_SCOPES.has(scope)`.

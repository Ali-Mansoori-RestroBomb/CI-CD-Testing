# Final-review fix wave — Slice E1 — report

Fix base 04d4febb. Branch feat/inv-e1-sizes. Nothing pushed.

| Commit | Items |
|---|---|
| b5641cc2 fix(inventory-v2): an AC or takeaway price is a real key a rule can fire on, not a stale size | R6, F1, F1b |
| 184286a8 fix(inventory-v2): Fix sizes opens the rule that covers the dish, and says sizes by name | F3, F6, F7 (+ R6 controller regression test) |
| d29d9901 fix(inventory-v2): a size the menu stopped selling stays visible in the recipe line | F2 |
| 8789f7ac fix(inventory-v2): Try-an-order drops a slow answer for a choice already changed, says Takeaway | F4, F5, F8 |

## R6 / F1 / F1b — b5641cc2
- `server/src/services/v2/sizeOptions.js:19-20,34,37,39,46` — `sizesFromDishes(dishes, scope, match, { sizesOnly = false } = {})`; default returns every real `priceVariants[].key` (menu label, dishCount unchanged); `sizesOnly: true` filters `NOT_SIZE_KEYS` (export kept). `sizesForScope` / `getRecipe.variantOptions` use the default (unchanged call). Header comment rewritten.
- `server/src/services/v2/recipeCoverage.js:80` — sizeBlind uses `{ sizesOnly: true }`.
- `server/src/services/v2/recipeCoverage.js:101-113` — staleSizeKeys compares against all keys; `variants[]` entries whose label (trim + case-insensitive) matches a sold size's label are not flagged (mirrors `resolveLineQuantity` fallback); `when.variantKey` still verbatim-only.
- Tests: `sizeOptions.test.js` — "never offers channel/zone keys" replaced by "offers channel and zone keys by default…" (asserts menu label `Non-AC` rides along) + "sizesOnly: filters…". `recipeCoverage.test.js` — ac-line on ac/non_ac dish not stale; option rule with unsold key IS stale; variants[] label fallback not stale; when.variantKey with matching label still stale. Existing "channel and AC price keys are not sizes" (sizeBlind) still green.
- RED: `node --test src/services/v2/sizeOptions.test.js src/services/v2/recipeCoverage.test.js`
  ```
  ✖ an AC/non-AC keyed line on a zone-priced dish is live, not stale
  ✖ a variants[] entry whose key is gone but whose label matches a sold size still resolves — not stale
  ✖ offers channel and zone keys by default — real order lines carry them, and when.variantKey matches them
  ```
  (sizesOnly test and option-scope stale test were green on RED — the extra arg was ignored / behaviour already correct; they pin the behaviour.)
- GREEN: focused server suite `ℹ pass 78 ℹ fail 0`.

## F3 / F6 (server + client), F7 — 184286a8
- `server/src/services/v2/recipeCoverage.js:80-96` — each sizeBlind entry: `{ menuItemId, name, sizes: [labels], sizeKeys: [keys], rule: { scope, match } }`; rule = item rule if the dish has one, else the category rule.
- `client/src/pages/owner/inventory/v2/RecipesV2.jsx:25-28` — `joinSizes` uses labels verbatim (no title-casing).
- `RecipesV2.jsx:201-212` — copy "…take the same stock. If a bigger size uses more, set sizes."; "Fix sizes" opens `{ kind: 'category', id/name: rule.match }` when `rule.scope === 'category'`, else the dish rule (kind dish, dish name).
- `RecipesV2.jsx:296-299` — "1 dish" / "N dishes", "on 1 dish" / "on N dishes".
- Tests: `recipeCoverage.test.js` — "names sizes by their menu labels and points at the rule that covers the dish" (item wins over category), "points at the category rule when the dish has no rule of its own". `recipe.controller.test.js` — "offers AC and channel price keys too" (R6 regression; green on first run because R6 had already landed). `recipesV2.test.jsx` — labels verbatim + new copy; Fix sizes → category rule; Fix sizes → dish rule; "Tea · 1 dish"; "Extra shot · on 1 dish".
- RED server: `✖ names sizes by their menu labels and points at the rule that covers the dish` / `✖ points at the category rule when the dish has no rule of its own` (pass 49 fail 2).
- RED client: `npx vitest run …/recipesV2.test.jsx` → `Tests 4 failed | 11 passed (15)` (labels/copy, Fix sizes→category, 1 dish, on 1 dish; Fix sizes→dish was already green).
- GREEN: server `ℹ pass 81 ℹ fail 0`; client recipesV2 `Tests 15 passed (15)`.
- Note: F7 lives in the same commit as F3/F6 because all three edit RecipesV2.jsx (no interactive staging available).

## F2 — d29d9901
- `client/src/pages/owner/inventory/v2/RecipeLineRow.jsx:25-34` — computes offered keys/labels, `staleWhenKey`, `variantGone(v)` (key not offered AND label not offered — consistent with F1b's label fallback).
- `RecipeLineRow.jsx:92` — variants[] row label shows "`<label>` (no longer sold)" when gone.
- `RecipeLineRow.jsx:137` — size select renders when `variantOptions.length > 0 || line.when?.variantKey`.
- `RecipeLineRow.jsx:151` — extra `<option value={key}>{key} (no longer sold)</option>` for a stale when key.
- Tests (`recipeLineRow.test.jsx`): stale key shown + selecting "Any size" emits `variantKey: null`; select shown for stale key when menu sells no sizes; no marker for a still-sold key; per-size row marked "Jumbo (no longer sold)"; per-size row with changed key but sold label not marked.
- RED: `Tests 3 failed | 10 passed (13)` (the two "does not mark" tests were green by construction).
- GREEN: recipeLineRow + recipeEditorSheet `Tests 29 passed (29)`.

## F4 / F5 / F8 — 8789f7ac
- `client/src/pages/owner/inventory/v2/DeductionPreview.jsx:4` — `counter` chip labelled "Takeaway".
- `DeductionPreview.jsx:15-25` — `reqRef` request counter + `invalidate()` (bump counter, clear result and error, re-enable Show); used by `pickSize`, `pickOrderType` and the sizes-changed effect.
- `DeductionPreview.jsx:55-66` — `show()` numbers its request; result / error / busy are applied only if still the latest.
- F5: no code change needed — chips already render `s.label`; R6 now feeds zone/channel keys. Test pins it.
- Tests (`deductionPreview.test.jsx`): Takeaway chip sends `orderType: 'counter'`; AC/Non-AC chips by label send `non_ac`; deferred promise: Show → pick Large → resolve old → no result, Show enabled; deferred rejection: Show → pick Delivery → reject → no error shown.
- RED: `Tests 3 failed | 7 passed (10)` (Takeaway, slow answer, slow failure; F5 chip test green).
- GREEN: `Tests 10 passed (10)`.

## Final focused runs
Server: `cd server && export MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod && node --test src/services/v2/sizeOptions.test.js src/services/v2/recipeCoverage.test.js src/controllers/v2/recipe.controller.test.js src/services/v2/orderScopes.test.js`
```
ℹ tests 81
ℹ suites 11
ℹ pass 81
ℹ fail 0
```
Client: `cd client && npx vitest run …/recipeLineRow.test.jsx …/recipesV2.test.jsx …/recipeEditorSheet.test.jsx …/deductionPreview.test.jsx`
```
 Test Files  4 passed (4)
      Tests  54 passed (54)
```

## Concerns / noticed, not fixed
- F2 variants marker deviates slightly from the ruling's wording ("key not offered"): it marks only when neither key nor label is offered, to agree with F1b (a label match still deducts). Say if you want key-only.
- F8: changing a chip also clears a displayed error (not only the result) — an error for the old choice is equally stale.
- `orderScopes.js` untouched. `global-constraints.md` still states the old NOT_SIZE_KEYS rule (superseded by R6) — not edited.
- ESLint is not runnable in client (no flat config); not a regression.

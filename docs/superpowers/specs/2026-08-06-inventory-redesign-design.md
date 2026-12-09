# Inventory Redesign — Design

**Date:** 2026-08-06
**Branch:** `feat/inventory-redesign` (worktree, off `test`)
**Merge target:** `test`
**Status:** Approved, ready for planning

---

## 1. Why

The inventory system works, but almost nobody uses it. An end-to-end audit found the cause is not a missing feature — it is that one idea is implemented several times over, and the edges leak.

**One idea, five implementations.** A sale can consume stock through a Recipe, a `MenuItem.stockLink`, a Preparation attached to a modifier option, an `ingredientLink` on a modifier option, or a PackagingRule. They overlap, they have undocumented precedence, and two different screens write the same `stockLink` field in incompatible shapes.

**One idea, three implementations.** Setting stock to a counted figure happens via ad-hoc Stock Take, the Daily Register's live patch, and the Register's submit — each logging differently.

**Three UI generations, all live.** Legacy `InventoryPage` (1743 lines) plus `DailyStockTab` (912), the `UnifiedInventoryPage` shim (169) which imports nine tab components *from* the legacy page so neither can be deleted, and the newer Direction-D task pages (~8600). Roughly 11,400 client lines and 20-plus navigable surfaces for what is, in practice, three daily actions.

**The edges leak.** Swiggy/Zomato orders never deduct at all. Round-adds and reconcile drop variant, modifier and combo context. Deduction failures are swallowed to `console.error` behind a fire-and-forget response. A legacy per-dish counter fights the ingredient engine over the sold-out flag.

**And the daily ritual is unusable.** The register lists every active ingredient — often 200 rows — sorted by category, with a **0.01 absolute** variance tolerance and a mandatory reason past it. On a kg item that means explaining ten grams, every day, on every line.

### Goals

1. One way to express "this consumes that", one way to record a count, one way to write stock.
2. Four screens, not twenty.
3. Numbers that are true — every channel deducts, no failure is silent.
4. Adopt the four industry practices we are missing (§4).
5. No live outlet breaks.

### Non-goals

- No change to Suppliers, Ingredient Categories or Inventory Alerts beyond carrying them over.
- No new AI capability. Brain modules (`expected_stock`, `par_suggester`) are repointed at the new collections, not redesigned.
- No multi-outlet or central-kitchen stock transfer. Out of scope.

---

## 2. Naming — a hard constraint

**User-facing vocabulary does not change.** Staff already know these words; the redesign is plumbing, not relabelling. Every screen and field name below exists in the product today.

Kept exactly: *Ingredients · All stock · Recipes & mixes · Stock links · Packaging rules · Take today's stock · Daily register · Restock · Order supplies · Purchase orders · Log waste · Suppliers · Reports · Stock report.*

The five ledger type names are kept too — `purchase`, `consumption`, `waste`, `adjustment`, `production` — because they are already printed as columns in the Stock Report (Purchased · Consumed · Wasted · Adjusted · Produced). An earlier draft proposed collapsing them into four verbs; that would have merged *Purchased* and *Produced* into one column and broken a report people read. Withdrawn.

**One word changes:** *Preparations* → **mixes**. This moves *toward* existing vocabulary — the page is already called "Recipes & mixes", so "Preparations" was the inconsistent term.

Internal collection names are also preserved. The cutover uses a `_v2` suffix that is dropped once legacy is deleted, so no file in the codebase changes vocabulary either.

---

## 3. The model

Everything reduces to **two records**.

### 3.1 Ingredient

One collection absorbing today's `Ingredient` **and** `Preparation`.

```
Ingredient {
  name, unit                     // kg | litre | piece
  kind: bought | made            // 'made' replaces Preparation

  purchaseUnit, packSize, packLabel   // "9.6 kg sack"
  cost                                // per stock unit
  par, suggestedPar

  yieldPercent                   // NEW — 85 = 1 kg raw gives 0.85 kg usable
  location                       // NEW — walk-in | dry-store | bar | counter | prep-line
  countCadence                   // NEW — daily | weekly | monthly | never

  isPackaging                    // excluded from food-cost maths
  stock                          // running balance; see invariant §3.3
}
```

A **mix** (`kind: made`) is an ordinary Ingredient with a production recipe. It gains batch production, costing, par tracking and EOD counting — none of which Preparations have today.

### 3.2 Recipe

One collection absorbing `Recipe`, `MenuItem.stockLink`, Preparation links, modifier `ingredientLink`, `PackagingRule` and `Ingredient.productionRecipe`.

```
Recipe {
  scope: item | option | category | bill | order_type | production
  match: <menuItemId | optionLabel | categoryName | orderType | ingredientId>
  lines: [ { ingredientId, qty, unit, variants:[{ key, label, qty }] } ]
  yield                          // batch divisor; production scope only
}
```

| Today | Becomes |
|---|---|
| Recipe (BOM) | `scope: item` |
| `MenuItem.stockLink` | `scope: item`, one line |
| Preparation on a modifier | `scope: option`, line points at a mix |
| modifier `ingredientLink` | `scope: option`, one line |
| PackagingRule — dish | `scope: item`, a packaging line |
| PackagingRule — bill | `scope: bill` |
| PackagingRule — order_type | `scope: order_type` |
| `Ingredient.productionRecipe` | `scope: production` |
| **NEW** — complimentary chutney, sambar, sauces, papad | ordinary lines on the dish recipe |
| **NEW** — "all S-Indian mains serve with…" | `scope: category`, one recipe |

Two consequences fall out. There is exactly **one recipe per (scope, match)**, so the recipe-versus-stock-link precedence problem disappears and the bug where the auto-linker overwrites the recipe editor's `unit` and `variantQuantities` becomes structurally impossible. And **complimentary accompaniments finally deduct** — today chutney, sambar and sauces only deduct if a customer explicitly selects a modifier, which for free accompaniments never happens. In an Indian kitchen this is typically the largest untracked food cost in the building.

### 3.3 The invariant

> **`Ingredient.stock` ≡ Σ (ledger rows for that ingredient), always.**

This is the load-bearing change. Today the equality is false: `createIngredient` writes an opening `currentStock` with no ledger row, so `reopenDailyStock` — which recomputes stock as the full ledger sum — silently wipes every ingredient it touches. The fix is structural: **ingredient creation writes an opening `purchase` row.**

Once Σ ledger is authoritative:

- reopening a register becomes a clean reversal of that register's own rows,
- drift is detectable with a one-line audit query,
- `stock` is a safe cache rather than a second source of truth.

### 3.4 One write path

`stockMutator.updateIngredientStock` remains the sole writer, unchanged in shape: bulk write → ledger rows → availability recompute → debounced socket → aggregator sync. The redesign removes the three code paths that currently bypass or duplicate it (`reopenDailyStock`'s direct `$set`, the `stockRemaining` counter, and the register's per-keystroke write).

---

## 4. The four industry gaps

Researched against Toast, Restaurant365, Stockcount, meez, Apicbase, Evergreen and Petpooja. Most of our model already matches standard practice — sub-recipes shared across dishes, purchase-UOM ≠ recipe-UOM, par levels, POS auto-depletion, supplier invoices feeding cost. Four things we lack:

**1 · Variance as a percentage, with bands.** The standard framing is theoretical vs actual:

```
theoretical usage = units sold × recipe quantity
actual usage      = opening + purchases − closing
variance          = actual − theoretical
```

Bands are consistent across sources: **under 3% normal, 3–5% investigate, 5%+ a real problem.** Replaces our 0.01 absolute tolerance. A reason is required only on amber and red.

**2 · Count cadence per ingredient.** Standard practice is weekly for high-value (proteins, seafood, spirits), bi-weekly for mid-range, monthly for dry goods — not everything every day. The register shows only what is **due today**, typically 8–15 rows instead of 200. This is the single biggest adoption lever in the spec.

**3 · Count sheets ordered by storage location.** Walk-in, dry store, bar, counter, prep line — so counting is one physical pass per shelf. We sort by category today, which sends staff walking the kitchen once per category.

**4 · Ingredient yield / trim loss %.** 1 kg of onion yields ~0.85 kg usable. We have a batch-yield divisor on recipes but nothing at the ingredient level, so food cost is silently understated on everything peeled, trimmed or portioned.

---

## 5. Screens

Four. Everything else is an action on a row, or ships switched off.

| Screen | Purpose | Device |
|---|---|---|
| **All stock** | One list of everything held. The home screen. | Phone-first |
| **Daily register** | The end-of-day ritual. Kept a separate screen. | Phone-first |
| **Recipes & mixes** | Setup — what a dish uses. Touched monthly. | Desk |
| **Reports** | Stock report, variance, value on shelf. | Desk |

All four names exist today (§2). No screen acquires a new label.

### 5.1 The collapsing move

**"Take stock", "Restock" and "Log waste" stop being screens and become actions on a row.** Today you choose a screen, then hunt for the ingredient inside it — but you already knew which ingredient you meant. Tapping *Milk* on the All stock list opens **Count it · Add stock · Log waste · Edit details**. Three screens disappear with no capability lost.

### 5.2 Where each old surface goes

| Today | Minimal |
|---|---|
| All stock / Ingredients | **All stock** — it *is* the home screen |
| Take today's stock | row action "Count it" |
| Restock | row action "Add stock" |
| Log waste | row action "Log waste" |
| Preparations / mixes | ingredients in the All stock list, marked *mix* |
| Stock links | a line in **Recipes & mixes** — a drink that *is* an ingredient is a one-line recipe |
| Packaging rules | the **Packaging** section inside **Recipes & mixes** |
| Stock overview / dashboard | top of **All stock** — "Low or out", sorted first |
| Alerts | the same "Low or out" group. No separate inbox |
| Stock report | **Reports** |
| Order supplies / Purchase orders | **off by default** |
| Suppliers | **off by default**, arrives with purchase orders |

### 5.3 Off by default

Purchase orders, Suppliers and the Daily register ship **dark**, enabled per outlet.

Benne Podi, Affocarto, Luscious and Radhe buy from the market and note it; they never raise a PO, and a nightly full-register ritual is ceremony they will skip. Shipping those on for everyone is precisely how a four-screen product grows back into a twelve-tab one. 9 Teas and K-Town get them switched on, where the volume earns it.

### 5.4 Daily register — before and after

| Today | After |
|---|---|
| Every active ingredient, often 200 rows | Only what's **due today** — 8–15 rows |
| Sorted by category → one kitchen walk per category | Grouped by **location** → one pass per shelf |
| Tolerance 0.01 absolute — explain ten grams | Variance as **%**, banded 3 / 5 |
| Reason mandatory on nearly every line | Reason on amber and red only |
| Writes stock on **every keystroke** | Applies **once, on submit** |
| Reopen recomputes from the whole ledger — destructive | Reopen reverses its own rows |
| ~20 minutes; in practice, skipped | ~3 minutes |

The register also shows **"Showing 11 of 187 · see all"**, so a short list does not read as missing stock.

### 5.5 Copy decisions

- **"Served with — free"** heads the complimentary section in Recipes, so a manager sees at a glance what leaves unbilled.
- **"should be"** rather than "expected" on count screens — *"Paneer, should be 4.20 kg."*

### 5.6 Route gating

All inventory screens move behind a single gate honouring both the `inventory` plan feature and `flags.inventoryV2`. Today the Direction-D sub-routes (`/inventory/take`, `/stock`, `/restock`, …) are plain routes in `App.jsx` with no flag and no plan check — only the API refuses.

---

## 6. Correctness fixes

Audit findings resolved by construction, not patched.

| Problem | Fix |
|---|---|
| Swiggy/Zomato orders never deduct (`aggregator.webhook.controller.js:79`) | Aggregator ingest calls the same rule engine as every other order |
| Round-adds & reconcile drop variant/modifier/combo context and skip packaging (`orderRound.service.js:44`, `orderReconcile.service.js:52-72`) | One `applyRules(order)` entry point; no shortcut signature exists |
| Deduction failures swallowed to `console.error` behind a fire-and-forget response | Failures write `InventoryAlert(type: stock_apply_failed)`, visible and retryable |
| `orderRound` comments "a failure here must abort" but `deductRecipeStock` cannot throw | `applyRules` throws; callers decide. Punch path still responds first, but records the failure |
| Two systems write `MenuItem.isAvailable` | Legacy `stockRemaining` counter and its midnight reset cron deleted. The engine is sole owner of sold-out |
| `maxServable` ignores unit conversion — off by up to 1000× (`unifiedInventory.controller.js:108-110`) | Read model calls the same `servable()` the engine uses |
| Register writes stock per keystroke; reopen recomputes the world (`dailyStock.controller.js:365`) | Count applies once at close; reopen reverses its own rows |
| Auto-linker overwrites the recipe editor (`inventory.controller.js:1250`) | One recipe per (scope, match) — no second writer |
| Ingredient created with stock but no ledger row | Creation writes an opening `purchase` row |
| PO receive and quick purchase overwrite `costPerUnit` with no history | Cost changes write a dated cost row; last-price-wins becomes visible rather than silent |
| `deleteIngredient` is a hard delete, orphaning recipes and ledger rows | Soft delete (`isActive: false`) when referenced; hard delete only when unreferenced |
| `expected_stock.py` mixes UTC day boundary with business-local baseline (lines 88-89 vs 143-146) | Both halves use business timezone |

### Availability, stated once

`servable(menuItemId)` = the minimum across that item's recipe lines of `floor(stock ÷ per-portion)`, with unit conversion and variant resolution applied, combos resolved from components, manual overrides winning. It stays behind the per-outlet auto-disable setting, defaulting **off** on migration so no outlet's menu changes the day it cuts over.

---

## 7. Migration

New collections beside the old ones, per-outlet cutover behind `flags.inventoryV2`.

| Today | During cutover | After legacy deleted |
|---|---|---|
| `ingredients` | `ingredients_v2` | `ingredients` |
| `recipes` | `recipes_v2` | `recipes` |
| `stocklogs` | `stocklogs_v2` | `stocklogs` |
| `dailystocks` | `dailystocks_v2` | `dailystocks` |
| `purchaseorders` | `purchaseorders_v2` | `purchaseorders` |
| `preparations` | folded into `ingredients` as `kind: made` | — |
| `packagingrules` | folded into `recipes` as a scope | — |

`suppliers`, `ingredientcategories` and `inventoryalerts` carry over unchanged.

### Steps, run during closed hours

1. Copy ingredients + preparations → `ingredients_v2`. Default the new fields: `yieldPercent: 100`, `location: unassigned`, `countCadence` seeded from stock value and turnover, all editable after.
2. Convert all five link types → `recipes_v2`.
3. Copy `stocklogs` → `stocklogs_v2`, type names unchanged.
4. Write the reconciling opening `purchase` row per ingredient so the §3.3 invariant holds from the first second.
5. Verify, then flip the flag.

### Abort conditions

Migration rolls back unless **both** hold:

- `Σ ledger === stock` for every ingredient.
- Recipe count equals the sum of the five old link types.

Any `stockLink` with a missing `unit` is **flagged for review, not migrated** — those are the rows silently deducting 1 kg per sale today, and migrating them faithfully would carry the bug forward.

### Cutover order

**Sip & Kush** (the only non-live store, nothing to break) → **one live outlet**, watched a week → **the remaining outlets** → **delete legacy**.

---

## 8. Build slices

One spec, planned and shipped one slice at a time.

| # | Slice | Contents | Visible |
|---|---|---|---|
| 1 | **Foundation** | `ingredients_v2`, `recipes_v2`, `stocklogs_v2`, one write path, the invariant, migration script + verification. (`dailystocks_v2` lands in slice 4, `purchaseorders_v2` in slice 6 — nothing reads them before then) | No |
| 2 | **Deduction correctness** | `applyRules()` single entry · aggregator deducts · rounds & reconcile pass full context · failures alert · `stockRemaining` retired · shared `servable()` | No — but numbers become true |
| 3 | **Stock screen** | Home list + row actions. Replaces All stock, Take stock, Restock, Log waste | Yes |
| 4 | **Daily register** | Cadence, location grouping, % bands, apply-once-at-close, safe reopen | Yes |
| 5 | **Recipes screen** | One editor: Ingredients · Served with · Packaging, plus category scope | Yes |
| 6 | **Reports** | Theoretical vs actual with bands · yield % in costing | Yes |
| 7 | **Retire** | Delete three UI generations and old collections; drop the `_v2` suffix | — |

Slices 1–2 must be right; 3–6 are each roughly a week and independently shippable.

---

## 9. Testing

**The invariant is the spine.** `Σ ledger === stock` is asserted after *every* operation in *every* suite. It is the single check that would have caught the reopen bug, the missing opening balance and the aggregator leak.

- **Golden-order tests** — one order carrying a variant, a modifier, a combo and a delivery type, asserting exact deductions across all six scopes. Today's code has no equivalent, which is why rounds and reconcile silently drop context.
- **Migration tests** against a fixture shaped like real outlet data, asserting both abort conditions fire when they should.
- **Port the existing 83 tests** to the new engine. They encode real behaviour and stay green throughout.
- **Fix the two broken `quickPurchase` tests** — stale mocks; `recomputeAvailability` now queries `MenuItem` unconditionally and the test never stubbed it.

Server tests run under `node --test`, not vitest, despite a `vitest.config.js` being present. Running vitest against these files reports a misleading "No test suite found". Worth resolving in slice 1.

---

## 10. Risks

| Risk | Mitigation |
|---|---|
| Migration corrupts a live outlet | Two abort conditions; Sip & Kush first; closed-hours window; old collections untouched and reversible by flag |
| Complimentary lines suddenly deduct → stock drops sharply on day one | These lines do not exist today, so migration creates none. An owner adds "80 ml sambar" deliberately, one dish at a time. Nothing starts deducting on its own |
| Aggregator deduction turned on → stock drops for Dyno outlets | Same: expected and correct, but flagged in the cutover checklist so it is not read as a bug |
| **Rounds and edits start moving different stock on LEGACY outlets, the day slice 2 ships — before anyone is cut over** | This is the "no visible change, but numbers become true" line, and it is the one place where it *is* visible. `orderRound` and `orderReconcile` handed the deduction engine a `{ menuItemId, quantity }` shortcut, so a round-added or edited line lost its variant and its combo components. It now passes the whole line. An outlet with per-variant recipe quantities or combo recipes will see a **Flash POS round or an Edit-panel change consume a different amount than it did yesterday** — 9 Teas (Half/Full), Luscious (S/L bowls) and any outlet with `variantQuantities` on a recipe. The new number is the recipe's own; the old one was the full-size quantity charged for a half portion. **Packaging on a legacy outlet is not affected** — a round or an edit still hands out no extra box, exactly as before, because the legacy packaging pipeline is skipped wholesale on a partial call. On a **v2** outlet it is different, and correctly so: the migration folds a `scope: 'dish'` PackagingRule into that dish's `item` rule, and a round-add fires item scope, so a round buys the box that dish is packed in. Only the once-per-*bill* rules (`bill`, `order_type`) are held back on a partial call, which is the rule that was ever meant by "one bag per bill". Flag it in the cutover checklist so the first "our batter usage changed" report is read as the fix landing, not as a bug |
| **`GET /inventory/unified` returns a different `maxServable`, for every Growth+ outlet, flag or no flag** | The third live change, and the only one on a read path. `maxServable` used to be one recipe line's ratio with **no unit conversion** — a 200 g line against a kg ingredient read 1000× low — and it now comes from the same `servableAnyVariantDetail` the engine uses: the whole recipe's limit, unit-converted, folded to the best size still cookable, floored at zero, plus a new `maxServableVariant` naming that size. The number is now `> 0` exactly when the engine leaves the dish on the menu, which is the point; but it can be **up to 1000× higher** where units differ, and it errs *high* on a sized dish where the old one erred low. The dashboard cell is behind `flags.unifiedInventoryPage`, so most outlets see nothing — but the **endpoint** is behind the `inventory` plan feature only, and `/inventory/stock` (AllStock) and `/inventory/restock` (Restock) call it unflagged. Neither renders the field today; a screen that starts to must read it as "portions of the best size", not "portions of the size I meant" |
| Auto-disable flips menus unexpectedly | Defaults **off** on migration, unchanged from today |
| Four screens grow back to twelve | PO, Suppliers and Daily register ship dark. Adding a screen requires deleting one |

---

## 11. Open items for planning

- Cadence seeding heuristic — value × turnover, thresholds to be set in slice 4.
- Whether `Reports` folds into `Stock` as a date-range toggle. Decided **no** for now; revisit after slice 6.
- Central-kitchen and multi-outlet transfer remain out of scope and unspecified.

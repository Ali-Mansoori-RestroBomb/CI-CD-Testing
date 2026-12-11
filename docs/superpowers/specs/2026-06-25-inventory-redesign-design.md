# Inventory — Rethink & Redesign (Design Spec)

**Date:** 2026-06-25 · `[global]` (all segments). Plan inventory from scratch — **reusing the existing engine** (Ingredient / Recipe / Preparation / `stockMutator` one-write-path / StockLog / availability recompute) — to make it **correct, complete, and genuinely easy for an owner/manager**.

**North star.** The owner only ever wants three numbers: **what do I have · what's running low · where is money leaking (waste + variance).** Everything below feeds those. The manager wants to *do* things in one tap during a rush.

---

## 1. What exists today (reused, not rebuilt)

- **Ingredients** — raw stock items: `unit` (enum: kg/g/litre/ml/piece/dozen/bunch/pack), `currentStock`, `minimumStock` (par), `costPerUnit`, category. The single source of truth.
- **Recipes** — per dish: `{ ingredientId, quantity }[]` + `yield`. Selling a dish deducts these.
- **Preparations** — sub-recipes (sauces, chutneys, batters): ingredients + yield + optional price + `calculatedCost`; can link to modifier options.
- **`stockMutator.updateIngredientStock`** — the **one write path** for `currentStock`. Writes a `StockLog` (purchase/consumption/waste/adjustment/production) and re-runs `recomputeAvailability` (`maxServable = floor(currentStock / recipe.qty)`, auto-flips `isAvailable`). **Non-negotiable: all stock math threads through here.**
- **Screens** — 12 tabs (all · register/EOD · alerts · dashboard · ingredients · recipes · preparations · suppliers · stock-report · stock-take · purchase-orders · waste), in a ~1,700-line `InventoryPage.jsx` + thin `UnifiedInventoryPage` dispatcher.
- **Brain** — nightly par-suggester + expected-stock.

**Critical gap in the engine:** there is **zero unit conversion** — a recipe quantity is blindly assumed to already be in the ingredient's stored unit (`deduction = ri.quantity * qty / yield`, raw). No tsp/tbsp/cup; no kg→g; no ratios.

---

## 2. The model we're moving to

### 2a. One "Items" list — every item is **Bought** or **Made**
Collapse the confusing Ingredients-vs-Preparations split into **one Items list**, each carrying a **Bought / Made** badge.

- **Bought** (potato, oil, *bought* chilli/BBQ sauce, containers, tissues): you enter **unit + how much + cost**. Cost is yours to type. (= today's `Ingredient`.)
- **Made** = a **Mix** (in-house chilli-garlic sauce, **stuffing** = potato+onion+lettuce, batter, base masala): you list **what goes into it**; its **cost is auto-calculated** from those items. You never type its price. (= today's `Preparation`, generalised.)

**Adding an item is one fork:** `+ Add item → Buy it | Make it`. Everything downstream (deduction, availability, cost, ratios) falls out of that choice.

A **Mix is used in a dish recipe exactly like a single ingredient** ("add Stuffing") — the owner thinks "add stuffing", the engine deducts potato+onion+lettuce underneath. The **3:2:1 sauce** and the **mixed-veg stuffing** are the *same feature* (a Mix = components + quantities; the ratio is just the quantities).

- **Mix cost** = Σ(component qty × component cost) ÷ yield — auto, always current.
- **Mix deduction (v1): live** — selling a dish that uses a Mix subtracts the Mix's raw components in proportion. No batch step. (Batch-production tracking — "made a 5L tub of sauce" → produces Mix stock that depletes — is a **later** option per Mix.)
- **Nesting (v1):** a Mix is built from **Bought items only** (one level). Mix-inside-a-Mix is a later enhancement (open decision).

### 2b. Units that just work (E1)
- **Expanded unit list** grouped by **family**: **mass** (g, kg) · **volume** (ml, l, tsp, tbsp, cup) · **count** (piece, dozen, bunch, pack). ("spoon" = tbsp; "pinch" optional.)
- **Hybrid conversion (model A):**
  - **Within a family → auto-convert** by fixed ratios (g↔kg, ml↔l↔tsp↔tbsp↔cup, piece↔dozen). Zero owner setup.
  - **Cross-family (a volume unit on a mass-tracked item, or vice-versa) → one optional per-item density** ("1 cup of *this* = X g"), asked **once** only when actually needed.
- A **recipe/Mix line gets its own unit** (defaults to the item's stored unit → **fully backward-compatible**, existing recipes unchanged). At save: same family → auto-convert; cross-family without a density → **reject with a clear message** ("set how many grams are in 1 cup of Oil").
- **Conversion happens upstream of `stockMutator`** — convert the line qty to the item's stored unit, compute the delta, then call the one write path. The mutator's internals never change.

### 2c. Packaging / consumables (new layer)
Containers, spoons, forks, tissues, boxes, bags — **Bought items** (unit: piece) that aren't recipe ingredients but are consumed **per order**. **Packaging rules** deduct them:
- **By order type** — "every *takeaway* → 1 container + 1 fork + 2 tissues" (dine-in → none).
- **By item** — "this dish always → 1 box."
- **By order/bill** — "every bill → 1 bag."

Set once in settings; deducts automatically at punch/settle through the same `stockMutator` path (type `consumption`, referenced to the order). Surfaces in low-stock alerts like any item ("tissues running low").

### 2d. Real-time wastage — one tap, rush-proof
Two kinds, both through the waste path (`StockLog` type `waste`):
- **Prepared/cooked item** (burned roti, dropped plate): a **Waste** quick-grid on the **KDS** (and inventory) — tap the dish → logs 1 waste + **subtracts its recipe** (flour/oil) as waste. Tap N times = N wasted. Optional reason chip (*burned/dropped/overcooked/spilled*), skippable.
- **Raw item** (paneer spoiled, milk turned): pick the item + qty in inventory.
- **Wastage report**: by item, cost, reason, time-of-day ("14 rotis 1–2pm = ₹420") → the owner sees where/when money burns.

### 2e. Variance & costing (the "money leaks" number)
- **Variance at stock-take**: system shows **expected** (opening + purchases − sales − waste) vs **counted**; flags the gap ("system 4kg, counted 3kg → 1kg unaccounted") → catches theft / over-portioning / missed waste.
- **Costing (auto):** Mix cost, **dish cost + margin** (recipe cost vs price), **food-cost %** (theoretical vs actual usage value), **waste cost**, **dead-stock** flag.

---

## 3. Automation map (the daily loop — ✓ exists · ＋ new)
- **Buy / receive:** ✓ POs · ＋ auto-suggest a PO from low stock + last supplier · ＋ "receive delivery" → stock up + refresh costs · ＋ supplier price-creep alert
- **Use (live):** ✓ auto-deduct on sale · ✓ auto-unavailable dish when out · ＋ one-tap waste · ＋ packaging auto-deduct · ＋ Mix live-deduct · ＋ batch-production (later)
- **Watch:** ✓ low-stock alerts · ✓ expected-stock (brain) · ＋ "running out this rush"
- **Count (EOD):** ✓ stock-take/register · ＋ expected-vs-counted variance
- **Money (auto):** ＋ Mix cost · ＋ dish cost/margin · ＋ food-cost % · ＋ waste cost · ＋ dead-stock

---

## 4. UI direction (make it easy)
The principle: fewer concepts, fewer taps, no math. The full 12-tab → simple redesign is **its own phase (with the companion + the owner's eye)**, but the target shape:
- **One "Items" list** (Bought/Made badge, search, low-stock first) replacing separate Ingredients/Preparations tabs.
- **+ Add item → Buy | Make** wizard; Make = a tiny component list with live cost.
- **Recipe/Mix builder**: a list where each line is an Item + qty + unit (auto-converts), Mixes selectable like ingredients.
- **Waste**: a one-tap grid (KDS + inventory).
- **Packaging**: a small settings block of rules.
- Home = the three numbers (have / low / leaks). NO emoji, real inline SVG icons.

---

## 5. Architecture & constraints
- **Reuse**: `Ingredient` (Bought items), `Preparation` (Made/Mix), `Recipe`, `StockLog`, **`stockMutator` (one write path)**, `recomputeAvailability`, the alerts/PO/stock-take infra.
- **One-write-path rule is absolute** — every new deduction (waste, packaging, Mix, converted recipe) computes its delta **upstream** then calls `updateIngredientStock`. Never `$inc currentStock` directly.
- **Backward-compatible** — a recipe/Mix line with no explicit unit = the item's stored unit (factor 1); existing data untouched, no migration required. New fields default to the old behaviour.
- **Plan-gating**: stays under the existing `inventory` plan feature.
- NO emoji. Server tests `node --test` + mongomemory; client vitest.

---

## 6. Proposed v1 cut (build first, autonomously) vs later

**v1 — "Correct engine + the two highest-ease wins" (this build):**
1. **Units (E1)** — expanded list + families + hybrid conversion + per-item density + recipe/Mix line units + save-time validation, threaded upstream of `stockMutator`. **(E2 fractional = verify/harden; mostly already works.)**
2. **Items = Buy or Make + Mixes** — formalise the unified model: a **Mix usable as a recipe line**, **auto-calculated Mix cost**, **live deduction**. (Reuse Preparation; allow a Mix in `Recipe.ingredients` / add a `Recipe.mixes[]`.)
3. **One-tap wastage** — the KDS waste grid (prepared-item → deduct recipe) + raw-item waste + the wastage report.
4. **Minimal UI** to drive the above: unit selector on recipe/Mix lines, the Buy/Make add flow, the waste grid. (Functional, not the full visual redesign.)

**v2 — Packaging & consumables** — Bought consumables + per-order-type/item/order packaging rules + auto-deduct at settle.

**v3 — Variance & costing** — expected-vs-counted variance at stock-take; dish margin + food-cost % + waste-cost + dead-stock dashboards.

**v4 — Full inventory UI/UX redesign (E3)** — the simple one-Items-list, fewer-tabs screens, with the visual companion + owner review.

**Later/optional:** Mix batch-production tracking; Mix-in-a-Mix nesting; auto-PO + receiving + supplier price-creep; "running out this rush" live view.

---

## 7. Open decisions (resolve before the v1 plan)
- **Mix as recipe line:** extend `Recipe.ingredients` to accept either an ingredientId or a mixId, vs a separate `Recipe.mixes[]`. (Lean: a `kind: 'ingredient'|'mix'` discriminator on the line.)
- **Density storage:** per-item `densityGramsPer[unit]` map vs a single `gramsPerCup` + derive. (Lean: a small per-item conversion map, only for cross-family.)
- **Waste entry point priority:** KDS-first (rush) confirmed; does the waste grid show *all* menu items or an owner-pinned "fast waste" set?
- **v1 UI scope:** how much of the unified Items list ships in v1 vs deferring fully to v4.

## 8. Testing
- Unit conversion: within-family (kg→g, l→tbsp), cross-family with/without density (reject path), backward-compat (no unit = item unit). Deduction + availability with converted units (the `floor` invariant holds).
- Mix: cost auto-calc; live deduction subtracts components in proportion; Mix used in a recipe deducts correctly; one-write-path (every delta via `updateIngredientStock`, StockLog written).
- Waste: prepared-item waste deducts the recipe as `waste`; raw waste; report aggregation.
- No-regression: existing recipe deduction + availability unchanged when no units/mixes used.

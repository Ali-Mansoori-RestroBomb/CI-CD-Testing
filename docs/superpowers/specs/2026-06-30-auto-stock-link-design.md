# Auto Stock-Link for Single-Product Items — Design Spec

**Date:** 2026-06-30 · `[server + client]` Make single-product menu items (beverages, dimsum, momos — anything tracked as **pieces** with no recipe) **auto-deduct** from a same-named stock ingredient when ordered from POS or PWA, variant-aware (a 4pc deducts 4, a 6pc deducts 6, a beverage deducts 1). Replace the confusing in-recipe-editor "Draws from stock" control with a dedicated, auto-suggesting **"Link products to stock"** screen.

---

## Why / Problem
Today, to make a beverage/pc item deduct from stock the owner must open the **recipe** editor, expand a "Draws from stock" panel, and pick an ingredient + qty + unit + per-variant amounts. This is confusing (a single product is not a recipe) and easy to get wrong; owners don't do it, so stock never moves. Owners already create a stock **ingredient** named like the menu item (`Veggie Momo`, `Watermelon Drink`, `Wild Mushroom Dim-sum`) — the system should just connect them.

## Goals
- A single-product menu item **auto-deducts** from its linked stock ingredient on every order (POS + PWA), **variant-aware**.
- Linking is **near-zero effort**: the system auto-suggests the ingredient by name; the owner confirms once (or bulk "Link all").
- Universal — works for any restaurant, not hard-coded to K-Town/dimsum.
- **Recipe (BOM) items are never touched** by this feature.
- **Add-ons (modifier options) can draw directly from a stock ingredient** (Extra Cheese → Cheese 30 g) without needing a Preparation — deducted independent of the dish's recipe.

## Non-Goals / Hard Constraints
- **Items that have a real recipe (≥1 ingredient line) are EXCLUDED end-to-end** — not listed on the link screen, never auto-parsed, never auto-linked. They deduct via their recipe exactly as today. (The empty-recipe-shell guard bug that blocked stockLink was already fixed — commit `3287ccb2`.)
- No fuzzy matching at **deduction** time — the link is stored explicitly (owner-confirmed). Order-time deduction reads the stored link only (robust; no silent wrong deductions).
- No change to the recipe/BOM math, units, or preparations.
- Auto-parsing piece counts must **never** misfire on size/zone variants (`500ml`, `Large`, `AC`).

---

## Architecture (units + responsibilities)

### A. Storage — `MenuItem.stockLink` (existing, reused)
`{ ingredientId, quantityPerSale (default 1), unit?, variantQuantities? }`. The link screen writes `{ ingredientId, quantityPerSale: 1 }`. Variant piece counts are **derived at deduction** (auto-parsed), so the owner does not set per-variant amounts here. `variantQuantities` remains an optional manual override (used only if present; not surfaced in the simple screen).

### B. Suggestion engine (server) — `stockLinkSuggester`
`GET /restaurants/:rid/inventory/stock-link-suggestions` → for **candidate** menu items, the best ingredient match + current link status.
- **Candidates** = menu items with **no recipe** (no `Recipe` doc with ≥1 ingredient line for that menuItemId). Recipe items are filtered out.
- **Match ranking** (normalized = lowercase, trim, collapse spaces, strip punctuation):
  1. Exact normalized name equality (`watermelon drink` == `watermelon drink`).
  2. Menu-item tokens are a subset of ingredient tokens, or vice-versa (`wild mushroom` ⊂ `wild mushroom dim sum`).
  3. One name contains the other as a substring.
  Pick the single highest-ranked ingredient; ties → none suggested (owner picks). Return `suggestionConfidence: exact | partial | none`.
- Response per item: `{ menuItemId, name, hasVariants, linkedIngredientId | null, suggestedIngredientId | null, suggestionConfidence }`.

### C. Link screen (client) — `StockLinkPage` (new inventory tab "Link to stock")
A table: **Menu item** · **Ingredient** (a `<select>` pre-set to the linked or suggested ingredient) · **Per-sale** (qty, default 1; piece-variant items show "auto from choice (4pc→4)" instead of a number) · **action** (Link / Linked✓ / Unlink). Header button **"Link all suggested"** writes every `exact`/`partial` suggestion in one call. Grouped: *Needs linking* (suggested) first, *Linked* below. Items the owner unlinks clear `stockLink`. Lives in the new inventory home as its own tile/route (`/inventory/stock-links`); reachable from the existing inventory area.
- Writes via `POST /restaurants/:rid/inventory/stock-links` `{ links: [{ menuItemId, ingredientId, quantityPerSale }] }` and `DELETE …/stock-links/:menuItemId`. (Reuses the existing `MenuItem.stockLink` allowlist on the menu-update path under the hood.)

### D. Deduction (server) — `deductRecipeStock` stockLink branch (existing, refined)
For an order item whose menu item has a `stockLink` **and no recipe with ingredients** (the existing guard, already fixed):
- **Pieces per sale** resolution order:
  1. If `stockLink.variantQuantities` matches the order variant → that (manual override).
  2. **Auto-parse:** if the **linked ingredient's unit is piece-based** AND the order line's `variantLabel` matches `^\s*(\d+)\s*(pc|pcs|piece|pieces)?\s*$` → use the captured integer (`4pc`→4, `6pc`→6, `4`→4). This pattern deliberately rejects `500ml`, `Large`, `AC`, `Half`.
  3. Else → `stockLink.quantityPerSale ?? 1`.
- `deduction = piecesPerSale × orderQty`, applied through `stockMutator` (existing path; one `StockLog`, availability recompute). Same for `restoreRecipeStock` on cancel.
- A small pure helper `resolveStockLinkPieces(stockLink, ingredientUnit, orderVariant)` centralizes this so deduction, restore, and availability agree.

### E. Cleanup — recipe editor
Remove the **"Draws from stock"** collapsible **and** the **"Qty per variant"** expander from `RecipesMixes.jsx`. The recipe editor becomes a pure BOM editor (ingredient + qty + unit only). Existing recipes are unaffected; existing `stockLink`s keep working (managed from the new screen).

### F. Add-on (modifier option) ingredient links
Today an add-on deducts only when its modifier option carries a `preparationId` (a made sub-recipe). A single-ingredient add-on (Extra Cheese, Ketchup, Extra Sauce) shouldn't need a whole Preparation. Add an optional **direct ingredient link** on a modifier option.
- **Model:** `MenuItem.modifierGroups[].options[].ingredientLink = { ingredientId, quantity, unit }` (alongside the existing `preparationId`; an option may use either or both — both deduct, additive).
- **Deduction:** in the modifier branch of `deductRecipeStock`, for each selected option with an `ingredientLink`, deduct `toBaseQuantity(quantity, unit, ingredientUnit) × orderQty` into the modifier (prep) delta map — **independent of the dish's recipe** (so cheese-not-in-recipe is fine). Symmetric in `restoreRecipeStock`.
- **Amount is owner-set** (a measured quantity like 30 g / 15 ml) — no auto-parse (add-ons aren't piece-counts). The **ingredient is auto-suggested by the option label** (Extra Cheese → `Cheese`) via the same `stockLinkMatch`.
- **Setup UX:** the "Link to stock" screen gets a second section, **Add-ons**, listing the menu's **distinct modifier-option labels**; each row = label · suggested-ingredient `<select>` · amount + unit · Link. Linking applies the `ingredientLink` to **every option with that label** across the menu (link once, applies everywhere). Unlink clears them.
- **Link API:** `POST …/inventory/addon-links` `{ links: [{ optionLabel, ingredientId, quantity, unit }] }` sets `ingredientLink` on all matching options; `DELETE …/inventory/addon-links/:label` clears them.

### G. Availability (bonus, already built; gated)
`recomputeAvailability` already flips a stockLink item unavailable when its ingredient hits 0 (and the empty-recipe guard fix lets it). It persists only when `Restaurant.flags.unifiedInventory` is on — unchanged here; documented so it can be enabled per restaurant once stock data is trusted.

---

## Data flow (end to end)
Owner creates menu item `Wild Mushroom` (variants 4pc/6pc) + ingredient `Wild Mushroom Dim-sum` (piece) → opens **Link to stock** → row shows `Wild Mushroom → Wild Mushroom Dim-sum (partial)` → taps **Link all** → `stockLink={ingredientId, quantityPerSale:1}` saved. Customer orders `Wild Mushroom (6pc)` ×2 from PWA → `deductRecipeStock` finds no recipe, resolves pieces: ingredient is piece-unit + label `6pc` → 6 → deducts `6×2 = 12` from `Wild Mushroom Dim-sum`. A `Watermelon Drink` order → no variant → `quantityPerSale 1` → deducts 1.

## Error handling / edge cases
- Menu item with a recipe (≥1 line) → never a candidate, never auto-parsed (hard constraint).
- No suggested match (ambiguous/none) → row shows "Pick ingredient" with an empty select; nothing auto-linked.
- Linked ingredient deleted → `stockLink` dangles; deduction no-ops (ingredient lookup misses) and the row shows "ingredient missing — relink".
- Variant label with no parseable pieces on a piece-unit item (e.g. `Half`) → falls back to `quantityPerSale` (1); owner may set `variantQuantities` override if needed.
- Non-piece ingredient (kg/litre) linked → auto-parse skipped; uses `quantityPerSale` (the screen still allows it but is piece-oriented).
- Combos: a combo's picked component items resolve their own stockLink the same way.

## Testing
- **`resolveStockLinkPieces`** (pure): `4pc`/`6pc`/`4`→ number on piece unit; `500ml`/`Large`/`Half`→ fallback to quantityPerSale; non-piece ingredient → fallback; variantQuantities override wins.
- **Deduction** (in-memory Mongo): beverage (no variant) deducts 1×qty; dimsum 4pc deducts 4, 6pc deducts 6; an item **with a recipe** + a same-named ingredient deducts via the recipe ONLY (stockLink ignored); restore symmetric.
- **Suggester**: exact, token-subset (`Wild Mushroom`↔`Wild Mushroom Dim-sum`), no-match; recipe items excluded from candidates.
- **Link API**: bulk link writes stockLinks; unlink clears; ownership-scoped to restaurant.
- **Client**: StockLinkPage renders suggestions, "Link all" posts the batch, linked rows move to the Linked group; recipe editor no longer shows "Draws from stock"/per-variant.
- No-regression: existing recipe/deduction/availability/menu tests stay green.

## Build slices
1. `resolveStockLinkPieces` helper + wire into deduction/restore (server) — base-item piece behavior.
2. Suggester endpoint + matching (server).
3. Base-item link/unlink API (server).
4. `StockLinkPage` (base-items section) + new inventory route/tile (client).
5. Remove "Draws from stock" + per-variant from recipe editor (client).
6. Add-on `ingredientLink` model + deduction/restore in the modifier branch (server).
7. Add-on suggester (distinct option labels) + addon-link API (server).
8. Add-ons section on `StockLinkPage` (client).
9. Verify + no-regression (base items + add-ons).

## Constraints
ES modules server; React/Vite/Tailwind client; **no emoji** (inline SVG). Server tests in-memory Mongo (some files use vitest — match the file's runner); client vitest under node 22 x64; `npm run build` clean. `currentStock` only via `stockMutator`. Recipe-BOM items untouched. No data migration (existing `stockLink`s keep working).

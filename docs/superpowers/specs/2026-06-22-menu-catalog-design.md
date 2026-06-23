# Menu / Catalog Improvements — Design Spec

**Date:** 2026-06-22 · **Slice 4** of the repairtree backlog.
**Goal:** Three menu/catalog fixes: (D1) make the menu-item variants/add-ons editor clear, (D2) add a "Vegetable" ingredient category, (D4) make the "today's special" toggle easy for the owner to set.

**Scope:** owner client + a one-line server enum. No data migration. The customer PWA already renders variants/add-ons and today's-special; no PWA changes.

---

## D1 — Menu-item editor: variants vs add-ons made clear

**Problem:** The menu-item form (`client/src/pages/owner/MenuManager.jsx`, ~lines 900–1370) has two price-affecting sections that owners confuse: **Price variants** (`priceVariants` + a `variantType`, template-dropdown driven) and **Modifier groups** (`modifierGroups`, add-ons with `priceAdjust`). Owners want **user-defined custom choices** (e.g. a wrap that comes in "Wheat roti" / "Maida roti", each priced) and it's unclear how — the template-driven variants UI hides the custom path, and the two sections overlap.

**Design (editor-only; NO schema change):**
- **Rename "Modifier groups" → "Add-ons & choices"** and make it the primary, clearly-explained section. Each group exposes:
  - a **name** (free text, e.g. "Roti type", "Extras"),
  - a **Required** toggle (must the customer pick one?),
  - a **Single / Multiple** choice switch,
  - **options** with **free-text custom labels** + a price each ("Wheat roti +₹0", "Maida roti +₹10").
  - Plain help text: *"Named choice groups — like 'Roti type' or 'Extras'. Required = customer must pick. Single = pick one, Multiple = pick several."*
  - This one mechanism covers required single-choice (roti type), optional multi (extras), AND **multiple groups = multiple axes** on one item.
- **"Price variants" → a small, optional, clearly-separate "Price by size" box** for the base-price-by-size/portion case only (Half ₹120 / Full ₹200, where the variant is the *whole* price). Help text: *"Same item in sizes, each a full price. Most items don't need this."* Keep the existing template quick-fills as optional convenience, but custom labels are always editable.

**Data mapping (existing schema):**
- Each "Add-ons & choices" group ⇒ a `modifierGroups[]` entry `{ id, name, required, min, max, options:[{ id, label, priceAdjust }] }`. **Single** ⇒ `max:1` (and `min:1` when Required, else `min:0`); **Multiple** ⇒ `max` = option count (or a large number) with `min:0` (or `min:1` when Required).
- "Price by size" ⇒ `priceVariants[]` `{ key, label, price }` + `variantType` (set to `'portion'` for size/portion, `'custom'` when the owner free-names them). The `key` is auto-derived from the label (slug) — **the owner never edits a raw `key`** (removing that fiddly field from the UI).

**Files:** `client/src/pages/owner/MenuManager.jsx` (the pricing + customization sections). Consider extracting the add-ons editor into a focused `client/src/components/owner/AddonsEditor.jsx` if it keeps MenuManager readable (MenuManager is large) — implementer's call, follow existing patterns.

**Out of scope:** changing how the PWA prices/renders variants or modifiers (already works); a 2-D variant matrix (multiple groups already cover multi-axis).

---

## D2 — "Vegetable" ingredient category

Add `'Vegetable'` to the fixed ingredient-category list in **both** places (they must stay in sync):
- Client: `client/src/pages/owner/InventoryPage.jsx:30` — the `INGREDIENT_CATEGORIES` const.
- Server: `server/src/models/Ingredient.js:~19` — the `category` enum.

Place it sensibly in the list (e.g. after "Produce"). No migration. (Note: the model also has an unused `categoryId` ref to an `IngredientCategory` collection — ignore it; the fixed enum is the live mechanism.)

---

## D4 — Surface "today's special" for the owner

**Finding:** the customer PWA already surfaces today's special prominently (amber "Today's special" badge on each card, a dedicated "Must Try" section, cart upsells). The weak point is the **owner side**: `isTodaysSpecial` is a checkbox buried in the *3rd collapsible section* of the menu-item edit form (`MenuManager.jsx:~1389`).

**Design:** make it a **per-item quick toggle on the menu-management list** so the owner can star/unstar "today's special" directly from the menu list **without opening the edit form**.
- Add a small "Today's special" toggle/star control on each menu-item row/card in the menu list.
- Toggling fires the existing menu-item update endpoint (a lightweight `PATCH`/update of `isTodaysSpecial` only) + optimistic UI + refetch.
- Keep the existing checkbox in the edit form (no harm), but the list toggle is the "front" path.
- (No PWA change — it already displays the flag.)

**Files:** the menu-management list/card in `client/src/pages/owner/MenuManager.jsx` (or its item-row component); reuse the existing menu-item update API helper.

---

## Testing

- **Client (vitest, node 22 x64):** D1 — the add-ons editor renders a group with name/Required/Single-Multiple/options and emits the correct `modifierGroups` shape (Single→max1, Multiple→max>1, Required→min1); the "Price by size" box emits `priceVariants` with an auto-derived `key` (owner doesn't type a key). D4 — toggling "today's special" on a list row calls the update endpoint with `isTodaysSpecial` and reflects it.
- **Server (node --test):** D2 — an `Ingredient` with `category:'Vegetable'` validates/saves (and an off-list category still rejects).
- Build passes; no-regression on existing menu/inventory suites.
- NO emoji — inline SVG / existing client icon conventions.

## Open decisions (resolve in planning)
- Whether to extract `AddonsEditor.jsx` from `MenuManager.jsx` (recommended if it improves readability) vs editing in place.
- The exact list-row control for D4 (a star icon vs a labeled toggle) — pick the one that fits the existing menu-list design.

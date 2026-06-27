# Zone × Size Pricing (AC/Non-AC alongside Sizes) — Design Spec

**Date:** 2026-06-27 · `[global]` owner + customer feature. Lets a menu item have **both** size variants (Small/Medium/Large, etc.) **and** AC/Non-AC zone pricing — impossible today because variants are one-dimensional (`variantType` is a single choice). Zone becomes a separate *pricing overlay* on top of the size dimension.

**Decisions (from brainstorming):**
1. **Zone dimension:** ship AC/Non-AC now, but store it generically so arbitrary zones (rooftop, garden…) drop in later with no migration.
2. **Base = Non-AC:** the printed/base price is the Non-AC price; AC is an override on top. Delivery / no-zone spots → base.
3. **Entry:** support BOTH a restaurant-wide AC markup AND explicit per-size AC prices; **each item decides** which it uses.
4. **Picker flow unchanged:** the cashier/customer still just picks a *size*; the zone is auto-applied from the spot.

---

## 1. Data model

### 1.1 Size stays `priceVariants[]`; `'zone'` variantType retires
- `priceVariants[]` keeps `{ key, label, price, aggregatorPrice }` — `price` is the **Non-AC / base** price. `variantType` keeps describing the *size* dimension (`portion | serving | piece | custom`). **`'zone'` is removed** from the `variantType` enum (migrated away — §6).

### 1.2 Zone-price overrides (`zonePrices`) — generic, N-zone-ready
Add an optional `zonePrices: [{ zone: String, price: Number }]` overlay on each price-bearing row:
- **per size variant:** `PriceVariantSchema.zonePrices` (for items that have sizes).
- **item-level:** `MenuItem.zonePrices` (for items with **no** sizes — e.g. the existing AC/Non-AC-only items).
`zone` is a free string key (`'ac'` today; `'rooftop'` tomorrow). Absent/empty = no override (use base).

### 1.3 Per-item mode (`zonePricingMode`)
`MenuItem.zonePricingMode: enum ['inherit', 'explicit', 'none'], default 'inherit'`:
- **`inherit`** — apply the restaurant's global zone markup (§1.4) to this item's base prices. (Default; items with no markup configured behave as base.)
- **`explicit`** — use the typed `zonePrices` overrides (per size / item-level). Explicit always wins over global.
- **`none`** — no zone difference; base price in every zone.

### 1.4 Restaurant global markup
`Restaurant.settings.zonePricing: { [zone]: { type: 'percent' | 'flat', value: Number } }` (optional). E.g. `{ ac: { type:'percent', value:10 } }` = AC is +10%. Used by `inherit` items.

---

## 2. The one resolution rule — `resolveZonePrice` (shared, client = server)
A single pure helper, used by the editor preview, both POS pickers, the PWA menu, AND the server pricing — so **preview always equals charge**.

```
resolveZonePrice(row, { zone, mode, globalZoneCfg }) -> Number
  if (!zone || mode === 'none')            return row.price                 // base / delivery / no-zone
  if (mode === 'explicit')
       const hit = row.zonePrices?.find(z => z.zone === zone)
       return hit ? hit.price : row.price                                   // fallback to base if a zone unset
  // mode === 'inherit'
  const m = globalZoneCfg?.[zone]
  if (!m) return row.price
  return m.type === 'percent' ? roundRupee(row.price * (1 + m.value/100))
                              : row.price + m.value
```
- `row` = the selected size variant, or the item itself for no-size items.
- `roundRupee` = round to nearest integer rupee (the app prices in whole ₹). *(lean — see Open decisions.)*
- Lives in a shared module importable by both client and server (e.g. `shared/` or duplicated with a parity test). Today's `getEffectivePrice` (PWA `MenuPage`) + the Fast POS `effectivePrice`/`zoneVariant` logic are **replaced** by this helper.

### 2.1 Zone determination (the spot → zone mapping)
- Dine-in: `table.isAc === true → zone 'ac'`, else base (no override). *(Generalization hook: a future `table.zoneKey` can supply any zone string with no model change; for now only `'ac'` is derived.)*
- Counter / takeaway / delivery / PWA-no-zone → **base** (no zone).

---

## 3. Server is authoritative (no zone undercharge)
The server must NOT trust a client-sent price to decide the zone — otherwise a client at an AC table could send the Non-AC price and undercharge. So:

- `createOrder` + `createManualOrder`: for each line, determine the **zone from the order's table** (`isAc`), validate the `variantKey` against the item's `priceVariants` (resolve the size row; item-level for no-size), then compute the authoritative base/zone price via `resolveZonePrice(row, { zone, mode: item.zonePricingMode, globalZoneCfg })`, then `+= modifierTotal` (the existing add-on resolution, §ref order.controller). The client-sent `price` is used only as a cross-check/display — the **table's zone governs**.
- `validPrices` (the existing allow-list) is extended to include the zone-resolved prices, but the **resolved** price for the table's zone is what's charged.
- Keeps the existing happy-hour price-override (`getActivePriceOverrides`) compatible: an active override still wins as today (resolve order: price_override > zone-resolved base). *(lean — confirm precedence in planning.)*

---

## 4. Editor UX
### 4.1 Per-item (MenuManager)
- The size-template picker is unchanged. Add a compact **"AC pricing"** control per item: **Auto (use global) · Custom · None** → sets `zonePricingMode` (`inherit | explicit | none`).
- **Custom** reveals an **AC price column** in the variant grid (one AC field per size; item-level single AC field for no-size items) → writes `zonePrices:[{ zone:'ac', price }]`. Non-AC column = the existing base `price`.
- **Auto** shows a read-only hint of the computed AC price (base + global markup) so the owner sees the effect. **None** hides AC entirely.
- No emoji; orange design; reuse the existing variant-row editor components.

### 4.2 Restaurant Settings
A **"Zone pricing"** section (general settings): enable AC markup → choose `percent | flat` + value → writes `settings.zonePricing.ac`. One-line helper explaining it applies to all dine-in AC orders for `Auto` items.

---

## 5. POS + PWA display
- **Fast POS** (`OrderScreen` + the new `ItemPickerSheet`): resolve every shown price via `resolveZonePrice` with the **spot's zone**. The size picker shows zone-correct size prices; the cart line price = the zone-resolved size price (+ add-ons, server-authoritative). Zone-only (no-size) items keep auto-pricing with **no popup** (today's behaviour).
- **Customer PWA** (`MenuPage`/`ItemDetailSheet`): dine-in uses the **table's zone**; delivery uses base. The `offerPrice` (happy-hour) overlay and the size picker compose with the zone-resolved base.
- The `aggregatorPrice` (Swiggy/Zomato) is unaffected — zone is dine-in only; aggregator stays base/its own field.

---

## 6. Migration (the 144 existing zone items)
One-off idempotent script `migrate-zone-variants-to-zoneprices.js`:
- For each item with `variantType:'zone'` (or `ac`/`non_ac` priceVariant keys): set base `price` = the Non-AC variant's price, set item-level `zonePrices = [{ zone:'ac', price: <AC variant price> }]`, set `zonePricingMode:'explicit'`, **remove** the `ac`/`non_ac` priceVariants, clear `variantType`.
- Items that have BOTH legacy zone variants AND real sizes don't exist today (1-D), so no conflict.
- Idempotent (skip already-migrated items); reversible; logs a summary. Run manually on prod after review.

---

## Reuse / constraints
- One shared `resolveZonePrice` is the single pricing authority for the zone dimension; client mirrors it (parity test) so preview = charge. Server governs the zone via the table.
- Composes with existing layers without disturbing them: **size** (priceVariants) · **add-ons** (modifierGroups, server-resolved) · **happy-hour** (`getActivePriceOverrides`) · **offers/discounts** (`resolveAppliedOffer`, unchanged). Resolution order documented in the plan.
- ES modules; NO emoji (inline SVG); orange design + shared `ui/`. Backward-compatible: items with no `zonePrices`/markup and `mode:'inherit'` + no global config behave exactly as today (base price everywhere). The picker work just shipped is reused untouched.

## Testing
- **`resolveZonePrice` unit:** explicit hit / explicit fallback-to-base / inherit percent / inherit flat / none / no-zone → base; round-rupee. A **client↔server parity** test (same inputs → same output).
- **Server:** a dine-in order at an **AC table** for a size variant charges the AC price (explicit and inherit cases); the **same item at a Non-AC table** charges base; a client that sends the Non-AC price for an AC table is still charged the AC price (no undercharge); add-ons + happy-hour compose correctly; delivery/counter → base.
- **Migration:** a legacy zone item → base=Non-AC + `zonePrices:[{ac}]` + `mode:'explicit'`, no `ac/non_ac` variants, idempotent on re-run.
- **Client:** the editor grid writes `zonePrices`/`mode`/global markup; the Fast POS + PWA show the zone-correct price for an AC vs Non-AC spot; a no-size zone item still auto-prices with no popup.
- **No-regression:** size-only items, add-ons, offers, and all current pricing unchanged when no zone config is present.

## Build slices
1. **Model + settings** — `priceVariants.zonePrices` + item-level `zonePrices` + `zonePricingMode` + `Restaurant.settings.zonePricing`; retire `variantType:'zone'` from the enum.
2. **`resolveZonePrice` helper** (shared) + parity test; replace the current `effectivePrice`/`getEffectivePrice` zone logic with it.
3. **Server pricing authority** — `createOrder`/`createManualOrder` resolve the line price from the table's zone via the helper; extend `validPrices`; preserve add-on + happy-hour composition (money-safety slice).
4. **Menu editor** — the AC-pricing mode control + AC-price grid column + the Settings global-markup field.
5. **POS + PWA display** — Fast POS picker + PWA menu show zone-resolved prices; zone-only items keep no-popup auto-pricing.
6. **Migration script** (144 zone items) — written, not auto-run.
7. **Verify** — server + client + parity + no-regression.

## Open decisions (leans)
- **Rounding** of inherited (markup) prices: nearest whole ₹ (lean) vs ceil vs no rounding. Lean: round to nearest ₹.
- **Resolution precedence** when a happy-hour override AND a zone price both apply to a dish: lean = the price-override (happy-hour) wins (it's an explicit temporary price); confirm in planning.
- **Settings vs item for the global rule key:** store under `settings.zonePricing.ac` (lean) so it generalizes to `settings.zonePricing.<zone>`.
- **`none` default vs `inherit` default:** lean `inherit` (so a configured global markup applies broadly; owners opt out per item). Migrated legacy items are `explicit`.

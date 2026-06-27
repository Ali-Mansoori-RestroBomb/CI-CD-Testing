# Zone × Size Pricing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Let a menu item have both size variants AND AC/Non-AC zone pricing, via a zone-price overlay resolved by one shared helper (`resolveZonePrice`), with the server authoritative on the zone.

**Architecture:** Size stays `priceVariants[]` (base = Non-AC). Zone is a separate overlay: `zonePrices:[{zone,price}]` (per-variant + item-level) + a per-item `zonePricingMode` + a restaurant-wide `settings.zonePricing` markup. `resolveZonePrice(row, {zone, mode, globalZoneCfg})` is the single pricing rule, duplicated server/client/PWA with a parity test (the offers engine/mirror precedent). The server resolves the zone from the order's table so the client can't undercharge.

**Tech Stack:** Node ESM + Express + Mongoose; React + Vite + Vitest. Server tests `node --test` (`MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`); client `npx vitest run` (node 22 x64).

**Spec:** `docs/superpowers/specs/2026-06-27-zone-size-pricing-design.md`.

## Global Constraints
- **Base price = Non-AC / delivery / no-zone.** Zone override applies only when a spot has a zone (`table.isAc===true → 'ac'`); counter/takeaway/delivery → base. **Server governs the zone from the table** (never trust a client price to pick the zone — no undercharge).
- `resolveZonePrice` must be **byte-identical** across server/client/PWA copies (parity test). Composes with: size (priceVariants) · add-ons (modifierGroups, server-resolved) · happy-hour (`getActivePriceOverrides`, wins over zone) · offers (`resolveAppliedOffer`, unchanged).
- Backward-compatible: no `zonePrices`/markup + `mode:'inherit'` + no global cfg → base price everywhere (today's behaviour). ES modules. NO emoji (inline SVG). Orange design + `ui/`. Client tasks end `npm run build`. Don't commit `sdd/`.

---

### Task 1: Model + restaurant settings

**Files:** Modify `server/src/models/MenuItem.js`, `server/src/models/Restaurant.js`; Test `server/src/models/zonePricingModel.test.js`
**Interfaces — Produces:** `PriceVariantSchema.zonePrices:[{zone,price}]`, `MenuItem.zonePrices:[{zone,price}]`, `MenuItem.zonePricingMode:'inherit'|'explicit'|'none'`, `Restaurant.settings.zonePricing:{ [zone]:{type,value} }`.

- [ ] **Step 1: Read** `MenuItem.js` (PriceVariantSchema ~5-13, the `variantType` enum ~47, item fields) + the `settings` subschema in `Restaurant.js`.
- [ ] **Step 2: Write the failing test** (`zonePricingModel.test.js`, node:test): a MenuItem saves with `priceVariants:[{key:'small',label:'Small',price:100,zonePrices:[{zone:'ac',price:120}]}]` + `zonePricingMode:'explicit'` + item-level `zonePrices`; `zonePricingMode` defaults to `'inherit'`; an invalid mode rejects; a Restaurant saves `settings.zonePricing:{ac:{type:'percent',value:10}}`.
- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/zonePricingModel.test.js` — FAIL.
- [ ] **Step 4: Implement.**
  - `MenuItem.js`: add `zonePrices: { type: [{ zone: { type:String, required:true }, price: { type:Number, required:true, min:0 }, _id:false }], default: undefined }` to BOTH `PriceVariantSchema` and the `MenuItemSchema` (item-level). Add `zonePricingMode: { type:String, enum:['inherit','explicit','none'], default:'inherit' }`. **Remove `'zone'`** from the `variantType` enum (keep `portion|serving|piece|custom`).
  - `Restaurant.js`: add to `settings`: `zonePricing: { type: Map, of: { type: { type:String, enum:['percent','flat'] }, value:{ type:Number } }, default: undefined }` (or a plain subdoc keyed by zone; choose what round-trips cleanly — verify with the test that `settings.zonePricing.ac` reads back).
- [ ] **Step 5: Run the test** + `node --check` — pass.
- [ ] **Step 6: Commit** — `feat(pricing): zone-price model fields + restaurant zone markup setting`

---

### Task 2: `resolveZonePrice` shared helper + parity

**Files:** Create `server/src/utils/zonePrice.js`, `client/src/utils/zonePrice.js`, `customer-pwa/src/utils/zonePrice.js` (identical pure fn); Test `server/src/utils/zonePrice.test.js` + `client/src/utils/__tests__/zonePrice.test.js` (same vectors = parity)
**Interfaces — Produces:** `resolveZonePrice(row, { zone, mode, globalZoneCfg }) -> number`, `applyMarkup(base, markup) -> number`, `roundRupee(n) -> number`.

- [ ] **Step 1: Read** the Fast POS `effectivePrice`/`zoneVariant` (`client/src/pages/owner/spotmap/OrderScreen.jsx` ~160-195) + the PWA `getEffectivePrice` (`customer-pwa/src/pages/customer/MenuTab.jsx` + the `priceZone` from `CustomerSessionLayout.jsx:294`) to see exactly what they compute today (so the helper supersets them).
- [ ] **Step 2: Write the failing test** (server + client, SAME vectors): `resolveZonePrice({price:100, zonePrices:[{zone:'ac',price:120}]}, {zone:'ac', mode:'explicit'})===120`; explicit + zone not in list → `100` (base); `{zone:'ac', mode:'inherit', globalZoneCfg:{ac:{type:'percent',value:10}}}` on base 100 → `110`; flat +20 → `120`; `mode:'none'` → `100`; `zone:null` → `100`; `roundRupee(110.4)===110`, `roundRupee(110.5)===111`.
- [ ] **Step 3: Run** server `… node --test src/utils/zonePrice.test.js` + `cd client && npx vitest run src/utils/__tests__/zonePrice.test.js` — FAIL.
- [ ] **Step 4: Implement** the pure function (see spec §2) in all three copies, identical:
  ```js
  export function roundRupee(n){ return Math.round(Number(n)||0); }
  export function applyMarkup(base, m){ if(!m) return base; return m.type==='percent' ? roundRupee(base*(1+(Number(m.value)||0)/100)) : base + (Number(m.value)||0); }
  export function resolveZonePrice(row, { zone, mode='inherit', globalZoneCfg } = {}){
    const base = Number(row?.price)||0;
    if(!zone || mode==='none') return base;
    if(mode==='explicit'){ const hit=(row?.zonePrices||[]).find(z=>z.zone===zone); return hit? (Number(hit.price)||0) : base; }
    return applyMarkup(base, globalZoneCfg?.[zone]);  // inherit
  }
  ```
  Add a header comment in each copy: "PARITY: keep identical to server/client/pwa copies — see zone-size-pricing plan."
- [ ] **Step 5: Run both tests** — pass.
- [ ] **Step 6: Commit** — `feat(pricing): resolveZonePrice shared helper (server/client/pwa parity)`

---

### Task 3: Server pricing authority (money-safety)

**Files:** Modify `server/src/controllers/order.controller.js` (`createOrder` ~341-356 + `createManualOrder` ~778-792 — the `validPrices`/`price` blocks; both need the table's zone + the item's mode/global cfg); Test `server/src/controllers/zonePriceOrder.test.js`
**Interfaces — Consumes:** `resolveZonePrice` (T2), the model fields (T1).

- [ ] **Step 1: Read** both create paths' price blocks (where `let price = menuItem.price; validPrices=[...]` is built, ~341 + ~778), how the order's `table` (with `isAc`) is loaded, how `restaurant.settings` is loaded, and the existing add-on (`modifierTotal`) + override (`getActivePriceOverrides`) handling that runs right after.
- [ ] **Step 2: Write the failing test** (MongoMemoryServer): seed an AC table + a Non-AC table + an item with a size variant `{small: base 100, zonePrices ac 120}` `mode:'explicit'`.
  - dine-in order at the **AC table** for variant `small` → line price **120**; same at the **Non-AC table** → **100**.
  - an **inherit** item (no explicit zonePrices) with restaurant `settings.zonePricing.ac={percent,10}` at the AC table, base 100 → **110**.
  - a client that sends `price:100` for an AC-table order is still charged **120** (server governs zone — no undercharge).
  - add-ons still add on top; delivery/counter → base.
- [ ] **Step 3: Run** `… node --test src/controllers/zonePriceOrder.test.js` — FAIL.
- [ ] **Step 4: Implement.** In each create path, after resolving the menuItem + the size row (from `variantKey`; item-level if no variant) and determining `zone` (`order/table.isAc===true ? 'ac' : null` — counter/delivery → null), compute the authoritative base price: `const zonePrice = resolveZonePrice(row, { zone, mode: menuItem.zonePricingMode, globalZoneCfg: restaurant.settings?.zonePricing })`. Use `zonePrice` as the line's base `price` (this REPLACES trusting the client price for the zone dimension) — then keep the existing `+= modifierTotal` and let the happy-hour `getActivePriceOverrides` take precedence if present (override wins). Extend `validPrices` to include the zone-resolved prices for robustness, but the **resolved** price is what's charged. Apply to BOTH paths.
- [ ] **Step 5: Run the test** + `node --check order.controller.js` — pass.
- [ ] **Step 6: Commit** — `feat(pricing): server resolves zone price from the table (authoritative, no undercharge)`

---

### Task 4: Menu editor — AC pricing control + grid column + settings markup

**Files:** Modify `client/src/pages/owner/MenuManager.jsx` (the variant editor + item form), the general Settings page (`client/src/pages/owner/SettingsPage.jsx`); Test the MenuManager/Settings tests
**Interfaces:** writes `zonePricingMode`, `zonePrices`, and `settings.zonePricing.ac`.

- [ ] **Step 1: Read** `MenuManager.jsx` — the variant template picker + the per-variant price row editor + how an item is saved (the POST/PATCH payload). Read `SettingsPage.jsx` toggle/save pattern.
- [ ] **Step 2: Write the failing test** — selecting **Custom** AC pricing reveals an AC price field per size and posts `zonePricingMode:'explicit'` + `priceVariants[].zonePrices:[{zone:'ac',price}]`; **Auto** posts `mode:'inherit'`; **None** posts `mode:'none'`. The Settings markup field posts `settings.zonePricing.ac:{type:'percent',value:10}`.
- [ ] **Step 3: Run** the relevant `npx vitest run` — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): a compact **"AC pricing: Auto · Custom · None"** control per item → `zonePricingMode`. **Custom** → an AC-price column/field beside each size's Non-AC price (item-level single AC field when no sizes) → `zonePrices:[{zone:'ac',price}]`; **Auto** → a read-only computed-AC hint (base + global markup via `resolveZonePrice`); **None** → hide AC. Edit prefills from the item. Settings: a "Zone pricing (AC markup)" field → `settings.zonePricing.ac`. Orange, inline SVG, NO emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(pricing): menu editor AC-price grid + zone-pricing mode + settings markup`

---

### Task 5: POS + PWA show zone-resolved prices

**Files:** Modify `client/src/pages/owner/spotmap/OrderScreen.jsx` + `ItemPickerSheet.jsx` (replace `effectivePrice`/`zoneVariant` with `resolveZonePrice`); `customer-pwa/src/pages/customer/MenuTab.jsx` (`getEffectivePrice`) + the PWA picker; Test the relevant client/pwa tests
**Interfaces — Consumes:** `resolveZonePrice` (T2), the spot/table zone.

- [ ] **Step 1: Read** the Fast POS `effectivePrice`/`zoneVariant`/`priceZone` + the just-built picker's price display, and the PWA `getEffectivePrice` + `priceZone` (CustomerSessionLayout:294).
- [ ] **Step 2: Write the failing test** — at an **AC spot**, an explicit-zone size item shows the AC size price in the grid + the picker, and a no-size zone item auto-prices at AC **without a popup**; at a **Non-AC spot**, base prices. PWA: dine-in AC table shows AC prices; delivery shows base.
- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement.** Replace the bespoke zone logic with `resolveZonePrice(row, { zone: spotZone, mode: item.zonePricingMode, globalZoneCfg })` everywhere a price is shown/added: the item card, the `ItemPickerSheet` size prices + line price, the cart. `spotZone` = `target.isAc===true?'ac':null` (POS) / `tableInfo.isAc` (PWA). Keep the picker contract intact (still sends the resolved variant `price` + selectedModifiers; the server re-resolves authoritatively). Zone-only (no-size) items keep no-popup auto-pricing. NO emoji.
- [ ] **Step 5: Test + builds** (`client` + `customer-pwa`) — pass + clean.
- [ ] **Step 6: Commit** — `feat(pricing): Fast POS + PWA show zone-resolved prices via resolveZonePrice`

---

### Task 6: Migration script (not auto-run)

**Files:** Create `server/src/scripts/migrate-zone-variants-to-zoneprices.js`; Test `server/src/scripts/migrateZoneVariants.test.js`
**Interfaces — Produces:** `runZoneMigration()` (exported, idempotent).

- [ ] **Step 1: Read** the cleanup-script pattern (`server/src/scripts/cleanup-duplicate-open-sessions.js`) for the env/connect + `import.meta.url` invocation guard + exported-fn shape.
- [ ] **Step 2: Write the failing test** (MongoMemoryServer): an item with `variantType:'zone'` + `priceVariants:[{key:'ac',price:120},{key:'non_ac',price:100}]` → after `runZoneMigration()`: `price`/base from Non-AC = 100, item-level `zonePrices:[{zone:'ac',price:120}]`, `zonePricingMode:'explicit'`, NO `ac`/`non_ac` priceVariants, `variantType` cleared. Re-running is a no-op (idempotent). A non-zone item is untouched.
- [ ] **Step 3: Run** `… node --test src/scripts/migrateZoneVariants.test.js` — FAIL.
- [ ] **Step 4: Implement** `runZoneMigration()`: find items with `variantType:'zone'` OR `priceVariants.key ∈ {ac,non_ac}`; set item `price` = the non_ac variant price (fallback: the lower / the item's existing price), item `zonePrices=[{zone:'ac', price:<ac variant price>}]`, `zonePricingMode='explicit'`, `$pull`/rewrite `priceVariants` to remove ac/non_ac (leaving any real size variants — none today), `$unset variantType`. Skip already-migrated (no zone keys + has zonePrices). Idempotent; logs a summary; `import.meta.url` guard for direct run. **Do NOT run it.**
- [ ] **Step 5: Run the test** + `node --check` — pass.
- [ ] **Step 6: Commit** — `feat(pricing): migration script — legacy zone variants → zonePrices (not auto-run)`

---

### Task 7: Verification & no-regression
- [ ] **Step 1:** Server: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/utils/zonePrice.test.js src/models/zonePricingModel.test.js src/controllers/zonePriceOrder.test.js src/scripts/migrateZoneVariants.test.js` + the existing pricing/order tests (`createManualOrder.billing`, `orderOverridePrice`, `manualOrderModifier`, `createOrderApproval`) — all pass.
- [ ] **Step 2:** Client: `cd client && npx vitest run src/utils/__tests__/zonePrice.test.js src/pages/owner/spotmap/ src/pages/owner/__tests__/ && npm run build`; `cd customer-pwa && npx vitest run && npm run build`.
- [ ] **Step 3:** Confirm **parity** (server vs client `resolveZonePrice` identical outputs), server-governs-zone (no undercharge), add-on + happy-hour composition intact, and backward-compat (no zone config → base everywhere).
- [ ] **Step 4: Commit** — `test(pricing): verify zone×size pricing + parity + no-regression`

---

## Self-Review notes (author)
- **Spec coverage:** §1 model (T1) · §2 helper+parity (T2) · §3 server authority (T3) · §4 editor (T4) · §5 POS/PWA display (T5) · §6 migration (T6) · testing (T7). All mapped.
- **Money-safety isolated** (T3) — server resolves zone from the table; explicit test that a client-sent Non-AC price at an AC table is still charged AC.
- **Parity** enforced (T2 same vectors server+client) + re-checked (T7).
- **Type consistency:** `resolveZonePrice(row, {zone, mode, globalZoneCfg})`, `zonePrices:[{zone,price}]`, `zonePricingMode:'inherit'|'explicit'|'none'`, `settings.zonePricing.<zone>:{type,value}`, zone `'ac'` from `isAc`. Consistent across tasks.
- **Risk:** the `Restaurant.settings.zonePricing` Map round-trip (T1 — verify it reads back as `settings.zonePricing.ac`); the precedence happy-hour-override vs zone (T3 — override wins, tested).

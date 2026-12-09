# RestroBomb — repairtree backlog & plan

Living tracker for the bug-fix + enhancement push on the `repairtree` worktree. We work **step by step**, one slice at a time (each slice = its own spec → plan → subagent build). Status: ☐ todo · ◐ in progress · ☑ done.

**Scope rule:** spot-map / order-mode / Fast-POS / PWA work is **cafe + qsr ONLY** — the `restro` segment is never touched. Items tagged `[global]` apply to all segments.

---

## Execution order (slices)

1. **Slice 1 — Fast POS rework** *(STARTING FIRST)* — consolidate everything into the Fast POS; remove the separate Spot-map page. Items: A1–A6, D3, B1, B2, F1–F4.
2. **Slice 2 — Customer PWA unification** — retire QsrStage; cafe/qsr use the standard PWA. Items: C0–C3.
3. **Slice 3 — Inventory correctness** — E1, E2 (data-integrity bugs; pull earlier if biting live).
4. **Slice 4 — Menu/catalog** — D1, D2, D4.
5. **Slice 5 — Platform features** (each large one its own brainstorm) — G3 → G2 → G4 → G1 → G5 → G6.
6. **Follow-ups (H)** fold into whichever slice touches that code.

Judgment flags: if E1/E2 or B1 are causing wrong live numbers, jump them ahead. G1 (loyalty) and G6 (offline) are large enough to each be their own mini-project.

---

## Slice 1 — Fast POS rework (cafe/qsr)

**Core idea:** the **Fast POS (`/qsr-pos`) is the single screen.** Spots already exist as data — the spot grid + order-taking + add-spot all live inside Fast POS. The standalone **"Spot map" page (`/table-map`) is removed** for cafe/qsr (no duplicate). One shared setting **`Restaurant.settings.fastOrderMode: table | counter`** replaces `tableType:'counter'` as the behavior switch and drives both POS and PWA.

- ☐ **A0. Remove the separate "Spot map" page** for cafe/qsr (drop the `/table-map` nav for cafe; spot functionality is in Fast POS).
- ☐ **A1. `fastOrderMode` setting** — `table` = dine-in sessions/running tabs; `counter` = standalone takeaway, order-number, pay & collect. Owner setting UI.
- ☐ **A2. Fast POS home** — spot grid (colour-coded) + **Add spot** button; remove the Spot/Counter toggle tab and the TAKEAWAY/TOKENS lane.
- ☐ **A3. Order-taking screen** — tap a spot → full order screen (item grid + cart); punch → back to the grid. Bottom-left **Dine-in (default) / Takeaway** selector (per `fastOrderMode`).
- ☐ **A4. Drop tokens → sequential order number** (ORD-XXXX) for takeaway.
- ☐ **A5. Running-order view** — show **item names + qty + total**; **smaller, better buttons** (use **ui-ux-pro-max**).
- ☐ **A6. KOT prints on punch for BOTH dine-in and takeaway** (preserve; make explicit).
- ☐ **D3. Category colours on Fast POS** — team assigns a colour per category; shown on the Fast POS grid so a low-literacy waiter can punch by colour.
- ☐ **B1. Pickup board serve lifecycle** *(root-caused)* — "done" wrongly shows as *served* (should → Ready lane); "served" doesn't mark/remove the card. Fix lane filtering + `useKitchenOrders` excluding `served` + socket-merge race.
- ☐ **B2. Bill button dead** → wire the compact **settle sheet** (→ `markBillDone`, charge/auto-serve aware).
- ☐ **F1. Void for counter orders** (Void item in the bill, password-gated).
- ☐ **F2/A7. Cancel ANY order — on the Orders page AND on the Fast POS** (from the running-order view of an occupied spot). **Password rule: NO password while the bill is unsettled** (not yet paid/closed) — regardless of cooking state — just a confirm; **password + reason required ONLY once the bill is already settled** (paid/closed). Settled orders show a lock icon. Cancelled stays in history (audit), not deleted; frees the spot if it was the spot's only order.
- ☐ **A11. Inventory recalculation on cancel** — when an order is cancelled, **restore the stock it consumed** (reverse the recipe deduction). MUST go through `stockMutator.updateIngredientStock` so it writes a `StockLog` reversal (type `adjustment`/`production`, referenceType order-cancel) and re-runs `recomputeAvailability` (re-flips any auto-unavailable dishes). Never `$inc` `currentStock` directly. Only restore for orders that actually deducted (skip if already cancelled / never deducted).
- ☐ **F3. Password gate** — manager/owner password required to cancel an **already-settled** order + to Void item. (Unsettled orders are exempt.)
- ☐ **A12. Split payment on the bill** — settle a total across multiple methods (e.g. ₹170 cash + ₹100 UPI). Each split records method + amount; bill closes when allocations sum to the total. Persist the split on the order/session payment record.
- ☐ **A13. Fast keys (keyboard shortcuts, laptop/PC)** — number keys `1–9` add the visible items; action keys `/` search, `T` takeaway, `Enter` punch, `B` bill, `Esc` back; owner can **pin a fixed key to a specific item** for limited/fixed menus (Settings). Auto-disabled on touchscreens + while typing in a field. (Legacy `QsrPosPage` had `1–9/Tab/Enter/Esc/F1` — reuse/extend.)

- ☐ **A14. Customer capture** — name + mobile number fields on the order screen (feeds CRM/loyalty later); recent-customer autofill (phone→name) is a nice-to-have.
- ☐ **A15. Hold / Park** — press `H`/Hold parks the cart (with captured name/phone) without occupying a spot; a **Parked (N)** tray on the home lists held carts → Resume reopens on the order screen.
- ☐ **A16. Pre-created discounts + misc-charge presets** — Settings holds reusable **discount presets** (name, %/flat, optional max) AND **misc-charge presets** (reuses Phase-3 `settings.charges`). On the bill: tap **Discount** / **Misc charge** → pick a preset → applies instantly (discount line on the bill; `computeBill` already supports manualDiscount + charges). Consider manager-gate for large discounts.
- ☐ **A17. Combos / offers surfaced** — if combos/offers exist (existing Offer + combo system), show an **Offers strip** on the order screen, an **OFFER badge + struck price** on combo cards, and auto-apply the offer when its items are in the cart (discount line). Scheduled offers (e.g. Happy Hour 4–6pm) only show in-window.

**Candidate smoothness add-ons (still pending — defer or fold):** pinned favourites/most-sold first + per-spot "repeat last order"; quick-quantity (type N then tap = ×N); Move/Merge spot; cash-drawer auto-open + sound/vibration confirm on punch/settle; quick comp; custom/open-amount item for off-menu.
- ☐ **F4. Counter/token order visibility** — counter/takeaway orders (by order-number) must appear in **KDS** and the **Orders** screen.
- ☐ **A7. Settle also prints the bill** — the Settle action auto-prints (button = "Settle & print bill"); no separate Print tap needed.
- ☐ **A8. UPI QR** — owner adds UPI ID (or uploads a QR) in Settings → Payments; rendered QR shows on the **settle sheet** ("scan to pay") + optionally **printed on the receipt**. Store on Restaurant (encrypt if sensitive).
- ☐ **A9. Bill receipt designer** — owner customises the receipt: logo, business name, address, GSTIN, customer info, charges, round-off, UPI QR, footer message, with a live preview. Extends the Phase-3 `billLayout` fields; applies to thermal print + PDF invoice.
- ☐ **A10. Responsive everywhere** — Fast POS + order screen + sheets work on tablet / laptop / PC (cart = sidebar on wide, sticky footer + slide-up sheet on narrow; item grid columns adapt 3→2). Verify each size.

*Design status: brainstorm in progress; home mockup done in the visual companion. Resume with the order screen + running-order/settle + button sizing, then spec → plan → build.*

## Slice 2 — Customer PWA unification (cafe/qsr)

- ☐ **C0. (optional interim)** flip Kebabji & 9 Teas spots `counter → dine_in` for immediate relief while C is built. *(pending user yes/no)*
- ☐ **C1.** Retire `QsrStage` + `qsr/*` components; `/counter/:token` (kept as alias for printed QRs) renders standard `MenuTab`/`OrdersPage`/`CartPage`.
- ☐ **C2.** Backfill **token/order-number status** (move `OrderStatusPanel` into `OrdersPage` when `counter` mode) + **no-session takeaway** placement driven by `fastOrderMode` (same `/orders` endpoint).
- ☐ **C3.** Drop QSR-only extras (guided "cravings" flow, QSR upsell prompt, water-nudge) to match the standard cafe/restaurant PWA.

## Slice 3 — Inventory: unit system + UI/UX redesign `[global]`

**Grown into its own sub-project (own brainstorm when we reach it).** A full unit-of-measure system across all ingredient categories + an Inventory UI/UX redesign.

- ☐ **E1. Unit-of-measure system** — support all units used across categories: mass (g, kg), volume (ml, l), count (piece, dozen), and informal kitchen units (tsp, tbsp, "spoon", cup, pinch…). Convert + calculate across any unit pair so a recipe in tbsp deducts correctly from stock in kg. Touches `Ingredient`, `Recipe`, the `stockMutator` deduction path, and all inventory screens.
- ☐ **E2. Fractional values** — handle `0.0` and decimals cleanly across stock / recipe qty / prices (no parse or rounding bugs).
- ☐ **E3. Inventory UI/UX redesign** — redesign the inventory pages (use ui-ux-pro-max). NO emoji, real SVG icons.

**Key design decision (resolve in the Slice-3 brainstorm):** volume/informal → mass conversion is **ingredient-specific** (1 tbsp of oil ≠ 1 tbsp of flour by weight). Options:
- (a) **per-ingredient conversion factors** (each ingredient defines "1 tbsp = X g", "1 cup = X g") — most accurate, standard for POS; OR
- (b) **convert only within a measure type** (g↔kg, ml↔l, tsp↔tbsp↔cup, piece↔dozen) and require recipe + stock to share a type unless a density is set.
Open: exact unit list to support; (a) vs (b); migration of existing ingredients/recipes to the new unit model.

## Slice 4 — Menu / catalog

- ☐ **D1. Variants UX** `[cafe/qsr+]` — variants already exist (`MenuItem.priceVariants` + `modifierGroups`); the **owner editor UX is too confusing** → simplify it.
- ☐ **D2. "Vegetable" ingredient category** — the **ingredient** add form's category selector is missing a "Vegetable" option → add it.
- ☐ **D4. Today's special on PWA** — surface the existing "today's special" in the **owner front UI** (currently buried behind the menu) so it can be set; it then shows on the customer PWA.

## Slice 5 — Platform features `[global]`

- ☐ **G3. Restaurant operating hours** — opening/closing settable, support overnight windows (e.g. 12hr–12hr).
- ☐ **G2. Expense report** — reporting layer on the existing Expenses feature (check overlap with P&L).
- ☐ **G4. Sidebar update** — sidebar gets a **collapse/close button**, collapsible, **responsive at every screen size**.
- ☐ **G1. Loyalty Points (CRM)** — customer loyalty points program. *(large — own brainstorm.)*
- ☐ **G5. Brain optimization** — perf/cost optimization of the Sling brain. *(report_cache shipped; LLM cost-tracking bypass noted earlier.)*
- ☐ **G6. Offline mode** — POS offline capability. *(large — own brainstorm; `recover/offline-mode-phase-1` branch has prior unmerged work to review first.)*

## Follow-ups (H) — fold into the slice that touches the code
- ☐ H1. `BillManagementModal` add-charge UI.
- ☐ H2. `CounterMode` not threaded `presetCharges` (server still auto-applies).
- ☐ H3. Minor nits: ad-hoc negative-amount guard, percent range guard, triple `const layout` in `invoice.service.js`.

---

### Deploy reminders (already-merged work)
- P&L: run `node src/scripts/backfill-pnl-groups.js` once on prod.
- spot-map: per-restaurant `spotMapOrdering` flag (superadmin) — K-Town already on.

### Live-prod facts
- Kebabji (`kebabji`) + 9 Teas (`9teas`) are **cafe** segment with **counter-type spots** → currently get the QSR PWA (drives Slice 2 / C0).

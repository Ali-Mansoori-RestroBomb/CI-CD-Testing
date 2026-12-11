# Transfer Re-pricing Across Zones (AC ↔ non-AC)

**Date:** 2026-07-06
**Status:** Design approved, spec under review
**Area:** `server/src/controllers/table.controller.js` (`transferSession`), new `server/src/services/zoneReprice.service.js`, `OrderAudit` model, client `RunningOrderSheet.jsx`

## Problem

Transferring a running order between spots moves the session + orders to the target table (`transferSession` sets `tableId`/`tableNumber`) but **never re-prices the items**. When zones differ (e.g. non-AC → AC), zone-priced items should cost the destination zone's price. Today a non-AC item stays at its non-AC price after moving to an AC table (undercharge), or vice versa.

A table's zone is `table.isAc` (`true` → AC, else base/non-AC). Sip & Kush uses the **legacy per-item zone model** (items carry `ac`/`non_ac` price variants); the codebase also supports a **modern global-markup model** (`settings.zonePricing` + `zonePricingMode`). Flat items (no zone pricing) have one price regardless of zone.

## Goal

On transfer, when the destination zone differs from the source, **re-price each order line to the destination zone** (server-authoritative), recompute order totals, and record the change in the order audit log. The operator sees a **confirm-first** preview ("Total ₹120 → ₹140 · moving to AC") before committing.

## Non-goals (v1)

- Combined **size + zone** variants on a single legacy item (rare) — v1 re-prices zone-only legacy variants and modern-markup items; an item with both size AND separate ac/non_ac dimensions is left unchanged (documented limitation).
- Re-pricing **counter/takeaway/delivery** orders (they have no dine-in zone). Only dine-in spot→spot transfers re-price.
- Changing the transfer mechanics themselves (session/order move is unchanged).

## Locked decisions

1. **Confirm-first:** the transfer dialog shows the projected total change before the operator confirms. Achieved via a **preview** call that computes the re-priced total without saving.
2. **Audit:** on commit, if any price changed, write an `OrderAudit` entry (new action `transfer`) per affected order with the zone and total from→to.
3. **Server-authoritative:** all re-pricing is computed on the server from the menu; the client never supplies prices.

## Architecture

A shared **`zoneReprice.service.js`** computes the re-priced lines for a target zone. Both the **preview endpoint** (read-only) and the **transfer commit** use it, so preview and commit can never diverge. `transferSession` applies the re-price + audit; the client dialog previews on target selection and confirms.

### New service — `server/src/services/zoneReprice.service.js`

```
repriceOrderLinesForZone(order, targetZone, menuMap, restaurant) -> { changed: bool, changedLines: [{name, from, to}] }
```
- `targetZone` = `'ac'` or `null` (base), derived from `targetTable.isAc`.
- For each non-voided line with a `menuItemId` (look up `menuMap`):
  - **Legacy zone item** — `menuItem.zonePricingMode == null` AND `priceVariants` has a `key` of `'ac'` or `'non_ac'`, AND the line's current `variantKey ∈ {ac, non_ac}`: pick the target variant (`key === (targetZone === 'ac' ? 'ac' : 'non_ac')`). If found, set `line.variantKey`, `line.variantLabel`, `line.price` to that variant.
  - **Modern zone item** — `menuItem.zonePricingMode != null`: `line.price = resolveZonePrice(variantRow || menuItem, { zone: targetZone, mode: menuItem.zonePricingMode, globalZoneCfg: restaurant.settings.zonePricing })` where `variantRow` is the line's size variant if any.
  - **Flat item** — no zone data: unchanged.
  - Record `{name, from: oldPrice, to: newPrice}` only when the price actually changed.
- Mutates the passed `order` doc's line prices; returns whether anything changed. Caller recomputes totals + saves.
- Pure w.r.t. IO — no DB writes, no `res`. Mirrors the pricing logic in `order.controller.js` `createOrder` (lines ~337-388) so transfer pricing == creation pricing.

### Preview endpoint

`POST /restaurants/:restaurantId/tables/:tableId/transfer/preview` — `requireOrdersTableMap` (same gate as transfer). Body `{ targetTableId }`. Loads source/target tables + the open session's orders + the referenced menu items; if `sourceTable.isAc === targetTable.isAc` returns `{ zoneChanged: false, oldTotal, newTotal: oldTotal, changedLines: [] }`. Else runs `repriceOrderLinesForZone` on cloned/lean order copies (NO save), recomputes totals via `computeSessionBill`, and returns `{ zoneChanged: true, targetZone: 'AC'|'Non-AC', oldTotal, newTotal, changedLines }`.

### `transferSession` changes

After the session/orders are moved to the target table (existing code), add: if `sourceTable.isAc !== targetTable.isAc`, load the moved orders as docs + the menu items, run `repriceOrderLinesForZone` on each, recompute each order's totals (`computeSessionBill`, mirroring `voidOrderItem`), `order.save()`, and `recordOrderAudit({ req, order, action: 'transfer', changes: [{field:'zone', from, to}, {field:'total', from, to}] })` for each order whose price changed. The existing move/emit/response stay; add the reprice summary to the response (`repriced: <count>`).

### Model change

Add `'transfer'` to the `OrderAudit.action` enum: `['reconcile','settle','void_item','cancel','assign_rider','status_change','transfer']`.

### Client — `RunningOrderSheet.jsx`

The transfer UI already lets the operator pick a target table and confirm. On target selection (or before the confirm press), call the preview endpoint; if `zoneChanged`, show a line: **"Moving to {AC|Non-AC} — total ₹{oldTotal} → ₹{newTotal}"** (and optionally the changed items). The existing confirm button then commits via the unchanged transfer call; the committed order reflects the re-price. If `zoneChanged` is false, no banner (behaves as today).

## Data flow

```
Operator: Transfer → pick target table
  → POST …/transfer/preview { targetTableId }
  → repriceOrderLinesForZone on lean copies → { zoneChanged, oldTotal, newTotal, changedLines }
  → dialog shows "Moving to AC — ₹120 → ₹140" (only if zoneChanged)
Operator: Confirm
  → POST …/tables/:id/transfer { targetTableId }  (existing endpoint)
  → move session/orders (existing) → if zone differs: repriceOrderLinesForZone + recompute + save + audit('transfer')
  → emit order:updated ; response includes repriced count
```

## Error handling

- Preview: missing/occupied target, no open session → same 400/404/409 as `transferSession`.
- If a line's `menuItemId` no longer resolves in `menuMap`, that line is left unchanged (no crash) — same tolerance as reconcile.
- Audit + emit are best-effort; a failure never blocks the transfer.

## Testing

Server (`node --test`, `MONGOMS_ARCH=arm64`):
- `repriceOrderLinesForZone`: legacy `non_ac`→`ac` switches variant+price; `ac`→`non_ac` reverses; modern markup recomputes; flat item unchanged; voided line skipped.
- Preview endpoint: `zoneChanged:true` with correct `oldTotal`/`newTotal` for a non-AC→AC transfer of a legacy zone item; `zoneChanged:false` when both tables same zone; does NOT persist.
- `transferSession`: non-AC→AC transfer re-prices the moved order (new total persisted), writes one `OrderAudit(action:'transfer')`; same-zone transfer leaves prices + writes no transfer audit.
- Regression: existing transfer behavior (session/order move, occupied-target 409) unchanged.

Client: esbuild-parse verify; manual — transfer a legacy zone item non-AC→AC, confirm the preview shows the delta and the committed order re-prices; transfer a flat item shows no banner and no price change.

## Rollout

No migration (enum addition is additive; existing audit rows unaffected). No env. Gated by the existing transfer permission (`requireOrdersTableMap`). Behavior only changes when zones differ AND an item has zone pricing.

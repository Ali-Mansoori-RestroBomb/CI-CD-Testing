# Menu service types — design

**Date:** 2026-08-08
**Status:** approved, not implemented
**Flag:** `Restaurant.flags.menuServiceTypes` (default `false`)

## Problem

An owner cannot say where a dish may be sold. A sizzler that only travels packed, a thali that only makes sense at a table — both sit in the same grid as everything else, and staff can punch either into the wrong kind of order. The kitchen then gets a ticket it cannot fulfil the way the bill describes.

Half of this already exists and is live:

- `MenuItem.takeawayOnly` (Boolean) is on the model, editable in the menu drawer as a "Takeaway only" checkbox, and persisted by `menu.controller.js`.
- It is enforced in exactly one place — `client/src/pages/owner/spotmap/OrderScreen.jsx:650` — and not by filtering. Tapping a takeaway-only dish raises a confirm and switches the whole order to Takeaway, because a dine-in bill would price and route it wrongly.
- **Fast POS ignores it entirely.** So does take-order and every customer-facing surface.
- Kill your cravings runs on this today (`server/src/scripts/kyc-takeaway-only-sizzlers.js`).

Two gaps: there is no "dine-in only", and the one rule that exists is not applied where most orders are punched.

## Scope

**In:** the three staff POS surfaces — Fast POS (`QsrPosPage`), SpotMap `OrderScreen`, and `TakeOrderPage`. The menu item editor. The model and its API.

**Out, deliberately:** the customer PWA (dine-in QR and delivery), self-order QR, kiosk, and aggregator availability sync to Swiggy/Zomato. Those keep showing exactly what they show today. Aggregator sync in particular would mean reviving `enqueueAggregatorAvailabilitySync`, which is currently a no-op stub — a separate piece of work.

**Also out:** pricing. `channelPrice.js` is not touched.

## Non-regression guarantees

The binding requirement is that nothing currently working changes. Six guarantees, each of which is a testable claim:

1. **`serviceTypes` absent means all three channels.** Every existing menu item — roughly 21k rows — is untouched and behaves identically. There is no backfill.
2. **`takeawayOnly` stays on the model** as a deprecated field the controller derives and writes on every save. All 7 files that reference it keep working unchanged. It stops being an *input* — nothing writes it directly any more, and no new code reads it — but `OrderScreen` still reads it on the flag-off path, which is exactly what guarantee 3 depends on.
3. **Flag off is a true no-op.** With `flags.menuServiceTypes` false, every POS surface behaves exactly as it does today, including SpotMap's tap-to-flip. Nothing filters, nothing is hidden, no mode switch is blocked.
4. **The migration touches only rows with `takeawayOnly: true`.** Dry-run by default, idempotent, and not run against production until explicitly asked for.
5. **No customer-facing surface changes.** The PWA, kiosk, self-order QR and aggregator paths are not modified.
6. **Testing happens on Sip & Kush and `restrobomb_test` only.** Kill your cravings is live and holds the only real `takeawayOnly` data; it is read to verify the migration dry run and is not written to.

## Data model

```js
// server/src/models/MenuItem.js
serviceTypes: {
  type: [String],
  enum: ['dine_in', 'takeaway', 'delivery'],
  default: undefined,   // absent = sellable in all three
}
```

An array rather than a `{dineIn, takeaway, delivery}` subdocument: `$in` on an array is the natural Mongo query, and it matches `availableInSlots` and `allergens` already on this model.

`default: undefined` rather than `['dine_in','takeaway','delivery']` is what makes guarantee 1 hold — Mongoose does not write absent defaults to existing documents, so an unmigrated item has no field and reads as unrestricted.

**Empty array is rejected** at the API with a 400. So "absent = everything" and "empty = nothing" never have to be told apart: absent is the only state legacy data can be in, and empty is unreachable through the UI.

### The derived mirror

```js
takeawayOnly = Array.isArray(serviceTypes) && !serviceTypes.includes('dine_in')
```

Written by `menu.controller.js` on every create and update, and by the migration. One direction only — `serviceTypes` is the source of truth, `takeawayOnly` is an output.

This is what lets guarantee 3 hold. With the flag off, `OrderScreen` keeps reading `takeawayOnly` and keeps flipping the order, driven by data that is now maintained by the new field. There is no window where the setting is half-applied.

Rejected alternative: dropping `takeawayOnly` and updating its 7 call sites. Correct, and I know all 7, but a reader found later would break silently in production. Not worth it against an explicit no-regression requirement.

### Validation

On create and update, when `serviceTypes` is present:

- must be an array of at least one entry → else `400 { error: 'Pick at least one service type' }`
- every entry must be in the enum → else `400 { error: 'Unknown service type: <value>' }`
- duplicates are de-duplicated rather than rejected

Absent or `null` clears the field back to unrestricted.

## Service channel

A third concept named `serviceChannel`, deliberately distinct from the existing `channelPrice.js` "channel":

| | `channelPrice` channel | `serviceChannel` (new) |
|---|---|---|
| values | `dinein` \| `takeaway` | `dine_in` \| `takeaway` \| `delivery` |
| delivery | folds into `takeaway` | its own value |
| governs | which price applies | whether the item is sellable |

Naming them apart is not cosmetic. They differ precisely where it matters — delivery — and wiring the pricing channel into the filter would silently make delivery behave as takeaway.

### Surface mapping

| Surface | Source | `serviceChannel` |
|---|---|---|
| Fast POS (café) | `orderMode` | `spot` → `dine_in` · `takeaway` → `takeaway` · `delivery` → `delivery` |
| Fast POS (QSR) | `isTakeaway`, `orderMode` | delivery mode → `delivery`, else `isTakeaway` → `takeaway` / `dine_in` |
| SpotMap `OrderScreen` | `isTakeaway`, `isDelivery` | `isDelivery` → `delivery` · `isTakeaway` → `takeaway` · else `dine_in` |
| `TakeOrderPage` | `isTakeaway` | `takeaway` / `dine_in` |

`TakeOrderPage` always posts `orderType: 'counter'`; its unchecked state is labelled "Counter pickup" and maps to `dine_in`, matching Fast POS's QSR toggle which uses the same `isTakeaway` boolean.

## Shared module

`client/src/utils/serviceTypes.js` — one place the three POS screens agree on, so they cannot drift:

```js
SERVICE_TYPES                          // ['dine_in','takeaway','delivery']
SERVICE_TYPE_LABELS                    // { dine_in: 'Dine-in', … }
itemAllowedIn(item, channel)           // absent/empty serviceTypes → true
hiddenForChannel(items, channel)       // items filtered out, for the hint
blockingLines(cart, menuById, channel) // cart lines that forbid a switch
deriveTakeawayOnly(serviceTypes)       // the mirror, shared with the server rule
```

`itemAllowedIn` returning `true` for absent or empty is the client half of guarantee 1.

## Behaviour

**Filtering.** Items whose `serviceTypes` excludes the current channel are removed from the grid. Applies after the existing category and search filters, so it composes with them rather than replacing them.

**The hint.** When a channel hides anything, a quiet line sits under the grid. Its wording describes the *current* channel, not the item's setting, because that is the question staff are actually asking:

| Current channel | Copy |
|---|---|
| Dine-in | *3 items are not available for dine-in* |
| Takeaway | *3 items are not available for takeaway* |
| Delivery | *3 items are not available for delivery* |

Singular for one: *1 item is not available for takeaway*.

An earlier draft said "3 items are takeaway-only", which is wrong whenever the hidden items are restricted a different way — in Takeaway mode the hidden items are precisely the ones that are *not* takeaway. Without the hint a dish simply vanishes and staff assume it was deleted; with the wrong hint they look for it in the wrong place.

**Blocked mode switch.** Switching channel while the cart holds a line the new channel forbids is refused, naming the items:

> Paneer Tikka is dine-in only — remove it to switch to Takeaway.

Two or more: *"Paneer Tikka and 2 others are dine-in only — remove them to switch to Takeaway."*

Nothing is removed from the cart automatically. A silent drop of a punched line is worse than a refusal, because the bill changes without the staff member seeing it.

**SpotMap with the flag on.** The tap-to-flip modal (`OrderScreen.jsx:650`, `pendingTakeawayItem`, `takeawayOnlyModal`) is bypassed — a hidden item cannot be tapped. The modal code stays in place and is still reached with the flag off.

## Menu editor

`MenuItemDrawer` replaces the single "Takeaway only" checkbox with three, all checked by default:

```
Available for
[x] Dine-in   [x] Takeaway   [x] Delivery
```

Unchecking all shows an inline error and disables Save — the client half of the validation. Helper text: *"Where this item can be sold. All three is the default."*

An item is sent as `serviceTypes: null` when all three are checked, so an unrestricted item stays absent rather than accumulating a full array. This keeps the "absent = all" invariant true for items saved through the new UI, not just legacy ones.

`MenuItemCard` gets a small badge when restricted, so restrictions are visible while scanning the menu. The badge names the restriction, never a count:

| `serviceTypes` | Badge |
|---|---|
| one channel | `Dine-in only` · `Takeaway only` · `Delivery only` |
| two channels | `No delivery` · `No takeaway` · `No dine-in` |
| all three / absent | no badge |

Naming the excluded channel is what makes a two-channel item readable at a glance; "2 channels" would tell the owner nothing about which two.

## Migration

`server/src/scripts/migrate-menu-service-types.js`, following the repo convention — dry-run by default, `--apply` to write, idempotent.

```
takeawayOnly: true, serviceTypes absent   →  serviceTypes = ['takeaway','delivery']
everything else                            →  untouched
```

Delivery is included because a dish that travels packed to a counter also travels packed on a bike; excluding it would silently remove Kill your cravings' sizzlers from delivery, which is a regression.

Rows that already have `serviceTypes` are skipped, so a second run is a no-op. Reports counts per restaurant before writing.

## Testing

**Server** (`node:test` + `mongodb-memory-server`, `MONGOMS_ARCH=arm64`):
- rejects an empty array, rejects an unknown enum value, accepts a valid subset, de-duplicates
- absent stays absent through an unrelated update
- `takeawayOnly` mirror is written correctly for each combination, including `['delivery']` → `true`
- migration: converts a `takeawayOnly` row, skips a row that already has `serviceTypes`, second run is a no-op

**Client** (vitest):
- `itemAllowedIn` — absent, empty, each channel, each subset
- Fast POS: grid filters per mode; hint counts and pluralises; flag off shows everything
- Fast POS: blocked mode switch names one item, and names "and N others" for several
- `OrderScreen`: filters with the flag on; still flips with the flag off (the Kill your cravings regression test)
- existing `channelPricing.test.jsx` and `channelPrice.test.js` pass unchanged — they assert on `takeawayOnly`, which is the mirror working

## Rollout

1. Merge with the flag off. Every store behaves as it does today.
2. Migration dry run against production, output reviewed. No writes.
3. Enable on Sip & Kush in `restrobomb_test`, verify all three surfaces.
4. Migration `--apply` on production when asked. Kill your cravings's items gain `serviceTypes`, and with the flag still off their behaviour is unchanged because the mirror is preserved.
5. Enable the flag per store, Sip & Kush first.

Steps 2 and 4 are the only ones that touch production data, and neither runs without an explicit go-ahead.

## Open question

`TakeOrderPage`'s unchecked state is labelled "Counter pickup" and is mapped to `dine_in` here. For a cloud kitchen with no seating that reading is wrong — nothing there is dine-in. It is correct for the café and QSR segments this page is used in today. If a cloud-kitchen store starts using take-order, the mapping should become segment-aware. Not worth solving before it happens.

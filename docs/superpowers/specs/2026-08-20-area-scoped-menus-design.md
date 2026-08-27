# Area-Scoped Menus — Design

**Status:** approved, not built
**Date:** 2026-08-20
**Pilot:** Jalaram Kathiyawadi (highway complex: restaurant + farsan store + toy store)
**Flag:** `flags.areaScopedMenus`, default `false`
**Builds on:** [`2026-08-19-service-area-printer-routing-design.md`](./2026-08-19-service-area-printer-routing-design.md)

---

## 1. Why this spec

Jalaram Kathiyawadi is one business under one roof with three sections that sell
different things: the restaurant, a farsan store, and a toy store. Service-area
printer routing already sends each section's bill to its own printer. It does not
change what any till can *sell* — every till shows the whole catalogue, so the toy
counter's staff scroll past dal and rotis to find a toy, and a customer scanning a QR
at an AC Hall table is offered toys.

Nothing in the product scopes a menu to a counter today. The only narrowing on the
ordering surfaces is by service slot (time of day).

## 2. Goal

A section sells only its own items, enforced by the server.

One rule governs it: **a category claimed by a service area is sold only by that
area; a category no area claims is sold everywhere.**

So Toys is claimed by the toy store and Farsan by the farsan counter; the halls and
the main counter claim nothing and sell everything else; and a newly created food
category is on sale immediately, with no configuration.

## 3. Non-goals

- **No new "section" object.** A section IS a service area. Adding a parallel concept
  for the same idea is what this design exists to avoid.
- **No per-section pricing, staff, or separate books.** One tenant, one bill series.
  If the toy shop ever needs its own GST treatment that is a separate tenant, not a
  scoped menu — see §10.
- **No change to the owner's menu manager.** `/menu/items` must always return
  everything, or an owner could not edit a dish their own till cannot sell.
- **No soft scoping.** The boundary is hard and server-enforced (§4.2).

## 4. Architecture

### 4.1 One object answers three questions

```
service area ──┬── where did this order come from?   (shipped)
               ├── where does its bill print?         (shipped)
               └── what does this counter sell?       (this spec)
```

`settings.serviceAreas[]` gains `categories[]`. This mirrors the station model
deliberately: a station claims categories to decide what it **cooks**, an area claims
categories to decide what it **sells**. Same vocabulary, same picker, same sanitiser
shape.

### 4.2 The boundary is server-side

Filtering happens in the ordering endpoints, not in the client. A client-side filter
is a suggestion; the requirement is a boundary. Two layers:

- **Read:** the ordering endpoints return only the categories and items the calling
  till's area may sell.
- **Write:** a punch containing an item outside the till's area is rejected.

Hiding without rejecting would leave the boundary cosmetic — an offline replay, a
stale cached menu, or a crafted request would walk straight through it.

### 4.3 How a surface learns its area

| Surface | Area comes from |
|---|---|
| Staff POS (`/menu/order-items`, `/menu/order-categories`) | the `deviceId` the POS already sends, via `offlineDevices[].areaName` |
| Customer PWA (`/public/.../menu`) | the table's `floorOrWing` |
| Owner menu manager (`/menu/items`) | not scoped, ever |

The PWA case is a deliberate win: a QR customer at an AC Hall table stops being
offered toys and farsan, with no extra configuration.

## 5. The resolver

New file `server/src/utils/areaMenuScope.js`, pure — no I/O:

```js
/**
 * @param {string|null} areaName        the ordering area, or null when unknown
 * @param {object[]} serviceAreas       settings.serviceAreas
 * @returns {{ allowed: Set<string>|null, claimed: Set<string> }}
 *   `allowed` null means "no restriction — sells everything unclaimed";
 *   otherwise it is the exact set of categories this area may sell.
 *   `claimed` is every category claimed by ANY area, which is what an
 *   unrestricted area must exclude.
 */
export function areaMenuScope(areaName, serviceAreas)
```

Callers filter with one predicate:

```js
const { allowed, claimed } = areaMenuScope(area, areas);
const sells = (category) => (allowed ? allowed.has(category) : !claimed.has(category));
```

Mirrors `areaPrintersFor` and `stationForItem`: a small pure function, exhaustively
unit-tested, with the I/O left to its callers.

## 6. Data model deltas

### 6.1 `settings.serviceAreas[].categories` — new

```js
categories: { type: [String], default: undefined },
```

Sanitised alongside the existing `billPrinterKey` / `kotFallbackKey` in
`restaurant.controller.js`: trimmed, deduped, blanks dropped, capped at 100 entries
and 100 characters each.

**One rule the sanitiser enforces that the stations' does not: a category may be
claimed by only one area.** Two areas claiming Farsan is ambiguity with no correct
answer — the second claim is dropped and the response says which area already holds
it. Stations may legitimately share a printer; two counters cannot legitimately both
own a category under a hard boundary.

### 6.2 `flags.areaScopedMenus` — new

```js
areaScopedMenus: { type: Boolean, default: false },
```

Off, every endpoint returns exactly what it returns today and no punch is rejected.

## 7. Server-side changes

### 7.1 Ordering endpoints

`menu.controller.js:listItems` already branches on
`req.originalUrl.includes('/order-items')` to apply slot filtering, and the area
filter goes beside it. `listCategories` does **not** branch — it serves the owner
route and the ordering route identically today — so it needs the branch introduced,
scoped to `/order-categories` only, or the owner's menu manager would start hiding
categories from the person who has to edit them.

The two `requirePosPunch` routes:

- `GET /:restaurantId/menu/order-items`
- `GET /:restaurantId/menu/order-categories`

Both read `req.query.deviceId`, resolve the area, and filter. A request with no
`deviceId`, or a device with no area, is unrestricted — see §8.

### 7.2 Public menu

`public.controller.js:getPublicMenu` resolves the area from the table it already
loads (`table.floorOrWing`) and applies the same predicate.

### 7.3 Punch rejection

`createManualOrder` rejects with `400 { error: 'Item not sold at this counter' }`
when a line's category is outside the calling device's area. The check reuses the
same resolver, so hiding and rejecting can never disagree.

`createOrder` (customer PWA) applies it too, resolved from the table.

## 8. Failure behaviour

Every gap fails **open** — a counter that cannot sell anything is worse than one that
sells too much, because the first stops trade dead and the second is visible.

| Gap | Result |
|---|---|
| Flag off | No filtering, no rejection — today's behaviour exactly |
| No `deviceId` on the request | Unrestricted (sells everything unclaimed) |
| Device has no `areaName` | Unrestricted |
| Area claims no categories | Unrestricted |
| Area name matches no configured area | Unrestricted |
| An order line whose category cannot be resolved | Accepted — it belongs to no claim. `MenuItem.category` is required, so this is a pre-`f6902566` order line, not a live menu item |

## 9. Dashboard changes

The **Service areas** card gains a category picker per area, identical to the one on
the Kitchen Stations editor: a checkbox list built from the outlet's distinct menu
categories. A category already claimed by another area renders disabled, labelled
with the area that holds it — so the one-owner rule is visible before it is enforced.

The card's helper text becomes: *"Bills print at the area the order came from.
Kitchen lines no station claimed print there too. A counter that claims categories
sells only those."*

## 10. Consequences accepted

**A thali and a packet of farsan cannot go on one bill.** Two sections, two tills, two
bills. This is what a hard boundary means and it was chosen deliberately over the
softer "own items first, everything reachable" alternative. If it turns out to hurt
at the counter, the change is to make the restaurant's tills unrestricted while
leaving the stores locked — a one-line change to the predicate, not a redesign.

**Toys still bill under the restaurant's tenant and GST rate.** Scoping the menu does
not separate the books. Toys are 12–18% GST against food's 5%. If the owner's
accountant requires separate invoicing, the toy store becomes its own tenant and this
spec does not apply to it. That is a books decision, not a printing or menu one, and
it should be settled before toy sales run through this POS.

## 11. Rollout

1. Ship with `areaScopedMenus` off everywhere. Off is a no-op.
2. Define the areas and their printers first (the shipped printer-routing work).
3. Put toys and farsan into their own categories, and claim them from the
   Toy shop and Farsan counter areas.
4. Assign each till to its area in Settings → Tills. **A till with no area is
   unrestricted**, so this step is what actually creates the boundary.
5. Turn the flag on for Jalaram Kathiyawadi only, via `set-store-flag.js`.
6. Verify: the toy till offers only toys; a hall till offers the restaurant menu but
   neither toys nor farsan; a QR customer at a hall table sees the same; and a punch
   crafted with a toy from a hall till is rejected.

## 12. Testing

**Unit — `areaMenuScope.test.js`:** every row of §8, plus the claimed/unclaimed rule,
plus an area claiming a category no menu item uses.

**Integration — ordering endpoints:** a till in a claiming area gets only its
categories; a till in a non-claiming area gets everything unclaimed; no `deviceId`
gets everything.

**Integration — public menu:** a table in a hall does not see a claimed category.

**Integration — punch:** an out-of-section line is rejected; an in-section line is
accepted; with the flag off both are accepted.

**Regression:** with the flag off, all four surfaces return byte-for-byte what they
return today. Asserted in both states, as with `kitchenBoardV2` and
`areaPrinterRouting`.

---

Related: `f6902566` (stations claim categories — the mechanism this mirrors),
[`2026-08-19-service-area-printer-routing-design.md`](./2026-08-19-service-area-printer-routing-design.md).

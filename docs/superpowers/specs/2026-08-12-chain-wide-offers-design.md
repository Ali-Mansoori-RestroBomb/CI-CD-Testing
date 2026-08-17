# Chain-Wide Offers — Design

**Date:** 2026-08-12
**Status:** Approved (design), not implemented
**Branch:** `chain-product`

---

## Why

A branch admin can build four kinds of offer. A chain owner can build two, and only
the blunt ones. The chain console offers percentage and fixed discounts across
selected branches and refuses everything else outright
(`group.controller.js:486`):

```js
if (offerBody.type === 'combo' || offerBody.type === 'price_override' ||
    (Array.isArray(offerBody.itemIds) && offerBody.itemIds.length)) {
  return res.status(400).json({ error: 'Item-scoped offers must be created inside a branch.' });
}
```

So a chain running a happy hour across six outlets sets it up six times, by hand, in
six branch consoles — which is the exact work the chain console exists to remove.

## Why it was blocked, and why that reason is real

`itemIds`, `comboItems[].itemId` and `priceOverrides[].itemId` are **MenuItem
ObjectIds, and MenuItem is scoped by `restaurantId`**. Branch A's Masala Chai has a
different `_id` from Branch B's, and there is no shared catalog key across branches —
no `chainItemId`, no cross-branch identity of any kind. Fanning out an item-scoped
offer by copying ids would either fail validation or, far worse, silently attach the
offer to a different dish.

The block was correct. What it lacked was a way to answer "which dish" per branch.

## The answer: resolve by name, at fan-out time

The owner picks dishes from **one** branch's menu. Only the **names** travel to the
server. For each target branch, a resolver looks the names up in that branch's own
menu and returns that branch's ids.

**Names travel, ids never do.** An id in the request body is the bug the current block
exists to prevent; the design removes the possibility rather than guarding against it.

### The matching rule

Equality on `MenuItem.name` after normalising both sides: trim, collapse runs of
internal whitespace to one space, lowercase. Nothing cleverer — no fuzzy matching, no
stemming, no "did you mean". A near-miss that silently matches the wrong dish is worse
than an honest skip the owner can fix by renaming, because the first is invisible and
the second is on screen.

**An ambiguous name counts as no match.** If a branch has two dishes called "Masala
Chai", the resolver reports `ambiguous` rather than picking one. Picking arbitrarily
would discount the wrong item, and nobody would know.

### What a partial match means depends on the offer

These genuinely differ, and one rule for both would be wrong in one direction or the
other:

- **Combo — all or nothing.** A two-item combo with one item missing is not a combo at
  a lower price; it is a different product. The branch is **skipped**, with the
  missing names reported.
- **Item-scoped percentage/fixed, and price_override — partial is fine.** "10% off
  these three dishes" is still a coherent offer with two of them. The offer is created
  with whatever matched, and the response reports the shortfall per branch.

A branch where **nothing** matched is skipped in both cases — an item-scoped offer
that resolves to zero items would silently become chain-wide, which is the most
dangerous failure available here.

---

## Components

### `chainOfferResolver.service.js` (new)

One job, pure, no database:

```js
resolveItemNames(names, branchItems) -> {
  matched:   [{ name, itemId }],
  missing:   [name],
  ambiguous: [name],
}
```

`branchItems` is `[{ _id, name }]` — the caller does the query. Keeping the resolver
pure means every matching rule is a unit test with no fixtures: exact, case-differing,
whitespace-differing, missing, ambiguous, empty menu, empty names.

A second function assembles the per-branch offer body from the resolution, applying
the all-or-nothing rule for combos:

```js
buildBranchOfferBody(offerSpec, resolution) -> { body, skipReason? }
```

### `createGroupOffers` (modified)

The type block is replaced, not loosened. Per target branch:

1. Query that branch's `MenuItem`s (`_id`, `name` only).
2. Resolve the names.
3. Build the branch body, or skip with a reason.
4. Call the existing `createOfferForRestaurant` — unchanged; it already accepts
   `comboItems`, `comboPrice`, `priceOverrides`, `dailyWindow`, `days`, `maxUses` and
   `minOrderAmount`.

The response keeps its existing `created` / `skipped` / `failed` shape. `skipped`
gains reasons `no-items-matched`, `combo-incomplete`, alongside today's
`not-a-member` and `view-only`. `created` gains `matched` and `missing` counts so the
console can report a partial fan-out honestly.

**One menu query per branch, selecting two fields.** Not a fan-out helper — the
branches are already being iterated.

### `POST /group/offers/resolve-preview` (new)

Body `{ names: [...], restaurantIds: [...] }` → per-branch matched / missing /
ambiguous. Feeds the "Andheri ✓ 2/2 · Thane ⚠ 1/2" panel in the form.

This is **live feedback, not a confirmation gate** — the owner is never made to click
through a second screen. It exists because name matching is only safe to use when you
can see what it resolved to before you publish.

### `GET /group/offers/items?rid=<branchId>` (new)

The source branch's menu, `{ id, name, price, category }`, so the form has something
to pick from. The chain console cannot read a branch menu today — there is no such
route. Gated on the `offers` module, `rid` validated against `group.branches` like
every other branch-targeted read.

### `getGroupOffers` (modified) — the list is currently unreadable for new types

The existing list projects only `label, type, value, code, isActive, startAt, endAt`.
A combo has no `value`, so the client's `offerSummary` falls through to
`` `${offer.type} · ${offer.value}` `` and renders **"combo · undefined"**.

Widen the projection with `comboItems`, `comboPrice`, `priceOverrides`, `itemIds`,
`dailyWindow` and `days`, and give `offerSummary` a branch per type: combo shows the
item count and price, price_override the dish count, a windowed offer its hours. An
offer nobody can read in the list is not shipped.

---

## The form

`GroupOffers.jsx`'s create panel gains, in this order:

1. **Type** — four options, matching the branch console's wording exactly, including
   "Price change (happy hour)" for `price_override`.
2. **Pick dishes from** — a source-branch selector, defaulting to the first selected
   branch, shown only for the types that need dishes.
3. **Dish picker** — multi-select for item-scoped; item + quantity rows plus a combo
   price for combo; item + new price rows for price_override. Mirror the branch
   console's layout so the two screens teach each other.
4. **The four missing scalars** — `minOrderAmount`, `maxUses`, `dailyWindow`
   (start/end, minutes from midnight, overnight supported), `days` (0=Sun…6=Sat).
5. **Match panel** — per-branch resolution from the preview endpoint, live.

Constraints, all house rules already in force on this branch: **no `dark:` classes**
(Tailwind here defaults to `media`, so `dark:` fires from the visitor's OS while both
console shells are hard light); real inline `<svg>` icons, never emoji; and every
class verified present in `client/tailwind.config.js`.

**Match the palette of the file being edited, not a global rule.** `GroupOffers.jsx`
is `gray-*` / `primary-*` throughout; the Finance tabs are `ledger-*`. Those are two
separate pages, and each is internally consistent. Applying the Finance palette here
would produce exactly the mixed-token defect that the Targets tab had to be restyled
to fix — the same mistake, pointed the other way.

Delete the line `Item & combo offers are set inside a branch.`
(`GroupOffers.jsx:130`) — it stops being true.

---

## Authorisation

Unchanged, and deliberately so. Creating chain offers already requires the `offers`
module (a write, so `canAccessGroupPath` demands the module wholesale or the
`offers:publish` action key). View-only branches are already skipped by
`createGroupOffers`. Nothing here is owner-only: publishing offers is delegable work,
which is why a CMO preset carries it.

The new reads (`/group/offers/items`, `/group/offers/resolve-preview`) sit on the same
`offers` module. Both must be mapped in `server/src/config/groupModules.js` **and its
client mirror** — the chain permission layer fails CLOSED, so an unmapped route 403s,
and the drift guard over the live router stack turns a forgotten mapping into a failing
test rather than a mystery in production.

`resolve-preview` is a POST that writes nothing. Because writes need the module
wholesale, a holder of `offers:publish` alone would be refused — so it needs an action
key entry matching its path, or the preview breaks for exactly the role most likely to
use it.

---

## Slices

Two, in order. The first ships alone and is worth shipping alone.

**Slice 1 — the four scalars.** `minOrderAmount`, `maxUses`, `dailyWindow`, `days` in
the chain form and passed through the fan-out. No resolver, no new endpoints, no item
matching. Unlocks "spend ₹500, get 10% off, weekdays 3–6pm, first 100 uses"
chain-wide.

**Slice 2 — item-scoped offers.** The resolver, the two endpoints, the dish pickers,
the match panel, the widened list projection and `offerSummary`.

---

## Testing

- **Resolver (pure, no DB):** exact match; case- and whitespace-differing; missing;
  ambiguous (two dishes, one name); empty menu; empty name list; a name matching an
  item in one branch and not another.
- **Partial-match policy:** a combo missing one item skips the branch and names the
  missing item; an item-scoped offer missing one of three is created with two and
  reports the shortfall; an offer matching nothing is skipped, never created bare.
- **No ids from the body:** an `itemIds`, `comboItems[].itemId` or
  `priceOverrides[].itemId` supplied by the caller is ignored or refused — never
  written through. **Bite-test this one**: it is the invariant the old block was
  protecting.
- **Tenancy:** `resolve-preview` and `/offers/items` refuse a `rid` outside the group;
  view-only branches stay skipped on create.
- **Permissions:** an executive with no `offers` tick is refused on all three routes; a
  holder of `offers:publish` can reach `resolve-preview`.
- **List:** a combo and a price_override each render a readable summary — assert the
  string, since "combo · undefined" is what passing tests looked like before.
- **Drift guard:** every new route resolves to a module, server and client mirrors agree.

Every new guard gets bite-tested — revert it, watch a test go red, restore. Five
guards on this branch turned out to assert nothing, which is why this is standing
procedure rather than advice.

---

## Deliberately not in scope

- **A shared chain catalog** (`chainItemId` on MenuItem, or a chain-level menu that
  branches inherit). It is the real fix for cross-branch identity and it is a much
  larger piece of work — menu sync, conflict rules, a migration for every existing
  branch. Name matching is the version that ships this week. If the catalog is built
  later, the resolver is the one place that changes.
- **Editing a chain offer across branches.** Offers fan out as independent per-branch
  rows today; there is no chain-offer entity to edit. Unchanged here.
- **Fuzzy or assisted matching.** See the matching rule.

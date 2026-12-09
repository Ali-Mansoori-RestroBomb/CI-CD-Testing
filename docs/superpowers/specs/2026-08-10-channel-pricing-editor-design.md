# Channel pricing in the menu editor — design

**Date:** 2026-08-10
**Status:** approved in conversation

## The problem

Some outlets charge a different price for the same dish depending on how it leaves the
kitchen. Kill Your Cravings sells a Classic Red Pav Bhaji at ₹230 on the table and ₹210
packed, across 14 of its 40 items.

The runtime already supports this. `client/src/utils/channelPrice.js` detects an item
carrying `priceVariants` keyed `dinein` / `takeaway`, resolves the right one from the
order's own Dine-in/Takeaway toggle, and — importantly — `ItemPickerSheet` suppresses the
variant picker for such items, so staff are never asked to choose. That shipped in
`6103268a` and is on `main`.

**What is missing is any way to set it.** `VARIANT_TEMPLATES` offers Half/Full,
Quarter/Half/Full, Small/Medium/Large, Single/Double, Hot/Iced, By Piece, Handi/Plate,
Plate/Bowl/Thali and AC/Non-AC — but nothing for dine-in vs takeaway. KYC's 14 items were
configured through the **Custom** template with the magic key strings typed by hand, which
is not a thing an owner can be expected to discover or repeat.

## The design

A dedicated **Channel pricing** section in `MenuItemDrawer`, above the size/portion
templates:

```
Price          ₹230

─ Channel pricing ──────────────────────────
☑ Charge a different price for takeaway
   Dine-in    ₹ 230
   Takeaway   ₹ 210
   Staff never pick this — it follows the
   order's Dine-in/Takeaway toggle.

─ Sizes / portions ─────────────────────────
Template: [ None ▾ ]   (disabled while channel pricing is on)
```

Its own section rather than another entry in the template dropdown, because it is not the
same kind of thing: a portion template is a choice staff make per line, and this is
resolved automatically. Putting it in the same list would teach the wrong model.

### The hard constraint

`priceVariants` is a single array, so **channel pricing and size variants are mutually
exclusive**. An item cannot be both Half/Full and dine-in/takeaway priced — there is
nowhere to put the four resulting prices, and `showVariantPicker` goes false the moment a
channel key is present, which would make Half/Full unpickable.

The UI enforces this rather than letting it be discovered: ticking channel pricing
disables the template picker with a one-line explanation, and choosing a template clears
channel pricing.

### What gets written

| | |
|---|---|
| `priceVariants` | `[{ key: 'dinein', label: 'Dine-in', price }, { key: 'takeaway', label: 'Takeaway', price }]` |
| `variantType` | `'custom'` — matches what KYC's existing items already store |
| `price` | the dine-in price (the save path already takes `priceVariants[0].price`, and `dinein` is `DEFAULT_CHANNEL`) |

Dine-in must be first: `channelVariant()` falls back to `DEFAULT_CHANNEL` for an
unrecognised channel, so an item whose first variant is takeaway would price a delivery
order at the takeaway rate by accident.

Zone pricing still composes — each channel variant can carry its own `zonePrices` entry,
exactly as size variants do today. No change needed there.

### Bulk apply

`MenuManager`'s bulk-apply already writes a template across a category. Channel pricing
gets the same treatment, seeded with the item's current price on both sides so the owner
edits the takeaway column down rather than typing everything twice. KYC has 14 items to
convert; doing them one at a time through the drawer is the difference between this being
used and not.

### Segments

Hidden for `cloud_kitchen`, which has no dine-in — the same exclusion the AC/Non-AC zone
template already carries.

### Flag gate

`restaurant.flags.channelPricing`, off everywhere, **on for Kill Your Cravings only**.
Same shape as the `menuServiceTypes` gate the POS screens already read
(`restaurant?.flags?.channelPricing === true`).

The gate covers the editor, not the runtime. `channelPrice.js` keeps resolving
dine-in/takeaway prices for any item that already carries those keys, flag or no flag —
KYC's 14 items are priced correctly today and must not change behaviour when the flag
goes on, nor if it is later turned off. The flag decides only whether an owner is *shown*
the controls to set it.

That distinction is what makes the gate safe to remove later: turning it on for a second
outlet exposes a UI, it does not migrate any data.

## Not in scope

- **Delivery as a third channel.** `CHANNEL_KEYS` stays `['dinein', 'takeaway']`. Adding
  delivery means deciding what a Swiggy/Zomato order should price at, which is a pricing
  decision rather than an editor one. Deferred deliberately.
- **Service-type gating.** Already built and already in this drawer — `serviceTypes`
  checkboxes, stored `null` when all three are ticked so an unrestricted item keeps no
  field. KYC simply has not used it. Nothing to build.
- **Removing KYC's Jain modifier groups.** 34 items carry an identical optional group
  (`jain-type`, one free `JAIN` option, `priceAdjust: 0`). That is a working Jain toggle,
  not a paid add-on; deleting it is a data decision, not part of this.

## A latent bug found while reading

`menu.controller.js` accepts `variantType: 'zone'` (line 335) but the `MenuItem` schema
enum is `['portion', 'serving', 'piece', 'custom']` — `'zone'` is absent. The AC/Non-AC
template therefore cannot persist its own `variantType`, and zone detection survives only
because `ItemPickerSheet` also matches on the `ac` / `non_ac` keys. Not fixed here;
recorded so it is not rediscovered.

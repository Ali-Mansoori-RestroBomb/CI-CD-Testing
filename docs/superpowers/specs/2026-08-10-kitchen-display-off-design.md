# Turning the kitchen display off per outlet — design

**Date:** 2026-08-10
**Status:** approved, not implemented
**Setting:** `Restaurant.settings.kitchen.mode` — `'kds'` (default) | `'kot_only'`. **Already in the schema.**

## Problem

Some outlets do not work from a screen. The kitchen reads printed tickets, and the pickup board is dead weight — a tab counter staff can wander into, and a sidebar item that says "Pickup Board" for a cafe that has no pickup board.

There is no way to turn it off. `flags.pickupBoard` only controls the extra tab inside `/pos`; the board itself lives at `/kitchen`, always routed, always in the nav. And for a Flash POS store the tab is forced on regardless:

```js
// client/src/pages/owner/spotmap/FullScreenPos.jsx:103
const pickupBoardEnabled = Boolean(restaurant?.flags?.pickupBoard) || flashMode;
```

## What already exists

**The field is already there and already saved.** `settings.kitchen.mode` is declared on the model (`server/src/models/Restaurant.js:182`) as `enum: ['kds', 'kot_only'], default: 'kds'`, and the settings PATCH controller validates and persists it (`server/src/controllers/restaurant.controller.js:266`).

**Nothing reads it.** A grep across `server/src` and `client/src` finds exactly one hit — the line that saves it. The intent was declared and never wired.

So this is finishing an unfinished feature, not adding one. No schema change, no migration, no new API.

## Scope

**In:** four client surfaces read the existing setting, plus the control that sets it.

- `client/src/layouts/OwnerLayout.jsx:49` — the nav item, labelled Kitchen / **Pickup Board** (cafe) / KDS (cloud) / Token Board (qsr) by segment
- `client/src/layouts/OwnerLayout.jsx:241` — the supervisor nav list, which names `/kitchen` separately
- `client/src/pages/owner/spotmap/FullScreenPos.jsx:103` — the Pickup board tab, including the Flash-mode force-on above
- `client/src/App.jsx:226` — the `/kitchen` route
- Settings → Kitchen — the toggle itself

**Out, deliberately:**

- **KOT printing.** `settings.kot.enabled` is a separate setting and stays exactly as it is. These outlets depend on printed tickets; switching the screen off must never touch them.
- **Order flow.** Orders are still created, still carry `tokenNumber`, still move through `received → preparing → ready`. Only the screen goes away.
- **`/kitchen` for outlets with the board on.** Byte-identical.
- **`flags.pickupBoard`.** It keeps its current job — the opt-in for the extra tab on table-mode stores. This setting sits above it: mode `kot_only` wins over the flag and over Flash mode.
- **A new field.** Adding `settings.kitchen.boardEnabled` alongside `mode` would leave two fields meaning nearly the same thing, and leave the dead one to mislead the next reader.
- **Server enforcement.** This is a UI affordance, not a permission. The KDS endpoints stay open; a store that flips the setting is choosing not to look at the screen, not defending against someone who does.

## Non-regression guarantees

Each is a testable claim:

1. With `mode === 'kds'`, or the setting absent entirely, every surface behaves exactly as today.
2. KOT printing is unaffected in both modes.
3. Orders continue to flow and change status in both modes.
4. A store with `flags.pickupBoard` on and mode `kds` keeps its tab.

## Design

### One helper

```js
// client/src/utils/kitchenDisplay.js
export function kitchenDisplayEnabled(restaurant) {
  return restaurant?.settings?.kitchen?.mode !== 'kot_only';
}
```

Defaulting to enabled on a missing/unknown value is deliberate: a restaurant payload that has not loaded yet, or an older document without the field, must not blank the kitchen screen. The only value that turns it off is the explicit one.

Four surfaces call this one function, so the rule cannot drift between them.

### The `/kitchen` route shows a panel, not a redirect

When disabled, `/kitchen` renders a short explanation — "Kitchen display is off for this outlet" with a link to Settings → Kitchen — instead of the KDS.

A redirect was considered and rejected: `/kitchen` is bookmarked on counter tablets and reachable by the `k` shortcut (`client/src/utils/shortcuts.js:8`). A screen that silently bounces somewhere else reads as a bug; one that says why does not.

### The Flash-mode interaction

`FullScreenPos.jsx:103` becomes:

```js
const pickupBoardEnabled =
  kitchenDisplayEnabled(restaurant) && (Boolean(restaurant?.flags?.pickupBoard) || flashMode);
```

The existing `activeView` fallback on the next line already sends a stale saved `'board'` preference back to `'pos'`, so a counter left on the board tab lands on the POS after the setting changes. No extra handling needed.

### The control

A two-option control in the Kitchen settings category, worded in the owner's terms rather than the schema's:

- **Kitchen display** — the kitchen works from a screen (default)
- **Printed tickets only** — no kitchen screen; tickets print as usual

It writes `settings.kitchen.mode`. The existing settings PATCH already accepts it.

## Accepted risk

`client/src/pages/owner/OwnerLogin.jsx:266` sends a `kitchen`-role user to `/kitchen` immediately on login. With the display off, that user lands on the disabled panel — not a crash, but a dead end with no obvious next step.

Per the product decision, outlets that work from printed tickets are assumed not to create kitchen-role logins. This is recorded rather than handled. If it turns out a store does both, the fix is to route that role elsewhere when the display is off, or to block the setting while kitchen logins exist.

## Testing

- `kitchenDisplayEnabled` — true for `'kds'`, true for a missing `settings`/`kitchen`/`mode`, true for an unknown value, false only for `'kot_only'`.
- Nav item present with the display on, absent with it off — for both the owner and supervisor nav lists.
- The `/pos` Pickup board tab is hidden when `kot_only`, **including for a Flash-mode store**, which is the case the current code forces on.
- `/kitchen` renders the disabled panel when off, and the KDS when on.
- Non-regression: with `mode` absent, all four surfaces render exactly as they do today.

## Open questions

None. Behaviour, scope and the accepted risk are settled; an implementation plan can be written directly from this document.

# Pull to refresh in installed apps — design

**Date:** 2026-08-09
**Status:** approved, not implemented
**Flag:** none — ships on for everyone (see Rollout)

## Problem

Install any of our apps to a home screen and the browser toolbar disappears, taking the refresh button and the browser's own pull-to-refresh with it. There is then no way to ask for fresh data short of killing the app.

That matters most exactly where we are weakest. A counter till on mobile data drops socket events; a diner wants to know whether their order is ready; a rider is on the worst connection any of our users have. All three reach for the gesture every phone has trained them to expect, and nothing happens.

Today no surface in any of the three apps implements it. `customer-pwa/src/utils/device.js` has an `isStandalone()` helper, used only to decide whether to show the install prompt. The dashboard has no display-mode detection at all.

## Scope

**In:** a pull-down gesture that **refetches the current screen's data** on:

- Dashboard (`client/`) — `OrdersPage`, `KitchenDisplay`, the `/dashboard` today report, `SpotMapPage`, `QsrPosPage`
- Customer PWA (`customer-pwa/`) — order status, menu
- Fleet PWA (`fleet-pwa/`) — the rider's deliveries list

**Out, deliberately:**

- **Reloading the page.** A `location.reload()` on a POS screen discards an unsaved cart, and on a slow link it re-downloads the app shell — the opposite of what someone on bad signal wants. Refetch only.
- **Normal mobile browsers.** Chrome and Safari already provide the gesture; adding a second one on top reads as broken. The feature is gated to installed display modes.
- **Desktop.** Touch-driven only; the dashboard's existing controls are unchanged.
- **Haptics.** `navigator.vibrate` is unsupported on iOS, so it would fire on roughly half our devices and feel like a bug on the rest.
- **A "last updated" timestamp.** Separate feature, not needed to make the gesture work.
- **A shared package for the three apps.** The repo has no workspaces, and `labels.js` is already duplicated between `client` and `customer-pwa`. The house pattern is a small copied util; introducing a workspace package is unrelated restructuring.

## Non-regression guarantees

Each is a testable claim:

1. In a normal browser tab, no listener is attached and behaviour is byte-identical to today.
2. Scrolling any wrapped container behaves exactly as before — the gesture only engages at `scrollTop === 0` after 8px of downward travel.
3. Horizontal swipes (the Fast POS category rail, any carousel) are never captured.
4. No screen's data-fetching changes. The gesture calls the fetch function that screen already has.
5. Nothing is added to the punch, settle, or any other write path.
6. No new runtime dependency in any of the three apps.

## Architecture

Three small files, copied into each app rather than shared:

| File | Responsibility |
|---|---|
| `utils/displayMode.js` | `isInstalledDisplay()` — is this an installed/immersive window? |
| `hooks/usePullToRefresh.js` | the gesture state machine and touch handling |
| `components/PullToRefresh.jsx` | wraps a scroll container, renders the indicator, calls `onRefresh` |

In `customer-pwa` the first becomes a widened `isStandalone()` inside the existing `utils/device.js` rather than a new file.

The hook knows nothing about React tree shape or styling — it takes an element ref and an async callback and returns state. That is what makes it testable without rendering a screen.

### `isInstalledDisplay()`

```js
window.matchMedia('(display-mode: standalone)').matches
  || window.matchMedia('(display-mode: fullscreen)').matches
  || window.matchMedia('(display-mode: minimal-ui)').matches
  || window.navigator.standalone === true   // iOS Safari
```

`standalone` alone is not enough. The POS enters the Fullscreen API via `FullScreenPos`, which reports `display-mode: fullscreen`, and iOS never sets `display-mode` at all — it exposes `navigator.standalone`. Missing either would leave the two most important surfaces without the gesture.

**Display mode is not fixed for the session.** `FullScreenPos` calls `enterFullscreen()` after mount and `exitFullscreen()` on leaving, so a tab can move in and out of an installed-like mode while the app is running. Evaluating once at mount would mean a POS opened in a browser tab never gets the gesture, and a POS that exits fullscreen keeps a listener it should have dropped.

The hook therefore subscribes to `change` on the three media queries and re-evaluates, attaching or detaching its touch listeners as the answer changes. `navigator.standalone` on iOS is genuinely fixed for the session and needs no subscription.

### Gesture state machine

```
idle ──drag down at scrollTop 0──▶ pulling ──past 64px──▶ armed
                                      │                      │
                                  release                 release
                                      ▼                      ▼
                                    idle           refreshing ──▶ settling ──▶ idle
```

- **Threshold** 64px to arm; **max travel** 96px; **resistance** 0.5, so travel is half of finger movement and the pull feels rubbery rather than 1:1.
- **Engage conditions:** container at `scrollTop === 0`, 8px of downward movement committed, and vertical movement exceeding horizontal. The last rule is what protects the Fast POS category rail.
- `touchmove` binds `{ passive: false }` because it must `preventDefault()` once engaged. Every other listener stays passive so scroll performance is untouched.
- `overscroll-behavior: contain` on the wrapped container, so iOS's rubber band does not compete with the gesture.

### Wiring

Each surface wraps the element that actually scrolls and passes the fetch it already owns — `fetchOrders` on the KDS, `refresh` from `useSpotMapData` on SpotMap, and so on. On the POS screens the wrapper goes around the inner scroll container, never the page: `SpotMapPage` sets `document.body.style.overflow = 'hidden'` and `FullScreenPos` renders `fixed inset-0 overflow-hidden`, so the body does not scroll there at all.

Refetching is already routine on these screens — the KDS, POS and orders list all refetch on socket events today. A pull triggers work the app does on its own many times an hour, which is why this stays off the money path entirely.

### Indicator

An inline SVG arrow (no emoji, per house rule) that tracks the finger and rotates as it passes the threshold, then spins while refetching. Honours `prefers-reduced-motion` by dropping the rotation and showing a static state.

## Failure behaviour

This is the part that decides whether the feature helps on a bad connection, which is when people pull hardest.

- **Minimum spin 400ms.** A refetch served from the offline cache returns almost instantly; without a floor the indicator flashes and reads as "nothing happened".
- **10-second cap.** The axios instance sets no timeout, so a hung request would otherwise spin forever. After 10s the indicator settles regardless of the promise.
- **A rejected `onRefresh` settles silently.** Every one of these screens already renders its own error state; the gesture must not invent a second, competing one.
- **Pulls during a refresh are ignored** — no queueing, no double fetch.

## Rollout

No flag, by explicit decision. It is a client-side gesture that refetches data the app already fetches: no server change, no write path, nothing to corrupt. A flag would also be awkward — the fleet PWA has no restaurant flags at load, so it would have to be unconditional there anyway, and a rule applied to two apps out of three is worse than no rule.

This is a deliberate exception to the standing "new features ship off everywhere, Sip & Kush first" rule, made because the blast radius is a touch listener that is only attached in installed windows.

## Testing

- **Hook state machine** (jsdom, synthetic touch events): engages at top; ignores mid-scroll; cancels on horizontal dominance; fires `onRefresh` exactly once past the threshold; does not fire below it; ignores a second pull while refreshing; settles after the 10s cap; holds the 400ms floor.
- **`isInstalledDisplay()`** against mocked `matchMedia` for standalone, fullscreen, minimal-ui, browser, and iOS `navigator.standalone`.
- **Per surface:** pulling past the threshold calls that screen's fetch exactly once.
- **Non-regression:** with `matchMedia` reporting `browser`, the hook attaches no listeners.
- **Mode changes mid-session:** firing a `change` on the fullscreen media query attaches listeners; firing it back detaches them.

## Suggested build order

The primitive is shared, the wiring is not, so the plan can land in three independent slices:

1. `displayMode` + `usePullToRefresh` + `PullToRefresh` in `client/`, wired to `OrdersPage` and `KitchenDisplay` only. Everything testable, smallest surface.
2. The two POS screens, where the inner-scroll-container and horizontal-rail rules get their real workout.
3. Copy the primitive into `customer-pwa` and `fleet-pwa` and wire their screens.

Each slice is shippable on its own; stopping after any of them leaves a coherent product.

## Open questions

None. Behaviour, scope and rollout are settled; the implementation plan can be written directly from this document.

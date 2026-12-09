# Fast POS — Full-Screen / Kiosk Mode Design Spec

**Date:** 2026-06-27 · `[client]` Run the Fast POS as a full-screen counter terminal: a **chrome-free route** (no dashboard sidebar/header) **plus** a **browser-fullscreen toggle** (Fullscreen API). Available to anyone with the **fastPos** feature (no `kioskMode` gate). Client-only — no server change.

**Files:** `client/src/App.jsx` (a new route outside `OwnerLayout`), a new `client/src/pages/owner/spotmap/FullScreenPos.jsx`, and a small entry button in `SpotMapPage.jsx` (+ a tiny fullscreen helper).

---

## Why it's not trivial
The Fast POS (`SpotMapPage` → `OrderScreen`) depends on data that **`OwnerLayout` provides**: it reads `useRestaurant()` from `RestaurantContext`, and `OwnerLayout` is what (a) auth-guards via `useAuthStore`, (b) fetches `GET /restaurants/me`, and (c) wraps children in `RestaurantProvider`. So a route rendered **outside** `OwnerLayout` gets `restaurant = null` and breaks. The full-screen route must replicate that provisioning minus the chrome.

## 1. Chrome-free route
- New route **outside** the `OwnerLayout` element tree: `path="/pos"` → `<FullScreenPos/>`. (Sibling of the `/` OwnerLayout route, before the catch-all.)
- **`FullScreenPos`** does exactly what `OwnerLayout` does for data, minus the UI chrome:
  - **Auth guard:** read `useAuthStore` user; if absent/invalid → `<Navigate to="/login" replace/>` (mirror OwnerLayout's redirect target).
  - **Fetch** `GET /restaurants/me` into state + a `refetchRestaurant`; wrap in **`RestaurantProvider`**.
  - Render **`<SpotMapPage/>`** full-bleed (100vw/100vh, no sidebar/header), inside the provider.
- `SpotMapPage`/`OrderScreen` are **unchanged** — they just work once the provider + auth are present.

## 2. Browser-fullscreen toggle
- A small **fullscreen helper** (`requestFullscreen()` on `document.documentElement` / `exitFullscreen()`), tracking state via the `fullscreenchange` event (so pressing Esc updates the button).
- A compact **control bar** pinned in a corner of `FullScreenPos` (e.g. top-right, unobtrusive): **Exit** (←, leave full-screen mode) + **Fullscreen toggle** (⛶ enter / ⛶ exit browser fullscreen). Inline SVG, no emoji.

## 3. Enter / exit
- **Enter:** a "Full screen" button on the **dashboard Fast POS** (`SpotMapPage` header/top area, shown only on the dashboard-embedded instance, not inside `FullScreenPos` itself) → `navigate('/pos')` and optionally request browser fullscreen.
- **Exit:** the control-bar **Exit** → `exitFullscreen()` (if active) + `navigate('/qsr-pos')` (back to the dashboard POS). Esc exits browser fullscreen but stays on `/pos` (the cashier can keep the chrome-free view without browser fullscreen).
- A flag/prop so `SpotMapPage` knows whether it's the embedded (show "Full screen" button) vs the full-screen instance (show nothing / rely on the control bar). E.g. `FullScreenPos` passes `fullscreen` context/prop; the button is hidden when already full-screen.

## Reuse / constraints
- `SpotMapPage` + `OrderScreen` + the whole order flow are **reused unchanged**. Only `App.jsx` (route), the new `FullScreenPos`, the entry button, and the fullscreen helper are added. No server change. Orange/slate Tailwind, NO emoji (inline SVG). Auth guard mirrors `OwnerLayout`.
- Gating: the entry button shows wherever the dashboard Fast POS shows (already `fastPos`-gated); the `/pos` route requires auth and renders the POS (a non-fastPos user simply has no entry point).

## Testing
- `FullScreenPos` renders `SpotMapPage` inside a `RestaurantProvider` with the fetched restaurant (no sidebar/header in the tree); unauthenticated → redirects.
- The fullscreen toggle calls `requestFullscreen`/`exitFullscreen` (mock the API) and reflects `fullscreenchange`.
- The dashboard Fast POS shows a "Full screen" button that navigates to `/pos`; the button is hidden inside `FullScreenPos`.
- No-regression: the dashboard-embedded Fast POS (inside `OwnerLayout`) is unchanged; the whole order flow (rail, offers, picker, cart, punch) works in both contexts. `npm run build` clean.

## Build slices
1. **Chrome-free route + `FullScreenPos`** (auth + restaurant provider + full-bleed `SpotMapPage`) + the "Full screen" entry button on the dashboard POS + Exit.
2. **Browser-fullscreen toggle** (helper + control bar + `fullscreenchange` sync).
3. **Verify** + no-regression.

## Open decisions (leans)
- **Route path:** `/pos` (lean — short, memorable) vs `/qsr-pos/full`. Lean `/pos`.
- **Auto browser-fullscreen on enter:** request fullscreen automatically when entering `/pos` (lean: NO — let the cashier toggle it, since auto-fullscreen can be blocked without a user gesture and is jarring; the navigate is the gesture but keep it explicit).
- **Login redirect target:** mirror `OwnerLayout` exactly (confirm whether it's `/login` or `/kitchen` per role) in the build.

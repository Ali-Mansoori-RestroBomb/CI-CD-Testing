# Fast POS Full-Screen Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Run the Fast POS as a full-screen counter terminal — a chrome-free `/pos` route (no dashboard sidebar/header) plus a browser-fullscreen toggle — reusing `SpotMapPage`/`OrderScreen` unchanged.

**Architecture:** A new route **outside** `OwnerLayout` renders `FullScreenPos`, which replicates `OwnerLayout`'s data-provisioning (auth guard + `GET /restaurants/me` + `RestaurantProvider`) minus the UI chrome, then renders `SpotMapPage` full-bleed. A "Full screen" button on the dashboard POS navigates to `/pos`; a corner control bar offers Exit + a Fullscreen-API toggle.

**Tech Stack:** React + React-Router + Vite + Tailwind + Vitest (node 22 x64). Client-only — no server change. Each task ends `npm run build`.

**Spec:** `docs/superpowers/specs/2026-06-27-fastpos-fullscreen-design.md`.

## Global Constraints
- Client-only, **no server change**. `SpotMapPage` + `OrderScreen` + the order flow are reused **unchanged**. `FullScreenPos` must mirror `OwnerLayout`'s auth guard + restaurant fetch + `RestaurantProvider` exactly (read it first). Orange/slate Tailwind, NO emoji (inline SVG). Don't commit `sdd/`.

---

### Task 1: Chrome-free `/pos` route + `FullScreenPos` + entry/exit

**Files:** Create `client/src/pages/owner/spotmap/FullScreenPos.jsx`; Modify `client/src/App.jsx` (new route outside `OwnerLayout`), `client/src/pages/owner/spotmap/SpotMapPage.jsx` (the "Full screen" entry button + a `fullscreen` flag); Test `client/src/pages/owner/spotmap/__tests__/fullScreenPos.test.jsx`
**Interfaces — Produces:** `FullScreenPos` route component; `SpotMapPage` accepts a `fullscreen` prop (default false) that hides the entry button when true.

- [ ] **Step 1: Read** `client/src/layouts/OwnerLayout.jsx` — the exact auth guard (the `useAuthStore` user + what it does when there's NO user — replicate that redirect, likely `<Navigate to="/login" replace/>`), the `refetchRestaurant` (`axios.get('/restaurants/me')`) + `<RestaurantProvider>` wrap. Read `App.jsx` lines 107-114 (public routes + the `OwnerLayout` route) for where to add the sibling route. Read `SpotMapPage.jsx` top/header area for where the "Full screen" button goes + how it's structured.
- [ ] **Step 2: Write the failing test** (`fullScreenPos.test.jsx`, vitest): rendering `FullScreenPos` (with auth set + `/restaurants/me` mocked) renders `SpotMapPage` inside a `RestaurantProvider` with the fetched restaurant and **NO** dashboard sidebar/header in the tree; with no auth user it redirects (Navigate to login). Also: the dashboard `SpotMapPage` (fullscreen=false) shows a "Full screen" control that links to `/pos`; `SpotMapPage` with `fullscreen` does NOT show it. (Mock axios + `useAuthStore` + router like sibling tests.)
- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/spotmap/__tests__/fullScreenPos.test.jsx` — FAIL.
- [ ] **Step 4: Implement.**
  - `FullScreenPos.jsx`: replicate OwnerLayout's data layer — `const user = useAuthStore(s => s.user)`; if no user → `<Navigate to="/login" replace/>` (mirror OwnerLayout's exact behaviour). `const [restaurant, setRestaurant] = useState(null)` + a `refetchRestaurant` that `axios.get('/restaurants/me')`; on mount fetch it. Render `<RestaurantProvider restaurant={restaurant} refetchRestaurant={refetchRestaurant}>` wrapping a **full-bleed** container (`fixed inset-0` / `w-screen h-screen`, white bg, no chrome) holding `<SpotMapPage fullscreen />`. (Until the restaurant loads, a brief loader.)
  - `App.jsx`: add `<Route path="/pos" element={<FullScreenPos/>} />` as a sibling of the `OwnerLayout` route (e.g. right after line 112, before `<Route path="/" element={<OwnerLayout/>}>`). Import `FullScreenPos`.
  - `SpotMapPage.jsx`: accept a `fullscreen` prop (default false). When **not** fullscreen, render a compact **"Full screen"** button (inline-SVG expand icon) in the header/top area → `navigate('/pos')`. When fullscreen, hide it (the control bar from Task 2 handles exit instead).
  - The exit-to-dashboard control lives in `FullScreenPos`'s corner bar (a "←"/Exit button → `navigate('/qsr-pos')`) — add the Exit button now (the fullscreen toggle is Task 2).
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(fast-pos): chrome-free /pos full-screen route + entry/exit`

---

### Task 2: Browser-fullscreen toggle

**Files:** Create `client/src/utils/fullscreen.js` (tiny helper); Modify `client/src/pages/owner/spotmap/FullScreenPos.jsx` (the control bar); Test `client/src/utils/__tests__/fullscreen.test.js`
**Interfaces — Consumes:** the Fullscreen API.

- [ ] **Step 1: Read** `FullScreenPos.jsx` (Task 1) — the corner control bar where the toggle goes.
- [ ] **Step 2: Write the failing test** — `fullscreen.js` helper: `enterFullscreen()` calls `document.documentElement.requestFullscreen` (mock it), `exitFullscreen()` calls `document.exitFullscreen` when `document.fullscreenElement` is set, `isFullscreen()` reflects `document.fullscreenElement`. (Vitest with mocked DOM fullscreen API.)
- [ ] **Step 3: Run** `cd client && npx vitest run src/utils/__tests__/fullscreen.test.js` — FAIL.
- [ ] **Step 4: Implement.**
  - `fullscreen.js`: `enterFullscreen()`, `exitFullscreen()`, `isFullscreen()`, and a small subscribe helper for the `fullscreenchange` event (handle vendor-prefixed absence gracefully — feature-detect, no-op if unsupported).
  - In `FullScreenPos` control bar: a **⛶ Fullscreen toggle** button next to Exit — tapping enters/exits browser fullscreen; track `isFullscreen` state via a `fullscreenchange` listener (so pressing Esc flips the icon back). Inline SVG (expand / compress), NO emoji. Do **not** auto-enter fullscreen on mount (let the cashier toggle).
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(fast-pos): browser-fullscreen toggle in full-screen POS`

---

### Task 3: Verification & no-regression
- [ ] **Step 1:** `cd client && npx vitest run src/pages/owner/spotmap/ src/utils/__tests__/fullscreen.test.js` — all pass.
- [ ] **Step 2:** `npm run build` — clean.
- [ ] **Step 3:** Confirm: the dashboard-embedded Fast POS (inside `OwnerLayout`) is **unchanged** (the `fullscreen` prop defaults false; the order flow — rail, offers, picker, cart, punch — works in both contexts); `/pos` renders the POS full-bleed with auth + restaurant; unauth → login redirect. No server change (`git diff --stat` client-only).
- [ ] **Step 4: Commit** — `test(fast-pos): verify full-screen POS mode`

---

## Self-Review notes (author)
- **Spec coverage:** §1 chrome-free route + `FullScreenPos` + entry/exit (T1) · §2 browser-fullscreen toggle (T2) · testing (T3). All mapped.
- **Risk = data-provisioning:** `FullScreenPos` must mirror `OwnerLayout`'s auth guard + `/restaurants/me` fetch + `RestaurantProvider` (T1 Step 1 reads it). If wrong, `useRestaurant()` returns null and the POS breaks — the test asserts `SpotMapPage` renders with the provided restaurant.
- **No-regression:** the `fullscreen` prop defaults false so the embedded POS is untouched; verified in T3.
- **Type consistency:** `FullScreenPos` (route component), `SpotMapPage` gains `fullscreen?: boolean`, helper `enterFullscreen/exitFullscreen/isFullscreen`. Route path `/pos`.

# Sidebar Navigation Shortcuts (customizable) — Design

**Date:** 2026-07-12
**Status:** Design (approved)

## Problem

Jumping between dashboard pages needs a mouse trip to the sidebar every time. Power users
want to keyboard-jump (e.g. Dashboard → Fast POS) and to set their own bindings.

## Goal & Non-Goals

**Goal:** `g`-then-letter "go to" chords for the main sidebar pages, per-user customizable,
discoverable, safe. Personal to each user, no backend.

**Non-goals:** no command palette (a later addition); no server sync (localStorage per
user); doesn't touch page-level shortcuts (e.g. Fast POS's 1–9/Tab).

## Behavior

- Press **`g`** then a letter (within ~1.5s) → navigate to that page. `Esc` cancels the
  pending chord.
- Press **`?`** → open the Shortcuts panel (view / edit / reset).
- Only fires for pages **actually in the user's sidebar** (role/plan/segment gated) — a
  chord for a hidden page is a no-op.
- **Ignored while typing** (input/textarea/select/contenteditable) and when a modifier
  (⌘/Ctrl/Alt) is held — so it never clashes with browser shortcuts or Fast POS's own
  number/Tab shortcuts.
- **Faint hint** (`G P`) next to each shortcut-enabled sidebar item.

## Default chords (by route)

`/dashboard→d` · `/orders→o` · `/kitchen→k` · `/menu→m` · `/cash-register→c` ·
`/inventory→i` · `/table-map→t` · `/reports→r` · Fast POS (`/take-order` **or** `/qsr-pos`
by segment) → `p`. Any sidebar route with no default has no chord until the user sets one.

## Customization

A **Shortcuts panel** lists every page in the user's sidebar with its current chord. Per row:
**Set** (captures the next letter/number keypress), **Clear**, and a global **Reset to
defaults**. A letter already used by another visible page is a **conflict** — flagged, not
saved. Custom bindings override defaults; a cleared default is stored as `''` (no chord).

**Persistence:** `localStorage` key `rb_shortcuts_{userId}` = `{ [route]: letter }` (only the
overrides). The effective map = defaults merged with overrides, then filtered to the user's
visible routes. Read fresh on each chord so edits apply immediately.

## Components / structure

- `utils/shortcuts.js` — pure store: `DEFAULT_CHORDS`, `loadCustom(userId)` /
  `saveCustom(userId, map)`, `effectiveLetter(route, custom)`, `buildKeyMap(routes, custom)`
  (→ `{ letter: route }`, first-come on conflict), `conflictFor(route, letter, routes, custom)`.
- `hooks/useGoToShortcuts.js` — window keydown listener: g-chord state machine, typing/modifier
  guards, `?` → onHelp; navigates via react-router. Reads custom fresh per chord.
- `components/owner/ShortcutsPanel.jsx` — the overlay (list, capture-to-set, clear, reset,
  conflict warning).
- `OwnerLayout.jsx` — computes the effective visible nav list once (already does role/plan/
  segment filtering), memoizes it, passes it to the hook + panel; renders the `G x` hint next
  to each item; owns the panel open state; wires `?`.

## Testing
- `shortcuts.js`: `effectiveLetter` (default / override / cleared), `buildKeyMap` (skips
  hidden routes, first-come conflict), `conflictFor` (detects a clash, ignores self).
- `useGoToShortcuts`: `g`+letter navigates to the mapped route; ignores the chord while an
  input is focused and when a modifier is held; `?` calls onHelp; unknown second key no-ops.
- `ShortcutsPanel`: renders a row per page with its chord; capturing a free key saves it;
  capturing a taken key warns and doesn't save; Clear removes; Reset restores defaults.

## Rollout
Additive, client-only. No backend/env change. Inline-SVG icons only (no emoji).

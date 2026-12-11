# Today's Prep Sheet — Redesign

**Date:** 2026-07-12
**Status:** Design (approved)

## Problem

`PrepToday.jsx` (+ `PrepSlotCard.jsx`) renders the brain's prep predictor as a plain,
sparse list. It uses emoji-ish confidence glyphs (`●◐○`) — which read as noise and
violate the repo rule (real icons, never emoji) — has no totals, no units, no kitchen
affordances, and uses jargon ("buffer", "confidence") a line cook wouldn't parse. Goal:
**maximum useful detail, understandable by a layman at a glance.**

## Goal & Non-Goals

**Goal:** A rich, plain-language, kitchen-ready prep sheet a non-technical person
understands instantly — every number labelled with what it means and why.

**Non-goals:** No backend change (uses existing `GET /brain/prep-today`). No new brain
fields. No server persistence of "prepped" state (client/localStorage only).

## Data (unchanged)

`GET /restaurants/:rid/brain/prep-today` →
- `weekday` (e.g. "Saturday"), `summary: { data_weeks, buffer_pct }`
- `predictions: { Breakfast|Lunch|Evening|Dinner|"Late Night": [ item ] }`
- item: `{ id, name, predicted_qty, avg_qty, confidence: 'high'|'medium'|'low' }`

## Design

### Header (self-explaining)
- `Today's Prep Sheet` · the weekday.
- Plain subtitle: *"How much to make today — based on your last N {weekday}s. We added
  {buffer}% extra so you don't run out."*
- **Print / Save PDF** button (window.print with a print stylesheet).

### Summary strip — 3 plain tiles
- **Total to make** (Σ predicted_qty across all slots) · **Busiest time** (slot with the
  largest Σ) · **Top dish** (highest single predicted_qty, with its name).

### "What the dots mean" legend — real inline SVG, plain words
- Filled green circle → **Very sure** ("seen this many times")
- Half amber circle → **Likely** ("seen a few times")
- Empty gray ring → **Rough guess** ("not much history yet")
All three confidence marks are inline `<svg>` (a filled disc / half-filled disc / ring),
never characters.

### Meal-period sections
Each active slot renders a section:
- Header row: slot name · *N items* · **section total** ("make 24") · a **prepped M/N**
  progress pill that fills as items are checked.
- Item rows (rich, scannable, unambiguous):
  - **Checkbox** to mark prepped → row dims + name strikes through; updates the section
    progress and grand total-remaining.
  - **Big item name.**
  - **"Make {predicted_qty}"** as a large number, with a **clear unit label** so "5" is
    obviously *5 of this dish to prepare* — e.g. `5` + `servings of Americano` (drinks →
    "servings/cups", food → "plates"; pick a generic word — "servings" — that reads fine
    for both, prefixed by the item name so it's concrete).
  - Plain explanation line: *"You usually sell about {avg_qty} on a {weekday} — make
    {predicted_qty} (a little extra so you don't run out)."*
  - **Demand bar**: a thin bar whose width = predicted_qty ÷ (max predicted_qty in the
    whole sheet), so relative volume is visible at a glance.
  - Confidence: the SVG mark + its plain word ("Very sure" / "Likely" / "Rough guess").

### States
- **Loading:** skeletons (keep existing shimmer).
- **Brain offline:** plain message (keep existing).
- **No/low history:** friendly plain-word empty state ("Not enough order history yet —
  check back after a few more busy days.").

### "Prepped" persistence
- Checked item ids stored in `localStorage` under `prep_done_{restaurantId}_{yyyy-mm-dd}`,
  so ticks survive refresh and reset next day. Pure client state; never sent to the server.

### Print
- A print stylesheet: hide the top nav/alerts and the checkboxes' interactivity, keep the
  sheet clean (item names + quantities + section totals) on white — a real printable sheet.

## Components (structure)
- `PrepToday.jsx` — page: fetch, header, summary strip, legend, maps sections, print,
  localStorage prepped-state, empty/error/loading. (Grows moderately; still one focused
  page — acceptable.)
- `PrepSlotCard.jsx` — one meal-period section: header (count/total/progress) + item rows.
  Receives items, the sheet-wide `maxQty` (for demand bars), weekday, and the
  prepped-set + toggle callback. Rewritten from the current thin version.
- Small pure helpers (in PrepToday): `sheetTotals(predictions)`, `busiestSlot`,
  `topDish`, `maxQty` — unit-testable without rendering.

## Testing
- Unit: the pure summary helpers (total, busiest slot, top dish, maxQty) from a sample
  predictions payload.
- Component (vitest + RTL): renders sections with plain-language quantity + explanation;
  confidence marks are SVG (not `●◐○`); checking an item updates the section progress and
  dims the row; the summary tiles show correct total/busiest/top.

## Rollout
Pure frontend, additive. No API/schema/env change. No emoji anywhere (inline SVG only).

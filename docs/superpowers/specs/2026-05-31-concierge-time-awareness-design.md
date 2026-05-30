# Restaurant Finder — Concierge Time Awareness — Design

**Date:** 2026-05-31 · **Status:** approved (brainstorm) → writing-plans next
**Builds on:** `docs/superpowers/specs/2026-05-31-concierge-v2-design.md` (Concierge v2)

## Goal

Make the concierge aware of the **current time** so it feels alive: it greets and
reasons in a time-appropriate way (3 AM → "most kitchens are shut, but…"; lunch →
"perfect timing"), and prefers places **open right now** when the hour or the
diner's wording calls for it. Location it already uses; this adds the clock.

## Behaviour

- **Knows the time.** Every concierge turn is told the current **Mumbai time**
  (e.g. "Saturday 3:14 AM"). This is the right anchor: every restaurant's hours
  are in IST and the engine's open-now check already runs on `datetime.now(IST)`,
  so server-computed IST is always correct and needs nothing from the client.
- **Time-appropriate tone.** It acknowledges the hour naturally — late night,
  meal-times, etc. — woven into its normal one-line replies, not as a canned
  preamble.
- **Open-now, model-decided.** It filters to currently-open places only when it
  makes sense — late/odd hours, or the diner implies "now / tonight". At 6 PM it
  may still suggest a place that opens at 7 if it's the best fit (and say so). It
  triggers the filter via an `open_now` flag on its search tool, which maps to the
  engine's existing live-hours filter (`StructuredQuery.must_be_open_now` →
  `is_open_at`). It never hard-blocks good options purely because of the clock.
- **Location, acknowledged.** It already picks near the diner; with the clock in
  hand it can phrase both ("a late-night spot near you in Bandra").

## Architecture

Small, additive — no engine changes, reuses the existing open-now machinery.

### Backend (`sling-agentic-module/src/services/finder/`)

- **`concierge.py`**
  - New pure helper `mumbai_now_line(now: datetime) -> str` that formats a
    datetime into the system-message text (e.g. "Current time in Mumbai: Saturday
    3:14 AM (late night — most places are closed)."). Takes `now` as an argument
    so it's deterministic to test; the caller passes `datetime.now(IST)` (import
    `IST` from `services/finder/open_hours.py`).
  - `run_concierge` injects that line as a `SystemMessage` (alongside the existing
    location / lastPick system messages).
  - A short clause added to `_SYS`: factor the current Mumbai time into tone, and
    pass `open_now=true` to `find_restaurants` when the hour/intent calls for it.
  - The `find_restaurants` tool stub (`_lc_find`) gains `open_now: bool = False`;
    the loop passes `open_now=args.get("open_now")` through.
- **`concierge_tools.py`**
  - `find_restaurants(..., open_now: bool = False)` — when `open_now` is true,
    append `" open now"` to the raw query so the existing parser sets
    `must_be_open_now=True` (which the orchestrator already filters on via
    `is_open_at`). No new engine plumbing.

### Frontend

None. Time is server-side; location already flows.

## Data flow

diner message → `run_concierge` builds messages incl. a `mumbai_now_line` system
message → model factors time into tone + decides `open_now` → `find_restaurants`
appends "open now" when set → `recommend()` parser sets `must_be_open_now` →
engine filters with live IST hours → card/reply reflect what's actually open.

## Error handling & degradation

- `mumbai_now_line` is pure string formatting — no failure path. If `IST` import
  changed, fall back to `timezone.utc` offset +5:30 is NOT needed; `IST` exists in
  `open_hours.py`.
- `open_now` omitted/false → behaves exactly as today (no filter).
- If open-now filtering yields nothing, the engine's existing relaxation/no-match
  path applies; the concierge tells the diner most places are shut (tone).
- All Concierge v2 guards stay (location-required, dedup, plain-text Q&A, chips,
  history cap).

## Testing

- **Unit (pytest):** `mumbai_now_line` for a late-night time (3:14 AM → contains
  the time + a "late" cue), a lunch time, and an evening time (deterministic, fixed
  `datetime`); `find_restaurants(open_now=True)` appends "open now" to the raw
  query (mock `recommend`, assert `RecommendRequest.rawQuery`); `open_now=False`
  does not.
- **Manual E2E:** "anywhere open right now in bandra" → engine returns open
  places; a normal query at a normal hour is unchanged.

## Non-goals

- No client-supplied time (server IST is the truth for Mumbai hours).
- No engine changes — reuse `must_be_open_now` / `is_open_at`.
- No countdown/"closes in 20 min" UI (could be a later card enhancement).
- No per-user timezone handling (Mumbai-only app).

## Risks / mitigations

- **Parser not catching appended "open now"** — the rules parser
  (`_rules_must_be_open_now`) already recognises "open now"; validate in the test
  step that the flag round-trips. If the LLM parser drops it, the rules path still
  sets it (parse runs both).
- **Model over-filtering at normal hours** — model-decided + prompt guidance keeps
  open-now to late/odd hours or explicit "now"; validated by the E2E (a 6 PM query
  shouldn't force open-only).

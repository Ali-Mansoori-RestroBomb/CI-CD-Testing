# Finder Concierge — Conversational Narrowing (Plan 6 design)

**Date:** 2026-06-09 · **Branch:** feat/finder-ranking-v2 · **Status:** design (awaiting confirmation)

## Goal
Keep the concierge a warm, chatty guide — but make it reliably *narrow a vague ask with engine-generated chips, then suggest the best restaurant.* No more "the LLM chatted instead of recommending."

## Confirmed product behavior (user)
- **Stays conversational** — chit-chat ("hi", "what's good?", "thanks") keeps the LLM's voice.
- **Narrow till confident** — one short question per turn with chips (area? → vibe? → …), accumulating each answer, usually 1–3 taps; skip straight to a pick if the user gives enough up front; never interrogate.
- **Engine-generated chips** — deterministic, catalog-valid (chips always lead to real results); the LLM only phrases.

## The core idea: engine decides the *turn*, LLM gives it a *voice*
Today the LLM decides everything (chat / ask / search) and picks its own chips → non-deterministic (sometimes no card, sometimes off-catalog chips). We invert control while keeping warmth:

```
each turn:
  1. PARSE + ACCUMULATE intent   (new message merged into the running session intent)
  2. ENGINE picks the MODE       (deterministic — generalizes the landmark guard)
        CHAT     → no intent yet / pure small talk
        CLARIFY  → intent partial; ask the single most-valuable missing axis + engine chips
        ANSWER   → enough known (where + what); run the search → card + refine chips
        RECOVER  → search came back empty → nearest alt + recover chips
  3. ENGINE emits the chips (+ card for ANSWER)  — deterministic, catalog-valid
  4. LLM writes ONE warm sentence for that mode  — the conversational wrapper
```
The engine owns flow + chips + the card; the LLM owns the *sentence*. One cheap LLM call per turn (phrasing only) → reliable AND warm.

## Mode decision (deterministic)
Known axes after accumulation: **location** (area OR lat/lng), **intent** (a food signal — cuisine/dish/category — OR a vibe signal — occasion/mood/activity), **budget** (optional), **dietary** (from the Plate profile, optional).

- **No location AND no coords** → CLARIFY **area** (most valuable — can't search without it).
- **Location known, no intent** → CLARIFY **vibe/what** (occasion or craving).
- **Location + intent known** → **ANSWER** (search). Budget stays optional → surfaced as a post-pick refine chip.
- **Pure greeting / meta / thanks with zero intent** → **CHAT** (+ starter chips).
- **ANSWER returns no_match** → **RECOVER** (nearest alt + one narrowing/relax chip).
- **Hard cap:** at most ~2 clarify turns before forcing an ANSWER with what's known (never interrogate).

## Engine chips per axis (catalog-valid)
- **area** → a few high-coverage Mumbai areas (by catalog density) + **"near me"**. Catalog-backed.
- **vibe/what** → occasion chips mapping to real tokens: `[date night] [with friends] [family] [quick bite] [drinks]` (→ occasion=date/friends/family/solo/drinks).
- **cuisine** (when the user is clearly food-led but cuisine-vague) → top cuisines that actually exist in the chosen area (a cheap distinct query). Catalog-backed.
- **budget** (post-pick refine) → `[under ₹500] [₹500–1500] [fine dining]`.
- **starter** (CHAT) → `[what are you craving?] [near me] [surprise me]`.
Every chip's *value* is a phrase the parser already understands, so a tap → a clean accumulating follow-up (we keep Plan-4/the concierge-fix: short message + session merge → inherits prior axes).

## Accumulated intent (the key new state)
Today only `recommend()` writes the session (after a search), so CLARIFY turns wouldn't accumulate. Plan 6 **persists the accumulated intent every turn** (CHAT/CLARIFY included) to `finder_sessions`, so "Bandra" (turn 1) + "date" (turn 2) compound into "date night in Bandra" at ANSWER. Reuses `session.merge_with_previous` + the follow-up signals (incl. cozier/livelier from the concierge-fix).

## Dietary in-chat (finishes Plan C3)
The PWA already stores the Plate (`finder_plate`). Plan 6 injects `dietary`/`avoidAllergens` into the concierge request and merges them into the accumulated intent, so the in-chat search honors veg/Jain/allergens (the recommend()-level merge already exists from C3 — wire it through the concierge request).

## What we reuse (low risk)
- **SSE chips pipeline** (`chips` event ↔ PWA `ChipRow` tap → sends value) — already bidirectional.
- **Landmark guard** (`plan_landmark_turn`) — the exact deterministic pre-LLM clarify pattern; Plan 6 generalizes it into `plan_concierge_turn`.
- **`find_restaurants` → `recommend()` → card** — the search + card already work; ANSWER calls it.
- **`session.py` merge/follow-up/persistence** — extended to persist every turn.
- **PWA** — `ChipRow`, `ConciergeCard`, `RefineDeck`, `useConciergeStream` mostly unchanged; chip taps already accumulate.

## What's greenfield (the build)
1. `concierge_planner.py` — `plan_concierge_turn(message, history, context, session_intent) → {mode, intent, ask_axis?, chips, card?}`. Deterministic. Pure-ish (the search + session reads are async).
2. Mode/missing-axes/confidence rules + the hard clarify cap.
3. Engine chip generators (area/vibe/cuisine/budget/starter), cuisine/area catalog-backed.
4. `run_concierge` rework: planner first → emit chips/card → ONE constrained LLM phrasing call (warm sentence for the chosen mode) → persist intent. The LLM is constrained ("ask about {axis}" / "recommend {pick}" / "chit-chat") — it cannot invent restaurants or skip the card.
5. Persist accumulated intent every turn.
6. Concierge dietary injection (request field → intent).

## Risks / mitigations
- **Feels robotic** → the LLM still writes every sentence (warm voice); only the *flow + chips + card* are deterministic. CHAT mode is free-chat.
- **Over-asking** → hard cap ~2 clarify turns; skip to ANSWER when enough is known up front.
- **Empty chips** → chips are catalog-valid (area/cuisine from real density) or fixed-universal (vibe/budget).
- **Regression to today's behavior** → behind a concierge-side flag if needed; the planner falls back to the existing LLM loop on any engine error (degrade-not-down, like the cost guard).

## Out of scope (later)
- Crowd/`popularTimes`-aware chips; multi-area "crawl" routing; voice; the deep soft-attr data (pet/wifi) that's enrichment-thin.

## Testing
- Unit: mode decision + missing-axes + chip generators (deterministic, pure) — TDD.
- Live: the canonical flow ("where should I eat?" → area chip → vibe chip → card), skip-ahead ("romantic dinner in Bandra" → straight to card), chit-chat ("hi"), dietary ("jain, near me" → veg/Jain pick), no-match recover. Plus: the chips always lead to a real result.

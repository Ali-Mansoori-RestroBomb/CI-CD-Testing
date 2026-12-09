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

## Tiered results + transparent rotation (refined per user)
The ANSWER is not a single pick — it's a **band of 5**, drawn from a **tiered ranking**, and re-asking walks the tiers *transparently* so the user always knows where a suggestion sits. This spreads footfall across many restaurants without sacrificing quality.

- **Ranking emits a HERO TIER of ~6–7 co-equal places** (not one #1). The ranker should *deliberately* group the genuinely-top options into a near-equal hero tier so any of them is hero-worthy — then follow-up tiers down to the **top 30**, bucketed in bands of 5: `1–5 · 6–10 · 11–15 · 16–20 · 21–25 · 26–30`.
- **The ANSWER shows the best 5** — a rotated hero (chosen from the 6–7 hero tier by session-turn + device + day) + the next 4.
- **"More / different" walks the bands** through the top 30, and the copy is **transparent about the tier**: "here are our top 5" → "a few more from our top 10" → "…our top 15" … up to 30. The user always knows a deeper pick is ranked ~N of 30 — never a silent downgrade.
- **Quality-first rotation** (user choice): the hero rotates only within the co-equal hero tier; bands below are genuinely lower-ranked but surfaced *with their rank label*, so it's honest. Exposure-fair rotation (via the analytics moat) is a clean follow-on.
- **No standalone top-20 list** (user dropped it) — "best 5 + transparent band rotation" replaces it.

This extends Plan 4: the diversity band becomes the **hero tier (6–7)**, MMR still varies facets within the shown 5, and the gem rotation folds in. Implemented in `ranking/assemble.py` (tier construction) + the concierge ANSWER (band walk + labels) + the PWA (5 cards + tier label + "more").

## Robust location resolution (typed OR tapped — per user)
A chip is only a shortcut: **typing a location must resolve identically.** One `resolve_location(text, coords)` the planner calls in both cases:
1. exact area → 2. **sub-area / locality** → parent area + finer geo (needs a richer Mumbai locality gazetteer — the main build) → 3. landmark / mall / station → coords (reuse the landmark gazetteer) → 4. **fuzzy** match for typos → 5. still ambiguous → **disambiguate** with "did you mean [X] [Y]?" chips; unknown → gentle re-ask (or "near me" if coords exist).
So a typed "lokhandwala" / "BKC" / "andehri" (typo) / "near phoenix" all land somewhere real, and we only re-ask when genuinely ambiguous.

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

## Bundled bug fix — Enter sends the message, not the first suggestion
The concierge composer shows a place-autocomplete panel (`SearchSuggestions`, fed by `/finder/search`) as you type. Today `ConciergeRoute.submit()` (the Enter / send handler) runs `isLikelyNameLookup(input, suggestions[0])` and, if it fires, **navigates to the first suggested place instead of sending your typed message** — wrong when you're typing a discovery query. **Fix:** Enter / send ALWAYS calls `sendMessage(text)`; opening a suggested place happens ONLY via a direct tap on a suggestion (`pickSuggestion`). Remove the auto-deep-dive from `submit()`; keep it on the suggestion-row click. (Small, isolated PWA fix — un-flagged.)

## Out of scope (later)
- Crowd/`popularTimes`-aware chips; multi-area "crawl" routing; voice; the deep soft-attr data (pet/wifi) that's enrichment-thin.

## Testing
- Unit: mode decision + missing-axes + chip generators (deterministic, pure) — TDD.
- Live: the canonical flow ("where should I eat?" → area chip → vibe chip → card), skip-ahead ("romantic dinner in Bandra" → straight to card), chit-chat ("hi"), dietary ("jain, near me" → veg/Jain pick), no-match recover. Plus: the chips always lead to a real result.

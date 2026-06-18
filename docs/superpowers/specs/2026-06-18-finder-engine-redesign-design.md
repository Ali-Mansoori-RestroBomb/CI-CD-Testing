# RestroFinder — Concierge Engine Redesign — Design

**Date:** 2026-06-18
**Status:** Approved (design), ready for implementation plan
**Owner:** Finder concierge / ranking
**Backup of the engine being replaced:** git tag `finder-algo-backup-2026-06-18` / branch `backup/finder-algo-pre-redesign` (commit `8f75ad4b`).

## Why we are rebuilding

The current concierge is a stack of reactive patches over keyword heuristics and
two competing retrieval paths. A single live-test session surfaced a chain of
bugs that are all symptoms of the same root causes:

- **Hardcoded keyword routing** decided what a turn meant — `decide_turn`,
  `is_followup`, `is_more`, `plan_landmark_turn`, an on-message area resolver, and
  a hand-written cuisine word-map. Each was individually wrong for some phrasing:
  "widen the search" → *"Which beach?"*; "any more places?" → *"What's the vibe?"*;
  "near me" → a bogus area named "near"; "salads and bowls" → a cake shop.
- **Area-string filtering** competed with geo. A user in Mira Bhayandar got a
  result in **Wadala (~25km)** while a matching spot sat **2.2km away** — because
  that nearby spot is mis-tagged `area:"Thane"` and got filtered out, and the
  area-less path didn't rank nearest-first.
- **Flag soup** (`FINDER_CONCIERGE_V2/V3`, `FINDER_RANKING_V2/V3`, …) meant local
  and prod behaved differently — "works sometimes."
- **Same places repeat** — popular high-volume spots dominate every ask, despite
  a ~31k catalog.

We are not patching further. We replace the engine with **one clean version**.

## What Finder is (the product this serves)

A discovery app where people **chat** to find places — by mood, budget, cuisine,
ambience — *or* ask directly about a place ("what to order at X", "what are people
saying", "best seller"). The **chat concierge is the product**: it must hold full
context turn after turn and understand anything, in **Hinglish or English**.

Every search has a **location frame**:
- **HERE** — "I'm here, what's nearby" → the user's GPS; starts at ~0m and widens.
- **THERE** — anchored on a **named place**, which is either an **area**
  ("in Bandra", "Lower Parel") or a **landmark** ("near Juhu beach", "near
  Infinity Mall", "near Andheri station", "near Gateway") → that place's
  coordinates; search around there. Covers both "I'm *near* this landmark right
  now" and "I'm *planning to go* there".
- **UNSPECIFIED** — just a craving/mood, no place named → defaults to **HERE**.

## Core principles (non-negotiable)

1. **Everything is geo.** A search has an **anchor** (coordinates) + a **radius
   behavior**. "Here" = GPS; "there" = resolve the named place to coordinates.
   **Area tags are display-only — never a filter.** (Kills the Wadala /
   mis-tagged-Thane class of bug.)
2. **LLM-first, zero hardcoding — for understanding *and* turn-routing.** One LLM
   brain reads the full conversation + current search state and decides what the
   turn means and what the intent is. No keyword heuristics anywhere.
3. **Deterministic geo + relevance underneath.** The LLM understands; ranking is
   deterministic: relevance is a *gate* (must genuinely match), then nearest-first
   blended with quality/fit, with freshness/variety. Predictable, testable, cheap.
4. **One version. No flags, no v2/v3.** A single path. The new engine *replaces*
   the old; rollback is the backup branch / `git revert`, not a runtime flag.
5. **Never vague, never far.** Only genuinely relevant places are shown; when
   nothing relevant is in the belt, the engine says so and offers to widen — it
   never passes off an off-category or far place as the answer.
6. **Fresh every time.** With a huge catalog, repeated asks surface **new**
   places; the same popular spots do not dominate.

## Architecture — the pipeline

```
chat turn  (new message + COMPACT search state + GPS + taste memory)
  │
  ▼ ① UNDERSTAND-TURN     LLM, context-full  → TurnUnderstanding
  ▼ ② RESOLVE-LOCATION    deterministic      → SearchAnchor (coords + radius)
  ▼ ③ RETRIEVE            deterministic geo  → candidates (nearest-first)
  ▼ ④ RANK                deterministic      → ranked relevant slate | no-match
  ▼ ⑤ VOICE+CHIPS         LLM                → answer + cards + chips
  │
  └─ update taste memory · save search state (accumulated intent + anchor + shown)
```

`place_question` turns **bypass ②–④**: resolve the named venue and go straight to
⑤ to answer about it.

Two LLM calls per turn (① understand, ⑤ voice); everything between is
deterministic. Model: `gpt-4o-mini` default (escalate to `gpt-4o` only if a real
query disappoints — results over cost). Understanding is cached by
`(normalized message + compact context signature)`; ranking is never cached
across location/session.

---

## Unit ① — Understand-Turn (`engine/understand.py`)

One LLM call that owns **understanding + turn-routing + language**. Replaces the
rules parser, the LLM parser, `decide_turn`, `is_followup`, `is_more`,
`merge_with_previous`, `plan_landmark_turn`, and the on-message area resolver.

**Input — compact and bounded, NOT the raw transcript:** the new message · the
saved **search state** (accumulated intent + anchor + shown-count) · a short gist
of the last ~2 turns · GPS presence · a compact slice of taste memory. The
distilled state carries the conversation, so the brain's input stays **roughly
flat in size no matter how long the chat runs** — tokens don't balloon. (Repeated
turns are cached.) This is *why* continuous context is cheap: we pass distilled
state, not history.

**Output (`TurnUnderstanding`, strict JSON):**
- `turn_type` — `new_search | refine | more | widen | place_question | chit_chat`.
- `intent` — accumulated search intent:
  - `categories` — cuisine/dish/category mapped to the catalog's **real** food
    categories (grounded — same data-derived grounding list the resolver uses).
  - `mood`, `ambience`, `occasion`, `group_size`.
  - `budget_lean` (value/mid/premium) and `budget_max_inr` (only if explicit).
  - `dietary` — **explicit only** (veg/jain/vegan/non-veg/eggless/halal); never
    inferred from "healthy"/"salad".
  - On `refine`/`more`/`widen`, intent is the **prior intent merged** with this
    turn's delta (the LLM does the merge, because it sees the whole conversation).
- `location` — `{ mode: here | there | unspecified, place_name?, place_kind? }`
  where `place_name` is an **area or a landmark** (beach/mall/station/monument)
  and `place_kind ∈ {area, landmark, landmark_category}`. `landmark_category`
  ("a beach", "a mall" — no specific one) signals ② to disambiguate via a brain
  clarify.
- `place_query` — for `place_question`: `{ name, sub_question }` where
  `sub_question ∈ {what_to_order, reviews, best_seller, timings, general}`.
- `language` — BCP-ish hint (`en`, `hi-en` Hinglish, …) so ⑤ mirrors it.

**Grounding & safety:** the prompt carries the catalog's canonical food-category
list so `categories` always connect to real places; the model may also output a
standard cuisine name not listed. Output validated/coerced (lists are lists);
on any failure the turn degrades to a minimal rules parse (so the engine never
hard-fails), logged.

**What this deletes:** every keyword router. Continuous chat is real because the
brain sees the whole conversation every turn.

---

## Unit ② — Resolve-Location (`engine/location.py`)

Turns the location frame into **coordinates + radius behavior**. No area strings.

**Input:** `TurnUnderstanding.location` + user GPS.
**Output (`SearchAnchor`):** `{ lat, lng, mode: here | there, start_radius_km,
max_radius_km }`.

- **HERE / UNSPECIFIED** → anchor = GPS. `start_radius_km` small (e.g. 1.5),
  `max_radius_km` = belt cap (e.g. 7).
- **THERE** (`place_name` = an **area** *or* a **landmark**) → resolve to
  coordinates:
  1. a gazetteer of known **areas + landmarks** (reuse the existing `locations` /
     `landmarks` data — beaches, malls, stations, monuments, neighbourhoods) →
     its coords;
  2. fallback: **catalog centroid** — the median `geo.coordinates` of places
     loosely matching the name (data-derived, computed once + cached; no hand
     map). "Planning to go there" allows a wider `max_radius_km`.
  For a landmark anchor, search a **tight** radius around the landmark coords
  (you want what's *at* the beach/mall, not 7km away). When the user names a bare
  **category** ("near a beach", "near a mall") rather than a specific one, the
  **brain (①)** asks *which one* — offering the nearest of that category — instead
  of a keyword matcher silently guessing. (This is the landmark-awareness that
  exists today, rebuilt as: brain authors the clarify · ② resolves the chosen
  landmark to coords.)
- **Location off (no GPS) and no place named** → the engine never guesses a wrong
  city. The **brain (①) asks** "which area are you in / want to search?" with
  quick area chips; the user's answer becomes a THERE anchor. A coarse city-wide
  anchor (Mumbai centroid) is only a last-resort fallback, and the voice labels it
  honestly as "city-wide", never "near you".

`mode` and the radii feed ③'s progressive expansion.

---

## Unit ③ — Retrieve (`engine/retrieve.py`)

Pull candidates **by true distance from the anchor, nearest-first**, applying only
**hard constraints** — `dietary` (explicit), open-now (if asked), `budget_max_inr`
(if given). **No area filter.**

- Uses a MongoDB **2dsphere index** on `geo` with `$geoNear`/`$near` so
  "nearest-first" is native (not a 100-row natural-order fetch). *(Plan: ensure
  the index exists; it is the one schema/infra change.)*
- **Strictly nearest-first, from 0m.** Ordering always begins at the **absolute
  closest** place (candidate #1 is the nearest, 0m outward) and walks outward —
  `$near` guarantees this. The "radius" is only *how far we've looked so far*.
- **Progressive gate ("0m → increase the gate"):** look out to `start_radius_km`;
  ④ gates for relevance; if too few *relevant* matches are that close, widen the
  look-distance (×2 steps) and re-pull, up to `max_radius_km`. So the **nearest
  relevant** place always wins — Heena's at 1.3km leads because nothing health-food
  is closer, not because of a fixed first window.
- Returns candidates with their `distance_km`, nearest-first, plus the radius
  actually used.

---

## Unit ④ — Rank (`engine/rank.py`)

Deterministic. Produces the final slate or an honest no-match.

1. **Relevance GATE.** Each candidate must genuinely match the intent's
   `categories`/dish — a grounded match against its `cuisines` / signature dishes
   / name. Non-matches are dropped (a bar scores 0 for "health food"). When the
   intent is a vague mood with no category, the gate is "is this a real eatery"
   (everything food passes) and variety/quality drives selection.
2. **Score the relevant.** `score = proximity + quality + fit`:
   - **proximity** — nearer is better (the dominant term for HERE).
   - **quality** — rating, weighted to favor genuine quality over raw
     review-*volume* (so gems aren't buried by famous high-traffic spots).
   - **fit** — match to mood / ambience / budget lean / occasion.
3. **Freshness & variety — by walking the ranked list, never by randomness.**
   - **Exclude-shown is the engine of variety.** We persist every place surfaced
     to *this device* (across asks *and* sessions, with a recency window). Every
     ask **excludes what's already been seen**, so the diner keeps getting the
     **next-best UNSEEN places in true ranking order**. The more they chat, the
     further down the ranked catalog they walk — always different, always by
     ranking. This is the "shuffle as the chat goes": first ask → the genuinely
     best nearest match; "more"/later asks → keep stepping down the ranked list,
     never repeating; over days, the growing seen-history keeps surfacing new
     corners of the huge catalog.
   - **Diverse slate** — within a *single* answer, the set spans variety (cuisine
     / area / price / vibe), not five near-identical spots (MMR-style selection).
   - **No time-based rotation / no lottery.** There is NO day-seed that would fix
     the same leader all day. The only tie-break is for *exactly-equal* scores: a
     stable, deterministic per-device order — it merely orders genuine ties and
     never pins "the same place all day."
   - Variety only ever reorders **genuinely relevant** places — never off-category.
4. **Honest edges.** Zero relevant in the current radius → tell ③ to expand. Zero
   relevant at `max_radius_km` → **no-match**: say so, offer to widen beyond the
   belt (THERE-style, larger radius) or pivot. **Never** return a far/off-category
   pick as "the answer."

Output: `{ pick, alternatives[], radius_used, exhausted: bool }` or
`{ no_match: true, reason }`.

---

## Unit ⑤ — Voice + Chips (`engine/voice.py`)

One LLM call rendering the turn.

**Input:** the ranked slate (or no-match) · intent · `language` · taste memory ·
the recent-turns gist (so the reply reacts to what was just said).
**Output:**
- **Voiced answer — a two-way friend, not a search box.** Warm, opinionated
  food-friend who **reacts, asks back, banters, and remembers you** — a real
  conversation, not answer-and-stop. **Grounded to the real facts** of the pick
  (name, area, rating, signature dishes, distance), **mirrors the user's
  language** (Hinglish/English), references memory naturally ("knowing you —
  usually veg, around Mahavir Nagar") when it lands.
- **Cards** — pick + alternatives (public shape).
- **Smart contextual chips** — the easy next taps, chosen for *this* context:
  after a pick → "more like this · cheaper · open now · a bit further · show
  menu"; on no-match → "widen · something else"; vague mood → narrowing nudges.
  **LLM-suggested, context-aware, never a hardcoded list.**

For `place_question`: ⑤ answers the `sub_question` grounded in the resolved
venue's data (menu/dishes, review themes, best-seller, hours), with chips like
"directions · call · similar places".

**Streams word-by-word, fast** — like ChatGPT: tokens print as they generate
(first words in a few hundred ms), then the card, then the chips. The
conversational, streamed feel is core to "it's a friend I'm talking to".

---

## Continuous state & memory

- **Search state** (`engine/state.py`, MongoDB per `sessionId`+`deviceId`): the
  accumulated `intent`, the current `anchor`, and the `shown_slugs` list. Written
  after every turn; read at the top of every turn and handed to ① so the brain
  has the *whole* picture. This makes `refine`/`more`/`widen` real continuations
  and powers exclude-shown.
- **Taste memory** — the existing per-device taste profile (already built):
  updated each turn (silent), fed to ① (intent defaults) and ⑤ (recognition).
  Unchanged by this redesign; it plugs into the new pipeline.

## Data flow (concrete example)

```
"salads and bowls near me"  (GPS = Mira Bhayandar, fresh session)
 ① → turn_type=new_search · intent.categories=[health food, salad] · location=here
 ② → anchor = GPS coords · look-out start 1.5km · max 7km
 ③ → food places nearest-first FROM 0m outward (hard filters: none)
 ④ → gate to health-food matches → Heena's (1.3km, the nearest match) leads;
       bar scores 0 (dropped). nothing health-food closer than 1.3km → that wins
 ⑤ → "Heena's Home Cooking, 1.3km — proper protein bowls…" + chips
 state: shown=[heenas,…]

"any more places?"
 ① → turn_type=more · intent unchanged · location=here (state-aware)
 ③④ → next nearest health-food matches, EXCLUDING shown → Pro Diet / NUTRIHEALTH
 ⑤ → fresh picks, never repeats Heena's

"what about Bandra?"
 ① → turn_type=refine · location=there place_name=Bandra · intent unchanged
 ② → anchor = Bandra coords · search there
 ③④⑤ → health-food in Bandra, nearest-first
```

## Error handling

- ① LLM failure → minimal rules parse (engine never hard-fails); logged.
- ② name unresolved → fall back to HERE (GPS) or ask via the brain; never a bogus
  area filter.
- ③ geo/index issue → fall back to a bounding-box scan; never area-string filter.
- ④ no relevant → honest no-match + widen offer; never a far/off-category pick.
- ⑤ voice stream failure → a short grounded fallback line + the card still shows.
- Memory/state failures are best-effort — they degrade the turn, never break it.

## Testing

- **①** turn_type + intent + location correct across: vague mood, Hinglish
  ("sasta aas-paas", "kuch chatpata"), follow-ups ("any more places?", "widen",
  "cheaper", "what about Bandra?"), place questions ("what to order at X"); LLM
  failure → rules fallback; output shape coerced.
- **②** here→GPS; there→coords for an **area** ("Bandra") *and* a **landmark**
  ("near Juhu beach", "near Andheri station") via gazetteer + centroid fallback;
  landmark anchor uses a tight radius; bare **category** ("a beach") → brain
  disambiguates; unspecified→here; **no GPS + no place → brain asks for an area**
  (never a silent wrong-city result); city-wide fallback is labelled "city-wide".
- **③** nearest-first ordering; progressive radius expands only when relevant set
  is thin; hard constraints applied; **no area filter** ever.
- **④** relevance gate drops off-category (bar=0 for health); nearest-relevant
  leads; **exclude-shown** walks down the ranked list across asks so results never
  repeat (the freshness driver); diversity spans a single slate; tie-break is
  deterministic per-device (no day-seed, no "same place all day"); honest no-match
  at the cap.
- **⑤** grounded answer (no invented facts), mirrors language, chips are
  context-appropriate; place_question answers the sub-question.
- **End-to-end acceptance** (the bugs that triggered this): "salads and bowls near
  me" @ Mira Bhayandar → nearest health spot, never the bar or Wadala; "any more
  places?" → fresh, no repeats; "widen" → re-runs wider; nothing relevant → honest
  offer.

Backend tests run under the brain venv:
`cd sling-agentic-module && PYTHONPATH=. .venv/bin/python -m pytest <path> -q`

## Rollout / migration

- New engine lives under `src/services/finder/engine/` (units ①–⑤ + state). The
  concierge route calls the new engine.
- The old path (`run_concierge`/`_run_concierge_v2`/`_v3`, the keyword routers, the
  parser word-map, `recommend`'s area-string branches) is **retired** — preserved
  only in the backup branch. The `FINDER_CONCIERGE_V2/V3` and `FINDER_RANKING_V2/V3`
  flags are deleted; the new engine is the one path.
- One schema/infra change: a `2dsphere` index on `geo` (idempotent migration).
- **No new flag.** The new engine replaces the old in the concierge route;
  rollback is the backup branch / `git revert`. We validate hard before deploying
  (the acceptance tests + live smoke against real coordinates), since there is no
  runtime kill-switch by design.
- Deploy: brain restart (+ the index migration once). Needs `OPENAI_API_KEY` on
  the brain.

## Non-goals (this spec)

- **Embeddings / vector search** for relevance — the grounded category match is
  the v1 mechanism; embeddings are the deferred Phase-2 upgrade (separate spec).
- Re-designing the taste-memory feature (already built; it plugs in).
- The PWA UI beyond consuming the same SSE events (answer/card/chips/done).
- Non-restaurant verticals.

## Open implementation choices (resolved in the plan)

- Exact geo query (`$geoNear` aggregation vs `$near` find) + the 2dsphere index
  build.
- The diversity selection (MMR weight) and the quality-over-volume curve — start
  simple, tune against real catalog.
- Whether ① and ⑤ share one streamed call or stay two (default: two — clean
  separation; revisit if latency demands).

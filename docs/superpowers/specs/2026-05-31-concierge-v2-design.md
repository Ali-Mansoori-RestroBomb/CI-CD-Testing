# Restaurant Finder — Concierge v2 (rich cards + two-way conversation) — Design

**Date:** 2026-05-31 · **Status:** approved (brainstorm) → writing-plans next
**Builds on:** `docs/superpowers/specs/2026-05-30-finder-ai-concierge-design.md` (Concierge v1 / Phase B2)

## Goal

Upgrade the Finder AI Concierge from "one pick + one sentence" into a **rich,
decisive, genuinely conversational** recommender: a hero card backed by real
data with direct action buttons, 2-3 meaningfully different alternates, and a
two-way dialogue that accumulates context, disambiguates vague asks with
tappable chips, answers the diner's own questions, and proactively suggests the
next useful refinement.

Everything shown on a card is **real catalog data**; the only generated content
is (a) a short deterministic "why" line composed from real structured fields and
(b) on-demand ingredient explanations when a diner explicitly asks.

## Scope — two stages

This ships in two independently-valuable stages. Each stage is a working,
testable improvement on its own.

- **Stage 1 — Rich card.** Hero card with real data (rating, signature dishes,
  "why"), direct action buttons (Call / Directions / Zomato), and 2-3 diverse
  alternates. Mostly frontend + light backend (enrich the card payload).
- **Stage 2 — Conversation intelligence.** Tappable `chips` (disambiguation +
  proactive next-questions), two-way Q&A about the current pick, and context
  accumulation across turns. Backend-heavy.

Each stage gets its own implementation plan (`writing-plans` is run per stage).

## Data basis (verified 2026-05-31, 6,871 active Mumbai docs)

| Field | Coverage | Card use |
|---|---|---|
| `sources.google.rating` + reviewCount | 86% | shown as-is |
| `sources.google.reviews[]` (real review text) | 81% | (later) review-prose; not Stage 1 |
| `attributes.signature_dishes[]` | 74% | shown as-is (omit when absent) |
| `attributes.ambience[]` | 70% | feeds the "why" line |
| `attributes.specialty_cuisine` | 59% | feeds the "why" line |
| Ingredients | 0% | AI, on-demand only (never on the card) |

The card degrades gracefully: a place with no dishes shows name + cuisine + area
+ rating + "why"; the "why" line is always producible from structured fields.

## Behaviour

### Stage 1 — the card

**Layout: one rich hero + 2-3 lean alternates.**

```
┌─────────────────────────────────────┐
│ [photo]  RASILE AMRITSARI BITE       │   HERO (the pick)
│          North Indian · Mira Road    │
│          ⭐ 4.3 (210) · ~₹400/head    │
│          🍽 Dal Makhani · Kulcha · Lassi   (real signature_dishes; omitted if none)
│          "no-frills North Indian,     │   "why" line (deterministic, real fields)
│           regulars rate it 4.3"       │
│          [📞 Call] [🧭 Directions] [Zomato]   (real bookingUrls)
└─────────────────────────────────────┘
 also worth a look:
  • Kareem's ⭐4.5 · fancier   • Urban Dhaba ⭐4.1 · cheaper
```

- **Hero fields, all real:** name, cuisine, area, rating + count, per-head ₹,
  `signatureDishes` (shown only when present), photo, and a one-line "why".
- **Action row** replaces the v1 "i'm going →": `Call` (tel), `Directions`
  (google_maps/directions), `Zomato` (zomato or zomato_search) — built from the
  card's existing `bookingUrls`. The card name/photo still taps through to
  `/r/:slug` for full details (passing `recId` as before). Buttons whose URL is
  null are hidden.
- **"Why" line** (Approach call #1 — deterministic): composed without a per-query
  LLM call from real fields, in priority order: specialty_cuisine / cuisine, top
  signature dish (if any), rating, ambience tag, price band, area. Example shapes:
  - with dish + rating: `"known for its {dish}, {rating}★ in {area}"`
  - no dish: `"{ambience} {cuisine} in {area}, {rating}★"`
  - bare: `"{cuisine} in {area}, {priceBand}-priced"`
  Never asserts a dish/review it doesn't have.
- **Alternates are meaningfully different, not next-in-rank.** From the engine's
  candidate pool, pick up to 3 that each differ from the hero on one axis —
  cheaper, pricier-but-higher-rated, or a different cuisine — each tagged with a
  one-word `reason` ("cheaper" / "fancier" / "<cuisine>"). Tapping an alternate
  sends `"tell me about <name>"` (Stage 2 makes it conversational; in Stage 1 it
  navigates to that alternate's `/r/:slug`).
- **Ingredients:** never on the card.

### Stage 2 — the conversation

A genuine two-way dialogue with four behaviours.

1. **Context accumulates** (Approach call #3 — prompt + history + sessionId).
   Each turn merges into a running intent — area + "creamy" + "veg" + "under ₹500"
   all stack and carry into every `find_restaurants` call. The system prompt
   instructs the model to restate-and-carry prior constraints; `sessionId` gives
   the engine's existing follow-up merge (`services/finder/session.py`).
2. **Disambiguate vague terms with chips.** When a term is genuinely ambiguous
   ("creamy", "something light", "fancy"), the concierge asks once and offers
   2-4 chips it generates per-term:
   > "creamy like — which vibe?" → `[Dal Makhani / rich Indian]` `[Pasta / Italian]` `[Thick shake / dessert]`
   Only fires when truly ambiguous or when location is missing (the existing
   location guard). Otherwise it recommends immediately.
3. **Two-way + proactive.** The diner can ask back ("good for kids?", "how far?",
   "is it spicy?") and the concierge answers from the pick's real data via an
   extended `restaurant_details`. After a pick it offers the **next useful
   question** as chips: `[keep it veg?]` `[cheaper?]` `[something spicier?]`.
4. **Chips never replace free text.** The text input is always present; chips are
   optional shortcuts above it. Tapping a chip submits its text (and merges with
   context); typing a feeling works just the same.

## Architecture

### Backend (Sling — `sling-agentic-module/src/services/finder/`)

**Stage 1 — card payload enrichment.**
- Extend the recommendation output the `card` event carries so the hero pick
  includes `signatureDishes: list[str]` and `whyLine: str`, alongside the
  existing `bookingUrls`, rating, reviewCount, perHeadInr, photoUrl.
  - `signatureDishes` ← `doc.attributes.signature_dishes` (first ~3), sliced in
    the serialization step in `orchestrator.py`/`concierge_tools.py`.
  - `whyLine` ← new pure helper `why_line(doc) -> str` (deterministic; lives with
    scoring/serialization). No LLM, no I/O.
- **Diverse alternates** — new pure helper `diverse_alternates(hero, candidates,
  k=3) -> list[dict]` that selects up to 3 candidates differing from the hero by
  price tier or cuisine and tags each with a `reason`. Operates on the candidate
  list the engine already produced (no extra query).
- The compact summary fed to the LLM stays small; the full enriched payload goes
  to the UI as the `card` event (v1 already splits summary vs full).

**Stage 2 — conversation.**
- **`propose_replies` tool** (Approach call #2) — a read-only tool the LLM calls
  when it wants to disambiguate or suggest next steps:
  `propose_replies(message: str, chips: list[str])`. The concierge loop, on this
  call, emits a `token` (the `message`) + a new `chips` SSE event
  `{ chips: [...] }`, then ends the turn (no further tool loop). Like the v1
  find/details stubs, it's a schema-only `@tool` executed inline.
- **`chips` SSE event** added to the concierge's event vocabulary
  (`status`/`token`/`card`/`chips`/`done`/`error`).
- **Extend `restaurant_details`** to return `{name, area, cuisines, rating,
  priceBand, perHeadInr, signatureDishes, ambience, group_friendly,
  kid_friendly, openHours, vibe}` from `attributes` + `sources.google`, so the
  model can answer "good for kids?", "is it spicy?", "how late open?".
- **Ingredient answers** — handled in-prompt: when a diner asks what's in a dish,
  the model answers from general culinary knowledge, clearly framed as typical
  ingredients (the one sanctioned generated content). No tool, no data.
- **Context-merge prompt** — strengthen `_SYS` to (a) carry every prior
  constraint into each search, (b) answer diner questions about the current pick
  using `restaurant_details`, (c) call `propose_replies` to disambiguate vague
  terms and to offer the next useful refinement after a pick.

### Frontend (`finder-pwa/src/`)

**Stage 1.**
- **Hero card redesign** — `ConciergeCard.jsx` renders photo, name, cuisine·area,
  rating, per-head ₹, `signatureDishes` line (when present), `whyLine`, and an
  **action row** reusing the finder's existing action-sheet URL logic
  (`bookingUrls` → Call / Directions / Zomato). Name/photo still navigates to
  `/r/:slug` with `recId`.
- **Alternates strip** — a new lean sub-component under the hero rendering up to
  3 `{name, rating, reason}` mini-rows; tap → that alternate's `/r/:slug` (Stage
  1) or a `"tell me about <name>"` message (Stage 2).

**Stage 2.**
- **`chips` rendering** — `useConciergeStream` gains a `chips` handler;
  `ConciergeRoute.jsx` renders the latest turn's chips as tappable quick-reply
  buttons directly above the (always-present) text input. Tapping submits the
  chip text through the normal `submit()` path. New chips replace the previous
  turn's chips.

### Event/data contracts

- `card` event payload (Stage 1) — the existing full recommend payload, with the
  hero's `pick` extended by `signatureDishes` + `whyLine`, and `backups`
  reshaped by `diverse_alternates` (each gains `reason`).
- `chips` event payload (Stage 2) — `{ chips: ["Dal Makhani", "Pasta", ...] }`.
- No change to the request shape beyond what v1 sends (`message`, `history`,
  `context`, `sessionId`).

## Approach calls (locked)

1. **"Why" line = deterministic** from structured fields — no per-query LLM call.
2. **Chips via a `propose_replies` tool** the LLM calls — structured, not parsed.
3. **Context merge via prompt + full history + sessionId** — reuse the engine's
   existing follow-up merge; explicit running-intent object is a later upgrade.

## Error handling & degradation

- Missing dishes → omit the dishes line; "why" still renders from other fields.
- Missing rating → omit the rating; card still valid.
- A `bookingUrls` field null → hide that one action button.
- `propose_replies` with empty chips → treat as a normal text turn (no chips).
- All v1 guards stay: location-required-before-search, per-turn card de-dup,
  reply-names-the-carded-pick, CRLF SSE parsing, HTTP-status check, 120s proxy
  timeout for the SSE stream.

## Testing

- **Backend (pytest):** `why_line` (dish / no-dish / bare cases — never asserts a
  missing field); `diverse_alternates` (picks differ on price/cuisine, ≤k,
  reasons set, handles <k candidates); `propose_replies` emits a `chips` event
  and ends the turn; `restaurant_details` returns the extended fields; context
  retained across a two-turn loop.
- **Frontend (vitest):** card renders dishes/why/action-row and hides null
  actions; alternates strip renders ≤3 with reasons; `chips` handler surfaces
  tappable replies and tapping submits; free-text input always present.
- **Manual E2E:** the Mira Road creamy→spicy flow; a disambiguation flow
  ("creamy" → chips → pick); a Q&A flow ("good for kids?"); action buttons open
  the right deep links.

## Non-goals (v2)

- No AI review-prose summaries on the card (Stage 1 "why" is deterministic; prose
  summaries are a later precompute-and-cache enrichment).
- No ingredient data pipeline — ingredients stay a conversational AI answer only.
- No explicit server-side running-intent store (prompt + history + sessionId).
- No booking/writes through chat (still read-only; the action buttons deep-link
  out to Call/Directions/Zomato).
- No voice in chat.

## Risks / mitigations

- **"Why" line feeling robotic** — keep 3-4 templates keyed by which fields exist;
  revisit with review-prose later if needed.
- **Chips reliability across models** — `propose_replies` is a normal tool call;
  gpt-4o-mini / Haiku both support it. Validate in the plan's test step.
- **Alternates looking same-y in thin areas** — `diverse_alternates` falls back to
  rank order when it can't find a differing candidate, and logs that it did.
- **Two extra card fields inflating the LLM context** — they go only to the UI
  payload, never into the compact tool summary the model sees.

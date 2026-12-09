# Finder Ranking v3 "Genuine" + Conversation Layer — Design

**Date:** 2026-06-11 · **Status:** approved in brainstorm (pending written-spec review)
**Builds on:** Ranking v2 (relevance-first engine, flag `FINDER_RANKING_V2`), Concierge v2
(`FINDER_CONCIERGE_V2`), demand-receipts event/rollup infra (migrations 00025–00028).
**Trigger:** five live failures of 2026-06-10 — sushi/Mira Road geo leak, UK14 retrieval
exclusion + gap-discount false positive, "Why this?" re-ask loop, dual chip rows,
location-denied dead end.

## 1. Core promise

**Right answer HERE, defensible.** A local standing at the user's spot would nod at the
result. The most relevant thing genuinely near you wins; quality only sorts among
relevant + near candidates; every pick survives a "why this?" challenge with real
evidence. When signals conflict, relevance × locality beats fame.

Three supporting principles:

1. **Never punish missing data.** Thin evidence shrinks toward the cohort average; it
   never subtracts. Accusations (fraud/inflation/negative signals) require statistically
   sufficient evidence before they cost anyone rank.
2. **Honest tiers, asked widening.** Local results render immediately and honestly
   framed; far results appear only after the user taps to widen, always wearing their
   distance. Far places are never silently mixed into a local-looking list.
3. **Session context is sacred.** Anything established in the session (area, coords,
   dietary, mood, budget, language register, shown/rejected places) persists and is
   never re-asked. Asking is allowed only for a *required, missing, non-inferable* axis.

## 2. Constraints

- **Latency:** < 1s end-to-end for a ranked answer. Achieved by a deterministic
  pipeline (~300ms) racing an optional LLM judge with a **600ms hard deadline**.
- **Cost:** ranking is deterministic (~₹0). The judge fires on at most the top-10
  digest (~₹0.05–0.15/search, cached). Chat turns are LLM-first (~₹0.1–0.3/turn,
  small model + caching) under the existing daily cost guard.
- **Reproducible:** same query + catalog snapshot + day ⇒ same answer (judge cached
  by intent + candidate-set + day; rotation seeded by viewer + day).

## 3. The ranking pipeline

```
UNDERSTAND → RETRIEVE → GATE → EVIDENCE SCORE → TIER → JUDGE(≤600ms) → PRESENT
```

### 3.1 Understand
Existing rules parser + concierge LLM understanding. Reads/writes the session ledger
(§6.2). Location resolution: explicit area > landmark > sticky session geo > coords.

### 3.2 Retrieve — enrichment-aware everywhere
Every category/dish intent builds its Mongo filter as an `$or` over:
`cuisines` regex · `attributes.serves_as $in` · `attributes.derived.categories $in` ·
name keywords. (Generalizes the UK14 sweet-filter fix of commit `1411bfe9` to all
~40 intents.) Google's cuisine string alone never decides retrievability.

### 3.3 Gate — absolute, irreversible
Relevance gate (match_strength threshold, v2), dietary/allergen safety gates,
non-restaurant filter. **Nothing gated out can be resurrected** by quality, fame,
rotation, or the judge.

### 3.4 Evidence score — the "genuine" core
- **Shrunk quality:** `q = (v·R + m·C) / (v + m)` where `R` = headline rating,
  `v` = review count, `C` = neighbourhood-cohort mean, `m ≈ 25` (tunable). A 5.0★/2-review
  place scores slightly above average; a 4.5★/801 place keeps ~4.5. Missing signals
  contribute the prior, never a penalty.
- **Fraud/gap check must earn the right to fire:** the headline-vs-scraped-sample
  discount applies only when the scraped sample is large enough (≥25 reviews) AND a
  proportion test says the gap is non-chance (p < 0.01); discount scales with evidence
  strength. (Kills the UK14 false positive: 7-review sample can no longer accuse an
  801-review headline.)
- **Negative signals** (slow_service, stomach_upset, …) require ≥3 independent
  mentions (tunable) and time-decay with a 12-month half-life.
- **Final:** `score = relevance × Σ(w_q·quality_conf + w_d·distance_fit +
  w_v·vibe_occasion_fit + w_val·value_fit)`. Relevance stays multiplicative (v2 core):
  a famous irrelevant place can never outrank a relevant modest one.

### 3.5 Tier
Candidates split: **here** (~2km / same sub-area) → **nearby** (5–8km) →
**worth the trip** (city). Hero comes from the highest non-empty tier passing the
gates. Tiers never merge silently. Thin tier (<3) ⇒ widen-offer CTA (§5.2).

### 3.6 Judge — LLM with a stopwatch
- **Input:** query intent + compact digest of top ~10 gated candidates (our derived
  tags, score factors, distance, price — **never raw review text**, so review-text
  prompt injection cannot reach it).
- **Powers:** reorder within the list; pick the hero; one-line reason per top-3.
  **May not** promote across tiers, resurrect gated places, or invent facts.
- **Contract:** strict JSON; fired in parallel with deterministic finalize; accepted
  iff valid AND within the 600ms deadline; otherwise the deterministic order ships
  unchanged. Cache key: (intent signature, candidate-set hash, day). Model:
  Haiku-4.5 / gpt-4o-mini class.

### 3.7 Present
Diversity/gem rotation operate **only within near-equal score bands**, and the band
tightens as query specificity rises (an exact match can't be rotated out). Receipts
(§5.3) attach to every card.

## 4. Anti-gaming invariants

1. Rank inputs = verified-scale public evidence + our diners' deduped behavior
   (finder_events, per viewer-day) only.
2. Owner-supplied text never affects rank. Claiming a profile (demand receipts) never
   buys rank.
3. The judge sees derived tags only — no free-form third-party text.
4. Behavioral signals are deduped per viewer/day (same rules as the demand-receipt
   rollup) so self-tapping can't inflate.

## 5. Result UX

### 5.1 Horizontal full-card rail
Results render as a horizontal swipe rail of **full cards** (photo, name,
rating·review-count, **distance always**, price tier, evidence chips, action row:
directions / I'm going / share / not this). Hero = first card; next card peeks to
afford swiping. The "also worth a look" text rows are removed.
**Impressions v2:** a card counts as `search_impression` only when swiped into view
(IntersectionObserver), upgrading demand-receipt counting from "returned" to "seen".

### 5.2 Tier framing + widen ask
Rail = highest non-empty tier, honestly labeled ("the real sushi options in
Mira Road · 3 places"). Thin rail ⇒ final CTA card: "that's everything genuinely
here — see places worth a trip?" Tap ⇒ the worth-the-trip rail renders below,
distances prominent. Far results never appear without the tap.

### 5.3 Receipts — one evidence source
Each card: 2–3 chips from actual scoring factors ("500m away" · "4.5★ over 801
reviews" · "known for kaju khajur ice cream"). Chat "why this?" answers from the
same factors + the judge's reason. Explanation and algorithm cannot drift — same data.

### 5.4 Visible memory
Slim context bar above the rail: `Mira Road · veg · date-night` as tap-to-change
chips. Corrections are a tap; the system visibly remembers. Chip discipline (fix
`ff47abc9`): after a rail, RefineDeck only.

## 6. Conversation layer — LLM-first, friend-toned

### 6.1 Inverted turn handling
Every chat turn goes to the **LLM first** with the session ledger; the LLM classifies
the turn (question-about-shown / new search / refinement / chitchat) and answers like
a friend. Rules path = fallback only (LLM down / cost guard tripped). Search itself
remains the deterministic pipeline — the LLM talks, the pipeline ranks.

### 6.2 Session ledger
One per-session state object, read+written every turn: area+coords, dietary, mood,
budget, language register, shown rails as **numbered lists with slugs**, hero,
rejected slugs ("not this" ⇒ excluded for the session). Positional references
("what's best in the 1st spot", "2nd wala kaisa hai", "woh pehla one") resolve via
the numbered rail. Answers are grounded **only in the place's real data**; unknown ⇒
say so honestly, never invent.

### 6.3 Language mirroring
Detect register per turn; reply in kind (Hinglish ⇒ Hinglish, English ⇒ English).
Tone spec: warm, short, a friend who knows the city.

### 6.4 Vibe cards are turns
A vibe-card tap (💞 date night, …) writes its axis into the ledger and enters the same
LLM-first loop as typed text — indistinguishable downstream. (Most users *start* with
a vibe card; it must not branch into a separate rules flow.)

### 6.5 First-timer guideway
First open: 3–4 tappable example asks in Hinglish+English ("sasta pizza aas-paas 🍕",
"date night in Bandra under ₹1500", "group ke saath decide karna hai?"). Contextual
one-time tips as things happen (first rail ⇒ "swipe karke baaki options dekho — ya
mujhse kuch bhi poochho in 5 ke baare mein"). Shows once (persisted flag); recallable
via a "kaise use karein?" chip.

### 6.6 Almost-free extras (ledger-enabled)
Comparisons ("1st vs 3rd for family?"), session-rejection memory, max one proactive
nudge per rail ("btw, 2nd wala is 5 min closer").

## 7. Location permission — the soft-ask pattern

`LocationSoftAsk`, mirroring the proven `PushSoftAsk` double opt-in:
- **State `prompt`:** at a near-me moment (or on Find tab), show our friendly card
  first; tapping "Allow" fires the real browser prompt. Dismissed ⇒ re-ask at the next
  appropriate moment (~daily cap), never mid-typing.
- **State `denied`:** card switches to unlock mode — platform-detected steps pointing
  at the exact control: Chrome/Android "address bar mein controls icon → Permissions →
  Location → Allow"; iOS Safari "aA menu → Website Settings → Location". (The window
  cannot be opened programmatically; we point at it, with a small visual hint.)
  Hinglish/English per register.
- Uses `queryLocationPermissionState()` (commit `ff47abc9`); `unknown` (old Safari)
  degrades to the prompt path.

## 8. Proving "best"

1. **Golden-query suite** against a real catalog snapshot; live failures become
   permanent regression tests: sushi/Mira Road ⇒ Mandala Pot in tier 1; ice
   cream/Mahavir Nagar ⇒ UK14 retrieved + tier 1; cheesy ≠ North Indian; landmark
   queries; Hinglish; jain safety. Every future complaint adds a test.
2. **Invariant tests:** gated-out never returns; judge-timeout ≡ deterministic;
   thin-data never below cohort prior; no cross-tier promotion; reproducibility.
3. **Live scoreboard (finder_events):** refine-rate ↓, "not this"-rate ↓,
   widen-accept rate, direction-taps per *seen* impression ↑ — read from the
   demand-receipts rollup ledger.

## 9. Rollout + data workstreams

- Flag `FINDER_RANKING_V3` (+ conversation layer under `FINDER_CONCIERGE_V3`):
  golden suite green ⇒ flag on ⇒ watch scoreboard one week.
- **Review deepening (targeted):** scrape 30–50 reviews for (a) divergent-headline
  places (the suspected-inflation set), (b) high-traffic places — thousands of
  places, existing scraper infra, ~$0; gives the fraud check the evidence it needs.
- Out of scope here: booking/ordering (ONDC), owner self-serve editing, city beyond
  Mumbai.

# Restaurant Deep-Dive — Design Spec

> **Status:** design, approved in brainstorm 2026-06-02. Next: per-phase implementation plans.
> **Branch:** `feat/restaurant-finder-v0`. **Module dirs:** brain `sling-agentic-module/`, Node `server/`, PWA `finder-pwa/`.

## Problem

A user often has a **specific restaurant in mind** and just wants to know about it — "is it any good, what do I order, what's the catch" — fast. Today the finder is discovery-first (recommend + concierge); there is **no way to look a place up directly**, and the detail page shows vibe/rating/photos but **not the two things that actually decide a visit: what to order, and what people say**. We scrape deep reviews (raw text on ~10,122 places) but deliberately never republish them (reviewer PII / DPDP). So the raw material exists; the experience doesn't.

## Goal

Let a user reach **any** restaurant in seconds and, in one screen, learn **what to order**, **what people say** (distilled, not a review wall), and **any heads-up** — then act (call / book / map / read source on Google). Built so each piece ships working value without waiting on LLM spend.

## Locked decisions (from brainstorm)

1. **Scope = name lookup + the synthesized deep-dive page** (both).
2. **Reviews = synthesis + Google deep-link.** We show our *distilled* "what people say" and a "read N reviews on Google ↗" button. We **never republish raw review text or reviewer identity.** We store only the anonymized synthesis (which also feeds the F&B-data moat — see [[project_finder_security]] DPDP posture).
3. **Search = typo-tolerant name match.** "bastien" → Bastian. Area shown to disambiguate chains.
4. **The AI concierge chat is the ONE primary hero input — not a separate search bar.** Name-lookup is the **fast lane inside the concierge**: as-you-type suggestions + known-item intent routing. Rationale: a standalone search bar would bury the concierge (our moat), the way Google's AI mode hides behind search. (Google-AI-mode anti-pattern.)
5. **No new infrastructure for search.** Atlas Search is bundled on the existing Atlas cluster (no add-on cost, nothing new to operate). **No Elasticsearch** (more ops, not less; managed = paid). **No vector DB for name lookup** — name/typo matching is a lexical problem (edit-distance/autocomplete), which embeddings do *worse*, not better. Vector/semantic search is a *future concierge-quality* upgrade, explicitly out of scope here.

## Architecture & phasing

Three phases, each shipping working value alone. Recommended order P1 → P2 → P3 (P1 and P2 are independent and may be swapped).

```
P1  Deep-dive page        detail endpoint expansion + RestaurantRoute upgrade   (works on EXISTING data, no spend)
P2  Concierge fast-lane   Atlas Search name index + /finder/search + as-you-type + intent route   (works on all 18k, no spend)
P3  Review synthesis       enrichment schema + distillation job   (GATED on LLM spend; page gets richer as it lands)
```

The page (P1) reads whatever enrichment exists and **degrades gracefully**, so P3 is fully decoupled — sections light up progressively as synthesis is backfilled.

---

## Phase 1 — Deep-dive page

**Outcome:** the restaurant page answers "what do I order / what do people say / what's the catch," on existing data today, richer as P3 lands.

### 1a. Detail endpoint expansion
`sling-agentic-module/src/services/finder/restaurant_detail.py` → `public_detail()`. Add to the whitelist (all non-PII, LLM-derived or public):
- `reviewSynthesis` ← `attributes.review_synthesis` (the P3 field; **null until P3 runs** → page hides those sections). Shape: `{ whatPeopleSay: str|null, whatToOrder: [{dish, why}], headsUp: [str], basedOnReviewCount: int|null }`.
- `googleReviewsUrl` — a **deep-link** built server-side to the place's Google reviews (from `placeId`/`name`+`area`), e.g. `https://www.google.com/maps/search/?api=1&query=<name+area>` or a placeId reviews URL. Never leaks placeId/coords in other fields; this is a constructed URL only.
- Confirm already-exposed and used: `signatureDishes`, `mustTryDish`, `serves_as`, `ambience`, vibe pills, `enrichmentConfidence`, `google.{rating,reviewCount,priceRange,photoUrls,openHours,description,website}`.
- **Still stripped:** raw `sources.google.reviews`, `placeId`, coordinates, ranking internals, `schema_version`/`enriched_at`/model artifacts. (No regression to the P0 EXPOSURE whitelist.)

### 1b. PWA page upgrade
`finder-pwa/src/routes/RestaurantRoute.jsx` (exists: hero, rating, vibe, photos, hours, an empty reviews block at ~L386). Add, in priority order, **each section self-hiding when its data is absent**:
1. **What to order** — from `reviewSynthesis.whatToOrder` (dish + one-line *why*). Fallback when synthesis absent: render `signatureDishes` / `mustTryDish` as plain dish chips (existing data, 5,657 places). Hide entirely if neither.
2. **What people say** — `reviewSynthesis.whatPeopleSay` (≤45-word distilled line) + `— distilled from N reviews` + a **"read N reviews on Google ↗"** button → `googleReviewsUrl` (fires a `track('action_google_reviews')`). Fallback when synthesis absent: keep the existing vibe-from-reviews line; **delete/replace the dead `google.reviews.slice(0,3)` block** (always empty post-whitelist).
3. **Heads-up** — `reviewSynthesis.headsUp[]` as subtle caveat chips. Hidden if empty.
4. Keep the existing hero / rating / price / vibe pills / photo gallery / hours / action sheet (call/book/map/website).

### 1c. Graceful degradation (the rule for the whole feature)
Never a broken or empty page. Precedence per section: **synthesis → existing enrichment → hide**. A place with no enrichment still renders name/area/rating/price/photos/map/hours. When the page is sparse, show a small "limited info so far" hint rather than empty boxes. Un-enriched places are first-class — they just show less.

---

## Phase 2 — Concierge fast-lane (name lookup, inside the chat)

**Outcome:** type a name under the concierge input → instant matches → tap → deep-dive. The concierge stays the one hero input; lookup is its fast lane, not a competing bar.

### 2a. Name search index (no new infra)
- **Primary: Atlas Search** index on `finderrestaurants` over `name` (autocomplete + fuzzy, maxEdits 1–2) and `area` (for display/disambiguation). Created via a script using the Atlas Admin API / `create_search_index` (pymongo 4.x). Bundled on the existing Atlas cluster — no add-on cost, nothing new to run.
- **Fallback (tier-agnostic): Mongo `$text` / prefix-regex index** on `name` if Atlas Search isn't programmatically available on the tier. Same endpoint contract, so the PWA is unaffected. (~18k docs — even the fallback is fast.)

### 2b. Search endpoint
`GET /finder/search?q=<str>&limit=8` (brain, in `src/routes/finder.py`) → returns `[{slug, name, area, rating, photoUrl, priceBand}]`, name-fuzzy-ranked, area shown to disambiguate chains. Empty/short `q` → `[]`. Auto-proxied + rate-limited by the existing Node `/finder` catch-all (no Node change). No PII, no LLM — pure index lookup (cheap, not cost-capped).

### 2c. PWA — as-you-type suggestions + intent routing
`finder-pwa/src/routes/ConciergeRoute.jsx` (+ `useConciergeStream.js`):
- **As-you-type suggestions:** as the user types in the concierge input, debounced `GET /finder/search?q=` → a **suggestions dropdown below the input** (`{name · area · ★rating}`). Tap → navigate to `/r/:slug` (the deep-dive). This is the speed path — no message send, no LLM.
- **Known-item intent routing:** if the user *sends* a message that is essentially a restaurant name (high-confidence single search hit, short query, no discovery words), route to the deep-dive instead of a chatty response. Lightweight + deterministic first (the `/finder/search` top hit + a simple name-likeness check — short query, strong fuzzy score, no intent words like "near/cheap/best/romantic"); does **not** require an LLM call. Discovery queries ("quiet date spot in Bandra") flow to the normal concierge path unchanged.
- The concierge remains visually primary; suggestions are an affordance under it, not a separate screen.

### 2d. Out of scope (P2)
No semantic/vector matching, no name+cuisine+area compound search, no global re-architecture of the concierge. Just: fast name lookup wired into the existing hero input.

---

## Phase 3 — Review synthesis enrichment (GATED on spend)

**Outcome:** the page's "what to order / what people say / heads-up" become rich + specific, distilled from the reviews already scraped. Fully decoupled — P1/P2 work without it; the page upgrades as this backfills.

### 3a. Schema
`sling-agentic-module/src/ingest/schemas.py` (or the enrichment attrs model) → add:
```
review_synthesis: {
  what_people_say: str|null            # <=45 words, food/experience only, NO names/identity
  what_to_order:   [{dish: str, why: str}]   # <=5, "why" cites the consensus ("praised in 40+ reviews")
  heads_up:        [str]               # <=3 honest caveats (slow weekends, cash only, etc.)
  based_on_review_count: int|null
} = null   # default null → page degrades gracefully
```
`review_synthesis` is added to **`EnrichedAttributes`** (the existing `doc.attributes` schema in `src/ingest/schemas.py`) — NOT a separate field-set. Additive + nullable; no migration. **Decision (2026-06-03): FOLD the synthesis into the unified enrichment pass, do NOT build a separate batch.** The same `enrich_vibe` LLM call that produces the structured fields (vibe/dishes/price/allergen) also emits `review_synthesis` — one pass over the reviews, one cost, not two. (The earlier "separate `enrich_review_synthesis.py` batch" idea is dropped — it would pay twice over the same review text.)

### 3b. Folded into `enrich_vibe` (one pass)
`sling-agentic-module/src/ingest/enrich_vibe.py`:
- Add `review_synthesis` to the JSON the prompt requests + the field rules (distill from the SAME `<reviews>` block already in the prompt — reuse the P1 injection-delimiting + the static-prefix prompt-cache). **PII-safe by construction:** extract *what is said about food/experience*, instruct to ignore reviewer names/identity; clamp output via a `_clean_*` guard; persist only the synthesis, never raw text.
- Map it in `_to_attrs` (with clamping) + bump `schema_version` `"v6"→"v7"` (new output field). Bump `max_tokens` to fit the extra ~250-400 output tokens.
- Because it's in the unified pass, the synthesis populates whenever the gated v7 enrichment runs — no extra job, no extra spend beyond the enrichment itself.
- **Sequence:** the about-backfill should land first (Task 5 of the about-plan) so the unified pass also sees Google ground-truth facts.

### 3c. Gated run (NOT executed without user go-ahead) — Haiku + Batch API
**Model: Haiku for everything, incl. synthesis** (decided 2026-06-03 — distillation is Haiku's wheelhouse; no Sonnet). **Submit via the Anthropic Batch API (50% off)** — enrichment is async/offline, so the runner submits a Message Batch + polls for results instead of live calls. Batch stacks with the existing prompt caching.
- **Cost levers applied:** Batch API (−50%) + prompt caching (already, −90% on the cached prefix) + one unified pass (no 2nd synthesis pass) + lean output (tight synthesis lengths) + skip already-enriched/OSM-only.
- **Quick quality eyeball** (~50–100 docs on Haiku, ~$1–2): confirm the synthesis prose isn't flat BEFORE the full run. (Replaces the Haiku-vs-Sonnet bake-off — Haiku is the chosen model; this just sanity-checks output.)
- **Full enrichable set** (~10–15k docs WITH reviews): with Batch + caching, **~$40–60** (down from ~$80–115 at list price). Resumable / idempotent.
- **Phase 3 runner change:** the enrichment runner (`enrich_redo.py` or a new `enrich_batch.py`) builds the batch of per-doc requests, submits to the Batch API, polls until complete, writes results via dotted-path `$set` (`attributes.*` incl. `review_synthesis`). No live-call loop for the bulk run.
- The page renders the synthesis the moment the run populates it — read-from-storage, **zero per-view LLM**.

---

## Data model summary
- `attributes.review_synthesis` (new, nullable) on `finderrestaurants`.
- New Atlas Search index `finder_name_search` on `name` + `area` (or `$text` fallback).
- No collection renames. No change to the shared `finder_groups`/recommend paths.

## DPDP / security
- **No raw reviews or reviewer identity ever leave the DB.** We store + show the anonymized synthesis; we deep-link to Google for the source. This *reduces* PII exposure vs. today's scraped raw text and aligns with the retention/aggregate-moat model in [[project_finder_security]].
- Detail whitelist stays strict (no placeId/coords/ranking internals). The new fields are all non-PII.
- `/finder/search` is anonymous (consume, not contribute) — consistent with the locked posture; no login gate.
- Prompt-injection: the synthesis job wraps raw reviews as untrusted data (reuse `<reviews>` delimiting + output clamping).

## Out of scope / future
- Semantic/vector concierge matching ("rainy-day cozy") — a separate future concierge-quality project; not name lookup.
- Name+cuisine+area compound search; multi-city; review *moderation*.
- User-submitted dish tags (a contribute-path feature → would need the login gate).

## Verification
- **P1:** detail endpoint returns the new fields (null-safe); PWA renders each section + hides on absence; the dead raw-reviews block is gone; un-enriched place still renders basics. Live check against a real slug.
- **P2:** `/finder/search?q=bastien` returns Bastian (fuzzy); as-you-type dropdown + tap → `/r/:slug`; known-item send routes to the page; discovery query still hits the concierge. Live check.
- **P3:** job produces schema-valid, PII-free synthesis on the slice; dotted-path write preserves siblings; page sections populate. Quality eyeballed on the slice before the gated full run.

## Open items to confirm at build time
- Exact Google deep-link form (placeId reviews URL vs name+area maps search) — pick whichever reliably lands on reviews.
- Atlas Search programmatic-creation support on the current cluster tier (else `$text` fallback) — verify in the P2 plan.
- The known-item intent threshold (fuzzy-score + query-shape) — tune to avoid hijacking real discovery queries.

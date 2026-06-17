# RestroFinder Taste Memory — Design

**Date:** 2026-06-17
**Status:** Approved, ready for implementation plan
**Owner:** Finder concierge

## Problem

The concierge forgets you between chats. Every session starts cold — same
clarifying questions, no sense of who's asking. There is a narrow `Plate`
profile today (dietary + allergens, stored client-side, edited explicitly, merged
into searches via `orchestrator._merge_plate`), but it does not *learn* — it only
holds what the user typed into a form.

Two costs:

1. **No stickiness.** Nothing compounds. A returning user gets the same
   experience as a first-timer, so there's no reason the 5th visit feels better
   than the 1st. At ~45 daily users and declining post-launch, retention is the
   bottleneck and the product gives users no reason to come back.
2. **No re-engagement channel.** We capture no identity for active diners (only
   the out-of-city waitlist captures a number). Push is effectively dead (~7
   enables). We have no honest, value-backed reason to ask for a number.

## Goal

A per-person **taste profile that learns silently** from how someone actually
uses the concierge, makes the experience *feel like it knows them*, and gets
better every visit — and is built to carry an optional, post-value, honest
**name + phone** upgrade (the give-to-get that unlocks WhatsApp re-engagement).

### Non-goals (v1)

- No login / accounts. Identity stays **deviceId-anonymous** for the memory layer.
- No cross-device merge in v1 (that's what the phone upgrade enables later).
- No ML / embeddings. Frequency counters + simple rules only.
- No time-decay model (recency tracked via `lastSeen`; counters capped). Revisit
  if a user's taste visibly drifts and stale counters dominate.
- The WhatsApp **send** path and the name/phone capture **UI** are Phase 2 — this
  spec only bakes in the storage fields and the server hook so Phase 2 is additive.

## Key decisions (settled in brainstorming)

| Decision | Choice | Why |
|---|---|---|
| Capture style | **Implicit** (learn from usage); explicit Plate stays for dietary | The magic is it learns without being told; forms add friction. |
| Personalization strength | **Soft nudge — tiebreaker only, vague queries only** | Helps when undecided, vanishes when specific. No filter bubble, never fights an explicit query. |
| Storage | **Mongo `findertaste`, one upsert doc per `deviceId`** | Server-side so it persists + can drive ranking and voice; mirrors `finderwaitlists` / session collections. |
| Number capture | **Post-value, skippable**, framed honestly | Value first, then the ask — never a gate. |
| Phone verification | **Verify-by-WhatsApp-send** (no OTP in v1) | Lowest friction; the verify *is* the first re-engagement. OTP later only if abused. |

## Architecture

Three small units, each independently testable, plus two thin integration seams
into existing code.

### Unit 1 — `services/finder/taste.py` (new)

The whole memory layer. No HTTP, no LLM. Pure read/write + derivation over the
`findertaste` collection.

**Collection `findertaste`** (one doc per device, upsert):

```
{
  deviceId:    str,                       # key
  dietary:     [str],                     # explicit, mirrors Plate
  allergens:   [str],                     # explicit, mirrors Plate
  cuisines:    { "<token>": int, ... },   # frequency counters
  areas:       { "<area>":  int, ... },
  budgetLean:  { value|mid|premium: int },
  loved:       [slug, ...],               # capped, most-recent-first
  rejected:    [slug, ...],               # capped, most-recent-first
  turnCount:   int,
  firstSeen:   datetime,
  lastSeen:    datetime,
  # Phase-2 upgrade fields (declared now, written later):
  name:        str | None,
  phone:       str | None,                # encrypt_pii at rest
  waEnabled:   bool,                      # opted into WhatsApp pings
  waVerifiedAt: datetime | None,          # set when the verify-send delivers
}
```

**Functions:**

- `async observe(device_id, intent) -> None`
  Increment counters from a parsed `StructuredQuery`: each cuisine token, the
  area (lowercased), and a derived budget bucket. Bump `turnCount`, set
  `lastSeen`, `$setOnInsert` `firstSeen`. Counters capped (e.g. keep top ~12
  cuisines / ~8 areas by trimming on write) so a doc can't grow unbounded.
  Best-effort: never raises into the request path (wrap + log).
- `async record_feedback(device_id, slug, signal) -> None`
  `signal ∈ {loved, rejected}` → `$push` + `$slice` the slug onto the matching
  list (cap ~24), pull it from the opposite list.
- `async load(device_id) -> TasteProfile | None`
  One `find_one`. Returns a small typed view (dataclass/pydantic) or `None`.
- `derive_nudge(profile) -> Nudge`
  Collapse counters into `prefer_cuisines` (top 1–2 over a floor), `prefer_areas`
  (top 1), `budget_lean` (argmax over a floor). Empty when nothing dominates.
- `taste_hint(profile) -> str`
  Compact human string for the voice, e.g. `"veg · usually ~₹600 · mostly
  Mahavir Nagar"`. `""` when too thin to be worth saying.
- `is_known(profile) -> bool`
  `turnCount >= 3` **and** `derive_nudge` is non-empty — gates the recognition
  beat so a fresh device never sees a hollow version.

`encrypt_pii` / `decrypt_pii` reused from `pii_crypto` for the Phase-2 phone.

### Unit 2 — ranking soft-nudge (`_merge_taste` + `score_v2` tiebreak)

- `orchestrator._merge_taste(q, nudge)` — mirrors `_merge_plate`. Sets
  `q.prefer_cuisines`, `q.prefer_areas`, `q.budget_lean` **only when the query is
  vague** — i.e. the parse carried no explicit cuisine, dish, or area. If the
  user was specific, the nudge sits out entirely.
- `ranking/score_v2.py` — when `prefer_*` are present, add a **final tiebreaker**
  among candidates whose primary match strength is within a small epsilon of each
  other: a tiny additive term (capped, e.g. ≤ 0.04) for matching a preferred
  cuisine/area, and a nudge toward the preferred budget band. It can only
  re-order near-equals; it can never promote an irrelevant result or override the
  relevance gate.

These are additive `StructuredQuery` fields defaulting empty/None — no behavior
change when absent (so the v1/v2 paths and `no_llm` mode are unaffected).

### Unit 3 — voice + recognition beat (`concierge.py`)

- In `_run_concierge_v2`, after `understand()`:
  - `observe(device_id, fresh)` (fire-and-forget) — capture this turn.
  - `profile = await taste.load(device_id)`; compute `hint = taste_hint(profile)`.
- Thread `hint` into `_stream_voiced` → `_facts_block`, as an optional
  `taste_hint:` line the voice **may** reference naturally (the persona prompt is
  told: use it when it lands, don't force it every turn).
- **Recognition beat:** when a session opens fresh (no history) and
  `is_known(profile)`, the first assistant turn leads with a short recognition
  line generated from `taste_hint` ("back again — still veg & around Mahavir
  Nagar? say the word and I'll skip the obvious"), then proceeds. Gated by
  `is_known` so it only fires when we genuinely know the person.

### Integration seams (existing code)

- `orchestrator.recommend(req, device_id, ...)` — after `_merge_plate`, call
  `observe` + `_merge_taste` (load nudge once). Already has `device_id`.
- `concierge._run_concierge_v2` — observe + load + hint as above.
- Feedback route(s) that record 👍 / share / "i went" / "not this" → call
  `record_feedback`. (Wire at the existing feedback entry point; map signals.)

## Data flow

```
user query
  → understand() → StructuredQuery (fresh)
  → taste.observe(device_id, fresh)            # capture (best-effort, async)
  → profile = taste.load(device_id)
       ├─ vague query? → _merge_taste(q, derive_nudge(profile))
       │                   → score_v2 tiebreak among near-equals
       └─ taste_hint(profile) → _facts_block → _stream_voiced (voice may use)
  → (fresh session & is_known) → recognition beat leads the reply

feedback (👍 / share / "i went" / "not this")
  → taste.record_feedback(device_id, slug, signal)   # loved / rejected lists

[Phase 2] successful pick → skippable "remember me" card
  → save name + encrypt_pii(phone) onto findertaste, waEnabled=true
  → whatsapp.service send (verify-by-send) → on delivery set waVerifiedAt
```

## Error handling

- **Memory is never load-bearing.** Every `taste.*` call in a request path is
  best-effort: wrapped, failures logged, never raised. A Mongo hiccup degrades to
  "no memory this turn," never a failed search or chat.
- `derive_nudge` / `taste_hint` return empty on thin data → ranking and voice
  behave exactly as today (graceful cold-start).
- `_merge_taste` is a no-op on explicit queries and on empty nudges.
- Phone (Phase 2) validated by the existing Indian-mobile rule before any send;
  encrypt at rest; a failed WhatsApp send leaves `waVerifiedAt` unset (retryable)
  without blocking the user.

## Privacy / DPDP

- `findertaste` is **deviceId-keyed preference data** for an anonymous device —
  no new consent surface for the implicit layer.
- Covered by the existing data export/delete rights (target by `deviceId`, same
  as the waitlist erasure path).
- Phase-2 phone: explicit opt-in (the skippable card *is* the consent), encrypted
  at rest, `waEnabled` recorded; honour delete by clearing name/phone/waEnabled.

## Testing

- `observe` accumulates cuisines/areas/budget; caps enforced; `turnCount`/
  `firstSeen`/`lastSeen` correct; never raises on a failing fake DB.
- `record_feedback` moves a slug between loved/rejected, respects the cap.
- `derive_nudge` empty on thin data; picks the dominant cuisine/area/budget over
  the floor.
- `_merge_taste` **stays out on explicit queries**, applies on vague ones.
- `score_v2` tiebreak only re-orders near-equals; never promotes a
  relevance-gated-out candidate (regression guard).
- `is_known` gating: `turnCount < 3` or empty nudge → no recognition beat.
- Phase-2: phone encrypt/round-trip; verify-by-send sets `waVerifiedAt` on
  delivery only.

Backend tests run under the brain venv:
`cd sling-agentic-module && PYTHONPATH=. .venv/bin/python -m pytest <path> -q`

## Rollout

- New `findertaste` collection — no migration; created on first upsert.
- Ranking changes are behind the existing relevance engine and inert when
  `prefer_*` are empty, so cold-start = current behavior. Consider gating the
  recognition beat + nudge behind a flag (e.g. `FINDER_TASTE_MEMORY`) for a clean
  on/off during rollout.
- Deploy: brain restart. (Phase 2 adds a finder-pwa rebuild for the capture card.)

## Phases

- **Phase 1 (this spec, now):** Units 1–3 — implicit capture, soft tiebreak nudge,
  voice hint + recognition beat. Phone fields declared but unused.
- **Phase 2 (next, additive):** the post-value skippable name/phone card (PWA) +
  `whatsapp.service.js` send (verify-by-send) + the re-engagement message. No
  rework of Phase 1.

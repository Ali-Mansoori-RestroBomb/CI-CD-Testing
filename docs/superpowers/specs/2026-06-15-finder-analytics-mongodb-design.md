# Finder Analytics on MongoDB — Design

## Context

RestroFinder's analytics (the event stream, the 8 admin dashboards, and the demand-receipts
owner product) live in **Supabase Postgres**. During the 14 Jun launch we discovered events were
**silently not logging**: the env var `SUPABASE_SERVICE_KEY` actually holds an RLS-limited
`sb_publishable_` key, so every read/write to `finder_events` returns `permission denied (42501)`.
The Mongo-side data (sessions, groups, intents, waitlist) logged fine because it never touched
Supabase.

This is both a bug and a strategic problem: we can't monetize (demand receipts, owner SaaS, the
discovery→action funnel) on data we never captured. Rather than only fix the key, we consolidate:
**move all finder analytics to MongoDB** — the database the finder app already runs on — and keep
Supabase strictly for the brain's `pgvector`/RAG/training (`DATABASE_URL`), which Postgres does
better than self-hosted Mongo.

Intended outcome: events log reliably in Mongo; all 8 dashboards + the receipts product read from
Mongo; the event vocabulary is complete enough to diagnose drop-off and attribute revenue; adding
new events is migration-free.

**Decisions locked during brainstorming:** regular Mongo collection + TTL (not time-series);
hard cutover with no backfill (Supabase source is near-empty from the key bug); one spec covering
P1 then P2; `deviceId` is the join key everywhere (drop the Postgres `user_id` UUID indirection);
ship a `FINDER_ANALYTICS_STORE` rollback flag.

## Goals

- All finder analytics writes + reads run on MongoDB (`finder_events`, `finder_recommendation_log`,
  `finder_feedback_events`, `finder_users`, and P2 `restaurant_weekly_stats` / `finder_receipts`).
- The 8 admin analytics produce the same shapes they do today, computed via Mongo aggregations.
- A complete, forward-compatible event taxonomy with a standard `props` context envelope.
- Supabase brain/vector usage is untouched.
- One-flag rollback during launch week.

## Non-Goals

- Migrating the brain's pgvector/RAG/training/audit (`DATABASE_URL`) — stays on Supabase.
- Backfilling historical Supabase analytics (near-empty; nothing meaningful to move).
- Building the monetizable *features* (ONDC ordering, offers, reservations) — we only DEFINE and
  wire their events now so the funnel is ready.
- Changing ranking / recommend behaviour (engine_eval must stay 25/25).

## Architecture

A single new module **`src/services/finder/analytics_store.py`** is the only interface for finder
analytics — write helpers and low-level read helpers, all against the **same Mongo database** that
`locations._db()` already returns (where sessions/groups/intents live). The Supabase python-client
calls (`events._client`, `admin._sb`) are removed from the analytics path. `insights.py` and (P2)
`receipts.py` are rewritten to call `analytics_store`.

A flag **`FINDER_ANALYTICS_STORE`** (`"mongo"` default | `"supabase"`) selects the backend at the
write + read boundary, so a single env change reverts to the old path during launch week. The flag
lives only in `analytics_store` (writes) and `insights`/`receipts` (reads) — callers don't see it.

Boundaries (each unit one responsibility):
- `analytics_store.py` — Mongo collection access, indexes, write helpers, shared aggregation
  primitives. No business logic.
- `insights.py` — the 8 dashboard aggregations (rewritten to use `analytics_store`).
- `receipts.py` — P2 weekly rollup + receipt generation (rewritten to use `analytics_store`).
- The Supabase client modules remain ONLY for brain/vector code.

## Collections & Schemas (Mongo)

camelCase fields (Mongo-native), `createdAt` as `datetime` (UTC). Indexes created idempotently at
startup via `analytics_store.ensure_indexes()` (mirrors `group_store.ensure_indexes`).

| Collection | Purpose | Retention | Indexes |
|---|---|---|---|
| `finder_events` | append-only event stream | **TTL 90d** on `createdAt` | `{eventType:1, createdAt:-1}`, `{restaurantId:1, eventType:1}`, `{area:1, createdAt:-1}`, `{deviceId:1, createdAt:-1}`, `{sessionId:1}`, TTL on `createdAt` |
| `finder_recommendation_log` | 1 doc/recommend (query PII) | **TTL 90d** | `{createdAt:-1}`, `{noMatch:1}`, `{deviceId:1}`, TTL on `createdAt` |
| `finder_feedback_events` | tag/share/return signal | long-lived | unique `{deviceId:1, restaurantId:1, occasion:1, type:1}`, `{restaurantId:1, occasion:1}`, `{createdAt:-1}` |
| `finder_users` | device profile | long-lived | unique `{deviceId:1}` |
| `restaurant_weekly_stats` *(P2)* | weekly rollup | long-lived | unique `{restaurantId:1, weekStart:1}`, `{weekStart:1}` |
| `finder_receipts` *(P2)* | receipt + claim state | long-lived | unique `{restaurantId:1, weekStart:1}`, `{weekStart:1, status:1}`, `{receiptId:1}` |

**`finder_events`** document:
```js
{ _id, eventType, deviceId, sessionId, restaurantId, area, cuisines:[...],
  query, source, props:{...}, createdAt }
```

**`finder_recommendation_log`**:
```js
{ _id, deviceId, sessionId, queryStruct:{...}, language, rawQuery,
  candidateIds:[...], chosenId, backupIds:[...], scores:{...},
  confidence, noMatch, createdAt }
```

**`finder_feedback_events`**:
```js
{ _id, deviceId, restaurantId, occasion, type:'tag'|'share'|'return',
  vibeTag, wasRecommended, sourceRecId, weight, authUserId, createdAt }
```

**`finder_users`**: `{ _id, deviceId(unique), oauthProvider, oauthSub, languagePref,
tasteVector:{...}, score, ageBand, createdAt, updatedAt }`. **`deviceId` is the join key**;
the Postgres `user_id` UUID FK is dropped — feedback/reclog reference `deviceId` directly.

**P2** — `restaurant_weekly_stats`: `{ restaurantId, weekStart(date), searchImpressions, detailViews,
directionTaps, imGoingTaps, pollInclusions, pollVotesReceived, pollWins, estimatedPeopleReached,
computedAt }`. `finder_receipts`: `{ receiptId(uuid), restaurantId, weekStart, messageText, claimUrl,
status:'pending'|'sent'|'clicked'|'claim_started'|'claimed', ownerPhone, createdAt, updatedAt }`.

## Event Taxonomy

Every event carries a **standard context envelope** in `props` so analytics are sliceable without
new events: `{ resultPosition, heroOrBackup, distanceKm, tier('here'|'nearby'|'trip'), priceBand,
parsedIntent:{cuisine,area,budget,occasion,dietary}, confidence, register('en'|'hinglish'),
platform, appVersion, entrySource }` (each optional/best-effort).

**Existing (~40 — keep):** app_open, session_start, search_submitted, quick_prompt_tapped,
voice_used, structured_step, search_known_item, search_suggestion_tap, recommend_shown, no_match,
refine_used, show_another, backup_clicked, alternative_clicked, near_miss_clicked, restaurant_viewed,
action_call, action_directions, action_zomato, action_eazydiner, action_whatsapp_share,
action_website, action_google_reviews, im_going, i_went_here, vibe_card_shared, score_viewed,
story_share, story_share_open, trending_viewed, trending_clicked, coverage_miss, waitlist_joined,
login_prompt_shown, login_prompt_shown_gate, login_completed, concierge_* (10), group_start,
group_created, group_joined, group_voted, group_solved, group_decided, claim_link_clicked,
profile_claim_started, profile_claim_completed, redemption_screen_shown, search_impression,
detail_view, poll_option_impression, poll_vote, poll_won.

**ADD — P0 (wire now):**
- *Card/result funnel:* `card_impression`, `card_opened`, `result_rail_swiped`, `detail_dwell`
  (props `ms`), `back_to_search`.
- *Location funnel:* `location_prompt_shown`, `location_granted`, `location_denied`,
  `location_blocked`, `geo_city_resolved`.
- *Attribution:* `qr_scanned`, `deeplink_opened`, `share_link_opened` (+ `entrySource`/`utm_*`
  in `app_open` props).
- *Retention/push:* `push_received`, `push_opened`, `push_dismissed`, `return_visit`,
  `pwa_installed`.
- *Group viral:* `group_invite_shared`, `group_link_opened`, `group_abandoned`.
- *Extra outbound:* `action_menu_viewed`, `action_photos_viewed`, `action_instagram`.

**ADD — P1 (define now; emit when the feature ships):**
- *Offers:* `offer_viewed`, `offer_claimed`, `offer_redeemed`.
- *Reservations:* `action_reserve`, `reservation_requested`, `reservation_confirmed`.
- *Ordering (ONDC):* `action_order_online`, `order_started`, `order_placed`.

The `EventType` set moves from a strict Postgres `Literal` to a **registry** in
`src/models/finder.py` (or `events.py`): a known set used for validation, but unknown types are
**accepted and tagged** `props.unknown_type=true` rather than dropped (Mongo has no schema; we want
forward events, not lost ones). A build task verifies the **PWA actually emits** each P0 event
(defined ≠ emitted today) — grep `finder-pwa/src` for `track(` call sites and fill gaps.

## Write Path

- `analytics_store.record_events(rows)` → `insert_many` into `finder_events` (natively async via
  motor — no `to_thread`). Adds `createdAt` if absent; stamps the context envelope from the request
  where available. Fire-and-forget; never raises into the request.
- `analytics_store.log_recommendation(payload)` → `insert_one` into `finder_recommendation_log`.
- `analytics_store.submit_feedback(...)` → upsert into `finder_feedback_events` with the existing
  dedup (`{deviceId,restaurantId,occasion,type}`), `weight` (1.0 if from a recommended pick else
  0.1), and rate-limit checks — now Mongo reads/writes.
- `analytics_store.ensure_user(deviceId, ...)` → upsert `finder_users` by `deviceId`.

Routes unchanged externally: `POST /finder/events`, `POST /finder/recommend`,
`POST /finder/feedback`, `GET /finder/score` call `analytics_store` instead of Supabase.

## Read / Analytics Layer (8 dashboards)

Each current Supabase RPC/SELECT is reimplemented as a Mongo aggregation in `insights.py`,
returning the **same JSON shape**:

- **overview** — `$facet`: DAU/WAU/MAU = `$group` distinct `deviceId` within 1/7/30-day windows;
  `sessions` + `avgSessionSeconds` + `avgSearchesPerSession` from `$group` on `sessionId`
  (`max-min createdAt`, count `search_submitted`); `funnel` = counts of search/viewed/im_going/went.
- **demand_gap** — over `finder_recommendation_log`: `$unwind queryStruct.cuisine_tokens`,
  `$group {area,cuisine}` → `searches`, `unmet` = count where `confidence='low-match'` OR `noMatch`,
  sort `unmet,searches`, limit 200.
- **restaurant_demand** — `finder_events` `$match restaurantId!=null`, `$group restaurantId` →
  counts by `restaurant_viewed`/`im_going`/`i_went_here`, sort, limit 500.
- **search_intel** — over reclog: total, `noMatchRate`, `$group` by `confidence`, by `language`,
  top 50 `lower(rawQuery)`.
- **concierge_group** — `finder_events` counts by the concierge_* and group_* event types.
- **funnel** — `viewed` = `finder_events` count of `restaurant_viewed`; `going/went/tagged` from
  Mongo `finder_intents` (unchanged — already Mongo); compute the 3 rates.
- **view_count** — count of `restaurant_viewed` in window.
- **kpi_summary** — 4 KPIs over `finder_feedback_events` + `finder_recommendation_log` (90d window):
  feedback_rate, share_rate, tag_polarity, confirmed_returns.

Internal readers repoint to Mongo `finder_feedback_events`: `scoring._first_party_lift` (per-restaurant
feedback count), `trending` (community `tag` count), `feedback` (rate-limit/score), `data_rights`
(export/delete across the Mongo collections).

## Phase 2 — Demand Receipts

Depends on P1 (events in Mongo). Cron stays **Monday 06:00 IST** (`par_cron._run_weekly`).

- **Weekly rollup** (`finder_fn_weekly_rollup` → Mongo aggregation): `finder_events` for the Mon–Sun
  IST window. Per-viewer-per-day dedup via `$group {restaurantId, deviceId, day}` then count distinct
  for `searchImpressions`/`detailViews`/`directionTaps`/`imGoingTaps`; poll events
  (`poll_option_impression`/`poll_vote`/`poll_won`) counted raw. Upsert `restaurant_weekly_stats`
  (idempotent on `{restaurantId, weekStart}`).
- **Generate receipts** (`receipts.generate_demand_receipts`): read `restaurant_weekly_stats` from
  Mongo, apply thresholds (`RECEIPT_MIN_IMPRESSIONS=20` OR `pollWins>=1` OR `RECEIPT_MIN_DIRECTIONS=5`),
  render the WhatsApp message, idempotent-upsert `finder_receipts` (stable `receiptId`; never
  downgrade `status`).
- **Claim funnel** (3 public routes): `GET /claim/{id}` (record `claim_link_clicked`, bump
  pending|sent→clicked, 302 redirect), `POST /claim/{id}/start` (advance →claim_started, look up
  name from Mongo `finderrestaurants`, emit `profile_claim_started`), `POST /claim/{id}/complete`
  (store `ownerPhone`, →claimed, emit `profile_claim_completed`). State machine unchanged; all
  reads/writes Mongo + event emission Mongo.
- **Admin**: `receipt-funnel` (Mongo `$group` over `finder_receipts` by status for a week),
  `receipts` list/CSV (Mongo find), `area-trend` (Mongo `$group` events by ISO-week(IST)+area+type).
- PWA `ClaimRoute.jsx` unchanged (hits the same routes).

## Migration / Cutover

Hard cutover in one release: flip `FINDER_ANALYTICS_STORE=mongo` (default). No dual-write, no
backfill. Supabase analytics tables are **left in place** (not dropped) for ~2 weeks as a rollback
net; remove in a follow-up once Mongo is proven. Brain pgvector/RAG/`DATABASE_URL`/audit/training
are untouched. Post-deploy verification: a Mongo variant of `tools/check_events_logging.py`
(`tools/check_events_logging_mongo.py`) confirms writes land + the 8 dashboards return non-empty
shapes from seeded/real traffic.

## Testing

- **Unit (aggregation parity):** seed a fixture event/reclog/feedback set into a test Mongo
  (reuse the `FakeColl`/test-DB pattern from `tests/test_group_endpoints.py`); assert each of the
  8 analytics returns the hand-computed expected JSON. One test per dashboard.
- **Write path:** record_events/log_recommendation/submit_feedback land docs with the right shape +
  dedup + weight; unknown event types are accepted (not dropped) and tagged.
- **P2:** weekly-rollup dedup correctness (per-viewer-per-day), receipt threshold + idempotent
  upsert (re-run = same `receiptId`, no status downgrade), claim state-machine transitions.
- **Flag:** `FINDER_ANALYTICS_STORE=supabase` still routes to the old path (rollback works).
- **Regression:** `engine_eval` 25/25 unchanged (no ranking touched); existing finder unit tests
  pass.

## Phasing

- **Phase 1** — `analytics_store` + collections/indexes + write path (events/reclog/feedback/users)
  + the 8 dashboard aggregations + internal readers repointed + event taxonomy (P0 events wired in
  the PWA, P1 defined) + flag + Mongo verify tool. Ships first; this is the data foundation.
- **Phase 2** — receipts: weekly rollup + generation + claim funnel + admin receipt analytics, all
  on Mongo. Builds on P1's `finder_events`.

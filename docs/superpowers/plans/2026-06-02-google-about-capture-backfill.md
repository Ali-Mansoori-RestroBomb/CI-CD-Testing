# Google `about` Capture + Full Backfill — Implementation Plan

> **Status:** PLANNED — do NOT execute until the running scrapers finish (deep-review pass + the chained category/luxury scrape). Coding starts after `SCRAPE_CHAIN_DONE`.
> **For agentic workers:** REQUIRED SUB-SKILL when executing: superpowers:subagent-driven-development. Steps use `- [ ]`.

## Context / why

gosom emits a rich **`about`** field (Google's structured attributes panel) plus `complete_address`, `order_online`, `reservations`, `menu`, `owner`, `plus_code` — and our parser (`dedup.merge_records`) **drops all of them**. We persist only: description, categories, priceRange, phone, website, address, reviews(+`when`), reviewHistogram, popularTimes, photoUrls, openHours.

The `about` panel is **ground truth** for exactly the things we were about to *LLM-infer* (less reliably):
- **Offerings** → Vegetarian options, Vegan options, Halal food, Alcohol/Beer/Cocktails/Wine, Healthy options, Late-night food, Coffee, Small plates, Organic
- **Amenities** → Wi-Fi, Air-conditioned (summer!), Restroom, Bar onsite
- **Accessibility** → Wheelchair accessible entrance/seating/restroom/parking
- **Service options** → Delivery, Dine-in, Takeaway, Curbside, No-contact delivery (→ cloud-kitchen detection + Action Sheet)
- **Planning** → Accepts/Requires/Recommends reservations
- **Atmosphere** → Casual, Cosy, Romantic, Trendy, Upmarket (ground-truth vibe — validates LLM `ambience`)
- **Crowd** → Family-friendly, Groups, LGBTQ+ friendly, Tourists
- **Children** → Good for kids, High chairs, Kids' menu (validates LLM `kid_friendly`)
- **Parking** → Free/Paid/Street/Valet (Mumbai!)
- **Popular for / Dining options** → Breakfast, Brunch, Lunch, Dinner, Dessert, Catering, Seating (meal-time windows)
- **Payments** → Credit/Debit/NFC (minor)

Also dropped & worth capturing:
- `order_online` / `reservations` → **real delivery/booking deep-links** — the ground-truth fix for the A1.2 Zomato/Swiggy search-link problem.
- `complete_address` → structured {borough, street, postal_code, state} — better nav + area parsing.
- `menu` (link), `owner`, `plus_code` → minor.

This is the **one genuine re-scrape risk** found in the 2026-06-02 "are we missing anything" audit. Capturing it makes v6 enrichment + ranking trust ground truth instead of guessing, and unlocks allergy/dietary/accessibility/parking/AC/reservations filters with reliable data.

**User decision (2026-06-02):** *Capture + full backfill* — add capture+parse to dedup, parse `about` into clean structured fields, and run a fast metadata-refresh scrape across the whole catalog to backfill everywhere. Execute AFTER the running scrapers complete.

## ⚠️ This same trap also blocks the value category-gaps scrape (2026-06-02)

The `seed_categories --category-gaps` (value) run scrapes SHALLOW (`extra_reviews=False`) and goes through the same `merge_records` → `upsert_restaurant($set: doc)` path — so re-encountering an existing deep-reviewed place would **wipe its deep reviews + histogram**. It was therefore **REMOVED from the overnight auto-chain** (only the DEEP luxury-affluent run, `extra_reviews=True`, auto-runs safely). `--category-gaps` must run **only after** the no-clobber merge guard below exists — at which point it can stay fast (shallow) AND safe. Fold it into Task 4's execution.

(Confirmed safe from re-scrapes: **enrichment `attributes`** — `merge_records` output has no `attributes` key, so `$set: doc` never touches it. Only `sources` is at risk.)

## ⚠️ The clobber trap (the #1 thing this plan must get right)

`src/ingest/persist.py::upsert_restaurant` does `update_one({slug}, {"$set": doc})` — `$set: doc` replaces the **entire `sources`** subtree. The existing deep-review rescrape is safe only because it always scrapes WITH `-extra-reviews` (replaces reviews with reviews). **A metadata-only (shallow) scrape through this path would WIPE the deep reviews + histogram we spent days collecting.** Therefore the backfill MUST NOT use `upsert_restaurant` — it must use **surgical dotted-path `$set`** (`sources.google.about`, `sources.google.attributes`, `sources.google.completeAddress`, …) that leaves `sources.google.reviews/reviewHistogram/popularTimes/photoUrls` untouched.

## Tech stack
Python 3.10 · pytest (gosom mocked) · gosom binary at `/Users/dashdub/go/bin/google-maps-scraper` · Mongo (motor). PYTEST ≔ `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest -q -p no:cacheprovider`.

---

## Task 1: `parse_about()` — gosom `about` list → clean structured attributes

**Files:** Create `src/ingest/about_parser.py`; Test `tests/test_about_parser.py`.

gosom `about` shape: `[{"id": "service_options", "name": "Service options", "options": [{"name": "Delivery", "enabled": true}, ...]}, ...]`.

- [ ] **Step 1 (failing test):** fixture = a realistic `about` list (service_options Delivery/Dine-in/Takeaway; offerings Vegetarian options + Alcohol + Halal; amenities Wi-Fi + Air-conditioned; accessibility Wheelchair accessible entrance; planning Accepts reservations; atmosphere Cosy/Romantic; crowd Family-friendly; children Good for kids; parking Valet parking; popular_for Dinner). Assert `parse_about(fixture)` returns a dict like:
```python
{
  "serviceOptions": ["delivery", "dine_in", "takeaway"],
  "dietary": ["vegetarian_options", "halal"],          # offerings ∩ dietary terms
  "servesAlcohol": True,                                  # offerings has Alcohol/Beer/Cocktails/Wine
  "amenities": ["wifi", "air_conditioning"],
  "wheelchairAccessible": True,
  "acceptsReservations": True,
  "atmosphere": ["cosy", "romantic"],                    # ground-truth vibe
  "crowd": ["family_friendly"],
  "goodForKids": True,
  "parking": ["valet"],
  "mealTimes": ["dinner"],
}
```
Also assert empty/None input → `{}` (neutral), and unknown option names are ignored (closed mapping, robust to Google wording drift).

- [ ] **Step 2:** Run, verify FAIL.
- [ ] **Step 3 (implement):** `parse_about(about: list|None) -> dict`. Build a normaliser: lowercase + snake the option name, map via per-section dicts (synonyms → canonical, e.g. "Wheelchair accessible entrance/seating/restroom" → `wheelchairAccessible=True`; "Free Wi-Fi"/"Wi-Fi" → `wifi`; "Air-conditioned" → `air_conditioning`; "Serves alcohol"/"Beer"/"Cocktails"/"Wine"/"Hard liquor" → `servesAlcohol=True`; "Vegetarian options"/"Vegan options"/"Halal food" → dietary list; "Accepts reservations"/"Reservations required/recommended" → `acceptsReservations=True`). Only include keys with signal; omit empty. Keep it a pure function, no I/O. Defensive: each item may lack `options`/`id`.
- [ ] **Step 4:** Run, verify PASS.
- [ ] **Step 5:** Commit `feat(ingest): parse_about — gosom attributes → clean ground-truth fields`.

---

## Task 2: `dedup.merge_records` captures the dropped gosom fields

**Files:** Modify `src/ingest/dedup.py` (the `if r.source == "google":` entry block, ~lines 100-125); Test `tests/test_dedup_about.py`.

- [ ] **Step 1 (failing test):** build an `IngestedRestaurant` whose `raw` carries `about`, `complete_address`, `order_online`, `reservations`, `menu`, `plus_code`. Assert `merge_records([rec])["sources"]["google"]` now contains:
  - `about` (raw list, preserved verbatim for re-parsing later),
  - `attributes` (the `parse_about(...)` output from Task 1),
  - `completeAddress` (the structured dict),
  - `orderOnline` (list of delivery links) + `reservationLinks` (list) + `menuLink` (str),
  - and still contains the existing `reviews`/`reviewHistogram`/`popularTimes` (no regression).
- [ ] **Step 2:** Run, verify FAIL.
- [ ] **Step 3 (implement):** in the google entry block add:
```python
        from src.ingest.about_parser import parse_about
        about = raw.get("about") or []
        entry["about"] = about
        entry["attributes"] = parse_about(about)
        entry["completeAddress"] = raw.get("complete_address") or {}
        oo = raw.get("order_online") or []
        entry["orderOnline"] = [x.get("link") for x in oo if isinstance(x, dict) and x.get("link")] if isinstance(oo, list) else []
        rs = raw.get("reservations") or []
        entry["reservationLinks"] = [x.get("link") for x in rs if isinstance(x, dict) and x.get("link")] if isinstance(rs, list) else []
        m = raw.get("menu") or {}
        entry["menuLink"] = m.get("link") if isinstance(m, dict) else (m if isinstance(m, str) else "")
```
  (Confirm the real gosom key names against a live record before coding — `about`, `complete_address`, `order_online`, `reservations`, `menu` confirmed present 2026-06-02; verify `order_online`/`reservations` item shape when first non-empty.)
- [ ] **Step 4:** Run, verify PASS + full dedup test suite green (`-k dedup`).
- [ ] **Step 5:** Commit `feat(ingest): capture about/attributes/completeAddress/order-online/reservations/menu in dedup`.

**Effect:** every FUTURE scrape (remaining deep reviews + the category/luxury chain) now captures these automatically. Backfill (Task 4) covers already-scraped docs.

---

## Task 3: `BookingUrls` uses real ground-truth links

**Files:** Modify `src/services/finder/orchestrator.py` `_booking_urls`; `src/models/finder.py` `BookingUrls`; Test `tests/test_booking_urls.py`.

- [ ] Prefer `sources.google.orderOnline[0]` for a real **delivery** deep-link and `reservationLinks[0]` for a real **reserve** link, and `menuLink` for **menu** — all ground truth from `about`. These supersede today's "website-only" stopgap (the search-redirects were already removed 2026-06-02). Keep website as fallback. Add `order_online` / `reserve` / `menu` fields to `BookingUrls` (Optional, hidden when absent).
- [ ] Tests: a doc with `orderOnline` yields an `order_online` action; absent → None. Commit `feat(finder): action-sheet uses ground-truth order-online/reserve/menu links`.

---

## Task 4: Backfill script — metadata-only re-scrape, SURGICAL update (no review clobber)

**Files:** Create `scripts/backfill_about.py`; Test `tests/test_backfill_about.py`.

**Design:** scrape each area metadata-only (NO `-extra-reviews` → fast, ~10-30s/place vs 120s), match results to existing docs by `placeId`, and write ONLY the about-derived fields via dotted-path `$set`. NEVER call `upsert_restaurant` (it would `$set: {sources: ...}` wholesale and wipe deep reviews).

- [ ] **Step 1 (failing test):** mock `google_scrape.scrape` to return a record with `about`; mock the Mongo collection; assert the script issues `update_one({placeId}, {"$set": {"sources.google.about": ..., "sources.google.attributes": ..., "sources.google.completeAddress": ..., "sources.google.orderOnline": ..., "sources.google.reservationLinks": ..., "sources.google.menuLink": ...}})` — and assert it does NOT set `sources.google.reviews`/`reviewHistogram`/`popularTimes` (the no-clobber guarantee). Also: a place the scrape doesn't return (no place_id match) is left untouched.
- [ ] **Step 2:** Run, verify FAIL.
- [ ] **Step 3 (implement):**
  - Reuse the area iteration pattern from `seed_categories.py` (`--area` / `--pilot` / `--affluent` / a full `--all-areas` mode that pulls distinct areas with `sources.google` from Mongo).
  - For each area: `google_scrape.scrape(area, extra_reviews=False)` (fast); for each returned record, `parse_about(rec.raw["about"])` + extract the other fields; `await coll.update_one({"sources.google.placeId": place_id}, {"$set": {<dotted about fields>, "sources.google.aboutFetchedAt": now}}, upsert=False)`.
  - Idempotent via an `aboutFetchedAt` marker (skip docs already backfilled unless `--force`). Checkpoint per area in `finder_ingest_runs` (category=`__about_backfill__`) like the others, so it's resumable.
  - Throttle / single concurrency; supervised restart-loop wrapper (mirror `/tmp/deep_supervisor.sh`).
- [ ] **Step 4:** Run, verify PASS. **Dry-run** on ONE small area against the real DB; manually confirm a doc gained `sources.google.about`/`attributes` and STILL has its `reviews`/`reviewHistogram`.
- [ ] **Step 5:** Commit `feat(ingest): backfill_about — surgical metadata refresh, preserves deep reviews`.
- [ ] **Step 6 (operational, gated):** run supervised across the catalog. Metadata-only ⇒ much faster than the deep-review pass. Watch for clobber (spot-check review counts before/after).

---

## Task 4b: Value category coverage — safe "insert-only-new" discovery

**Goal:** get ALL value categories (ice cream, dessert, falooda, chaat, vada pav, street food, …) covered in the under-served population centers (Navi Mumbai/Panvel/Sion/Chembur/Malad/Borivali/etc — the `CATEGORY_GAP_AREAS`), WITHOUT the clobber risk that got `--category-gaps` pulled from the overnight chain.

**The fix — discovery is insert-only-new, never touch existing docs:**
Category scraping is a DISCOVERY job (find places we're missing), not a re-process job. So make the category run **skip any scraped place whose `place_id` already exists** in the catalog, and insert only genuinely new places. This is *safer than a merge-guard* — it never goes near existing deep-reviewed docs (zero clobber by construction) — and it's fast (shallow `extra_reviews=False`).

**Files:** Modify `scripts/seed_categories.py` (add an insert-only-new guard around the upsert in `seed_area_categories`); Test in `tests/test_seed_categories.py`.

- [ ] **Step 1 (failing test):** mock the scrape to return 2 records — one whose `place_id` matches an existing doc, one new. With insert-only-new enabled, assert `upsert_restaurant` is called ONLY for the new one; the existing place_id is skipped (never written).
- [ ] **Step 2:** verify FAIL.
- [ ] **Step 3 (implement):** before upserting each merged doc, look up `coll.find_one({"sources.google.placeId": place_id}, {"_id":1})`; if it exists, skip (log "skip existing"). Only upsert new place_ids. Gate behind a flag (e.g. `--insert-only-new`, default ON for `--category-gaps`). Keep it shallow (fast).
- [ ] **Step 4:** verify PASS + dry-run on one gap area; confirm existing docs' review counts are untouched and only new places were added.
- [ ] **Step 5:** Commit `feat(ingest): category discovery is insert-only-new (skip existing place_ids; no clobber)`.

**Execution sequence (operational, after Tasks 1-4 land):**
1. Run `seed_categories --category-gaps --insert-only-new` (shallow, fast) → discovers + adds the missing dessert/street-food places in the gap areas. Existing deep docs: never touched.
2. Deep-rescrape ONLY the new finds: `rescrape_reviews --all` naturally targets the new shallow docs (they lack `reviewHistogram`) → deepens them. Far fewer than the full catalog → fast.
3. The full v6 enrichment (final step) then covers old + new alike.

(Distinct from Task 4's about-backfill, which UPDATES existing docs and therefore needs the surgical dotted-path `$set`. Category-gaps INSERTS new docs only, so it needs no merge-guard — just the skip-existing check.)

## Task 5: Enrichment + ranking TRUST the ground truth

**Files:** `src/ingest/enrich_vibe.py` (prompt), optionally `src/services/finder/scoring.py`.

- [ ] Feed `sources.google.attributes` into the enrichment prompt as KNOWN FACTS ("Google confirms: serves alcohol, vegetarian options, wheelchair accessible, accepts reservations, air-conditioned, valet parking") so the LLM corroborates rather than guesses — and so `dietary_nuance`/`allergen_signals`/`kid_friendly`/`ambience` are anchored to truth. This is a prompt addition; bump schema_version (v6→v7) ONLY if it changes output fields (it mostly improves accuracy — decide at build time). **Sequence:** ideally land Tasks 1-4 + the about-backfill BEFORE the full v6/v7 enrichment run so enrichment sees the ground truth — i.e. backfill `about` first, then enrich once.
- [ ] (Optional) ranking: use ground-truth `attributes.acceptsReservations` for premium/date intents, `serviceOptions` for cloud-kitchen handling, `attributes.atmosphere` to corroborate the vibe-mismatch penalty. Defer unless cheap.

---

## Task 6 (bonus, independent): Recency (A1.4) from review `when` timestamps

Reviews already store `when` (e.g. `'2025-1-21'`) — confirmed present. The roadmap's A1.4 (recency from actual reviews, currently faked via `fetchedAt`) is therefore doable with NO re-scrape: in enrichment or a small batch, compute `recent_review_ratio` (% of sampled reviews within 180 days) and feed `scoring._recency_factor`. Separate from `about`; fold in opportunistically. Parse `when` robustly (formats: `YYYY-M-D`, "2 weeks ago", "a month ago" → may need relative-date handling; if too noisy, use only absolute dates).

---

## Sequencing (when we execute, after the running scrapers finish)
1. Tasks 1-3 (capture + parse + action-sheet links) — pure code, safe, tested.
2. Task 4 (backfill script) — careful no-clobber tests, dry-run, then supervised full run.
3. Task 5 (enrichment trusts ground truth) — BEFORE the full v6 enrichment run, so we enrich once with truth.
4. Task 6 (recency) — anytime.

## Done criteria
- Future scrapes capture `about`/`attributes`/links (Task 2 live).
- `parse_about` ground-truth fields populated catalog-wide via backfill, with **deep reviews provably intact** (review counts unchanged).
- Action sheet shows real order-online/reserve/menu links where available.
- v6/v7 enrichment anchored to Google ground truth (dietary/alcohol/accessibility/reservations/atmosphere).
- All new code unit-tested (gosom + Mongo mocked); no regression in existing dedup/booking/scoring suites.

## Risks
- **Clobber (critical):** mitigated by surgical dotted-path `$set` + explicit no-clobber tests + before/after review-count spot-check. NEVER use `upsert_restaurant` in the backfill.
- **gosom key-name drift:** verify `about`/`order_online`/`reservations`/`menu`/`complete_address` shapes against a live record at build time (confirmed present 2026-06-02; `order_online`/`reservations` were empty on the test place — verify item shape when first seen non-empty).
- **Google wording drift** in `about` option names: the parser uses a closed synonym map + ignores unknowns, so new wording is silently skipped (safe), and the raw `about` is preserved so we can re-parse without re-scraping.
- **Backfill runtime:** metadata-only is fast, but it's still a full-catalog pass — run supervised/resumable; don't start until the deep-review + chain scrapes are done (avoid bandwidth/rate-limit collision).

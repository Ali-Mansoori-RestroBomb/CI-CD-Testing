"""Phone-number backfill for Google-sourced docs missing phones.

The original gosom Google Maps scrape gets phones for ~91% of restaurants
but misses ~534 (typically very small joints / new openings). All missing
docs have a Google placeId, which makes the backfill trivial via Apify's
compass/Crawler-Google-Places actor — that returns phone for any placeId.

Usage:
  # dry run (no Apify call, no Mongo writes)
  python -m scripts.backfill_phones --dry-run

  # backfill all missing-phone docs (default cap 600 to stay under budget)
  python -m scripts.backfill_phones

  # limit by area
  python -m scripts.backfill_phones --area Khar

  # cap docs processed (useful for testing)
  python -m scripts.backfill_phones --limit 50

Cost: ~$0.005 per placeId via Apify. 534 docs × $0.005 = ~$2.67 max.
Hard ceiling: --max-spend (default 5.0 USD) — refuses to run if exceeded.

Reads APIFY_TOKEN + MONGODB_URI from env (.env).
"""
from __future__ import annotations

import argparse
import asyncio
import logging
import os
import sys
import time
from datetime import datetime, timezone
from typing import Optional

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(message)s",
)
log = logging.getLogger("backfill_phones")

# compass/Crawler-Google-Places is the actor we used during the Apify
# fallback in the citywide scrape. It accepts placeIds via startUrls.
APIFY_ACTOR = os.environ.get(
    "APIFY_PLACES_ACTOR",
    "compass/crawler-google-places",
)


def _mongo_uri() -> str | None:
    return os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")


def _missing_phone_filter(area: str | None) -> dict:
    """Match Google-sourced active docs with no/empty phone."""
    q: dict = {
        "sources.google": {"$exists": True},
        "sources.google.placeId": {"$exists": True, "$ne": None, "$ne": ""},
        "status": "active",
        "$or": [
            {"sources.google.phone": {"$exists": False}},
            {"sources.google.phone": None},
            {"sources.google.phone": ""},
        ],
    }
    if area:
        q["area"] = {"$regex": area, "$options": "i"}
    return q


async def _fetch_pending(db, area: str | None, limit: int) -> list[dict]:
    docs = await db.finderrestaurants.find(
        _missing_phone_filter(area),
        {"finderSlug": 1, "name": 1, "area": 1, "sources.google.placeId": 1},
    ).limit(limit).to_list(length=None)
    return docs


def _place_url(place_id: str) -> str:
    """Apify's compass/Crawler-Google-Places accepts both startUrls (with
    Google Maps URLs) and placeIds. We use the canonical google.com/maps URL
    so the actor's URL parser kicks in reliably."""
    return f"https://www.google.com/maps/place/?q=place_id:{place_id}"


def _run_apify_actor(place_ids: list[str], token: str) -> list[dict]:
    """Synchronous Apify call (apify-client is sync; we offload via to_thread
    from the asyncio caller). Returns a list of result dicts, one per placeId
    (order NOT guaranteed — caller must match by placeId)."""
    from apify_client import ApifyClient

    client = ApifyClient(token)
    actor = client.actor(APIFY_ACTOR)

    # Build the start URLs — one per placeId. The actor maps each URL to a
    # dataset item containing all the place details including phone.
    run_input = {
        "startUrls": [{"url": _place_url(pid)} for pid in place_ids],
        "maxCrawledPlacesPerSearch": 1,
        "language": "en",
        # Don't pull photos/reviews — we only need phone + website + hours.
        "scrapePlaceDetailPage": True,
        "skipClosedPlaces": False,
        "scrapeReviews": False,
        "scrapeImages": False,
    }

    log.info("apify: starting actor=%s with %d placeIds", APIFY_ACTOR, len(place_ids))
    t0 = time.time()
    run = actor.call(run_input=run_input, timeout_secs=900)
    elapsed = time.time() - t0

    if not run or run.get("status") != "SUCCEEDED":
        status = (run or {}).get("status", "no-run")
        log.error("apify run did not succeed: status=%s (elapsed=%.1fs)", status, elapsed)
        return []

    dataset_id = run["defaultDatasetId"]
    items = list(client.dataset(dataset_id).iterate_items())
    log.info("apify: actor run done in %.1fs, %d items returned", elapsed, len(items))

    # Cost summary (free-tier-friendly)
    cu = run.get("stats", {}).get("computeUnits", 0)
    log.info("apify: compute units used: %.4f", cu)
    return items


def _extract_phone(item: dict) -> Optional[str]:
    """Apify Google Places actor uses a few keys for phone across versions."""
    for k in ("phoneUnformatted", "phone", "phoneNumber", "internationalPhoneNumber"):
        v = item.get(k)
        if v and isinstance(v, str) and v.strip():
            return v.strip()
    # Sometimes nested under contact / phoneInfo / etc.
    contact = item.get("contact") or {}
    if isinstance(contact, dict):
        v = contact.get("phone") or contact.get("phoneNumber")
        if v:
            return str(v).strip()
    return None


def _extract_website(item: dict) -> Optional[str]:
    for k in ("website", "websiteUrl", "url"):
        v = item.get(k)
        if v and isinstance(v, str) and "google.com" not in v.lower() and v.startswith("http"):
            return v.strip()
    return None


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--area", help="Restrict to docs whose 'area' matches this regex")
    parser.add_argument("--limit", type=int, default=600, help="Max docs to process per run (default 600)")
    parser.add_argument("--dry-run", action="store_true", help="No Apify call, no Mongo writes — just report pending count")
    parser.add_argument("--batch-size", type=int, default=200, help="Place-IDs per Apify run (default 200; smaller for retries)")
    parser.add_argument("--max-spend", type=float, default=5.0, help="Hard ceiling in USD; refuses to run if estimated cost exceeds")
    args = parser.parse_args()

    uri = _mongo_uri()
    if not uri:
        log.error("MONGODB_URI / MONGO_URL not set")
        sys.exit(2)

    client = AsyncIOMotorClient(uri, tlsCAFile=certifi.where(), serverSelectionTimeoutMS=15000)
    db = client.get_default_database()
    await db.command("ping")
    log.info("mongo connected: db=%s", db.name)

    pending = await _fetch_pending(db, args.area, args.limit)
    log.info("docs with missing phone: %d (will process up to %d)", len(pending), args.limit)

    if not pending:
        log.info("nothing to do — phone coverage already complete")
        return

    est_cost = 0.005 * len(pending)
    log.info("estimated Apify cost: $%.2f (cap $%.2f)", est_cost, args.max_spend)
    if est_cost > args.max_spend:
        log.error("estimated cost exceeds --max-spend; aborting")
        sys.exit(3)

    if args.dry_run:
        log.info("=== DRY RUN === (no Apify call, no Mongo writes)")
        for d in pending[:10]:
            pid = d["sources"]["google"]["placeId"]
            log.info(
                "would-fetch: %s (%s) place=%s",
                d.get("name", "?")[:35], d.get("area", "?"), pid[:25],
            )
        return

    token = os.environ.get("APIFY_TOKEN")
    if not token:
        log.error("APIFY_TOKEN not set")
        sys.exit(2)

    # Build placeId list & a slug-by-placeId lookup for the writeback.
    place_ids: list[str] = []
    slug_by_place: dict[str, str] = {}
    name_by_place: dict[str, str] = {}
    for d in pending:
        pid = d["sources"]["google"]["placeId"]
        place_ids.append(pid)
        slug_by_place[pid] = d["finderSlug"]
        name_by_place[pid] = d.get("name", "?")

    # Run in batches to keep memory + Apify run time bounded.
    total_updated = 0
    total_no_phone = 0
    batches = [place_ids[i:i + args.batch_size] for i in range(0, len(place_ids), args.batch_size)]
    log.info("processing %d batches of up to %d placeIds each", len(batches), args.batch_size)

    for bi, batch in enumerate(batches, 1):
        log.info("── batch %d/%d: %d placeIds ──", bi, len(batches), len(batch))
        items = await asyncio.to_thread(_run_apify_actor, batch, token)
        if not items:
            log.warning("batch %d returned no items — skipping", bi)
            continue

        # Index returned items by placeId for the writeback.
        items_by_pid: dict[str, dict] = {}
        for it in items:
            pid = it.get("placeId") or it.get("place_id") or it.get("PlaceId")
            if pid:
                items_by_pid[pid] = it

        for pid in batch:
            it = items_by_pid.get(pid)
            if not it:
                log.warning("no item returned for placeId=%s (%s)", pid[:20], name_by_place.get(pid, "?")[:30])
                total_no_phone += 1
                continue

            phone = _extract_phone(it)
            website = _extract_website(it)

            if not phone and not website:
                total_no_phone += 1
                log.info(
                    "  no phone for %s — likely doesn't have one on Google",
                    name_by_place.get(pid, "?")[:35],
                )
                continue

            update: dict = {"sources.google.phoneBackfilledAt": datetime.now(timezone.utc)}
            if phone:
                update["sources.google.phone"] = phone
            if website and not it.get("_sourceWebsiteUntouched"):
                # Only set website if we don't already have one — don't clobber
                # a possibly-better gosom value.
                existing = await db.finderrestaurants.find_one(
                    {"finderSlug": slug_by_place[pid]},
                    {"sources.google.website": 1},
                )
                if not (existing or {}).get("sources", {}).get("google", {}).get("website"):
                    update["sources.google.website"] = website

            await db.finderrestaurants.update_one(
                {"finderSlug": slug_by_place[pid]},
                {"$set": update},
            )
            total_updated += 1

        # Tiny breather between batches to be polite to Apify.
        if bi < len(batches):
            await asyncio.sleep(2)

    log.info("=" * 60)
    log.info("=== DONE ===")
    log.info("docs processed:     %d", len(place_ids))
    log.info("phones backfilled:  %d", total_updated)
    log.info("genuinely no phone: %d", total_no_phone)

    # Verify final coverage
    after = await db.finderrestaurants.count_documents({
        "sources.google": {"$exists": True}, "status": "active",
        "sources.google.phone": {"$exists": True, "$ne": None, "$ne": ""},
    })
    total = await db.finderrestaurants.count_documents({
        "sources.google": {"$exists": True}, "status": "active",
    })
    log.info("final phone coverage: %d/%d (%.1f%%)", after, total, 100 * after / total)


if __name__ == "__main__":
    asyncio.run(main())

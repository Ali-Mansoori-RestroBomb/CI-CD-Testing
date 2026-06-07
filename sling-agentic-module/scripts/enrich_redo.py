"""Re-enrichment runner for already-enriched FinderRestaurant docs.

Companion to `enrich_pending.py`. Where the pending runner targets docs
that have NEVER been enriched (missing `enriched_at`), this runner targets
docs that have ALREADY been enriched but on an OLD prompt schema, i.e.

    attributes.enrichment.enriched_at IS set
    AND attributes.enrichment.schema_version != SCHEMA_VERSION

Each successful re-enrich bumps `attributes.enrichment.schema_version`
to the current value, so the query naturally drains as the loop runs —
re-running the script is idempotent. As of v0 launch, SCHEMA_VERSION is
"v3" (Wave 3 — Indian context layer).

Usage (same flags as enrich_pending.py):
  python -m scripts.enrich_redo --google-only --limit 800 --rps 4
  python -m scripts.enrich_redo --google-only --limit 10 --rps 2 --dry-run

Reads ANTHROPIC_API_KEY (preferred) or GEMINI_API_KEY + MONGODB_URI from env.
"""
import argparse
import asyncio
import logging
import os
import sys
import time

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

from src.ingest.enrich_vibe import enrich_restaurant
from src.ingest.persist import attach_enrichment

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("enrich_redo")

SCHEMA_VERSION = "v6"  # v6 fields: allergen_signals, health_signals, must_try_dish, good_for_mood — re-enrich v5 docs


def _mongo_uri() -> str | None:
    return os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")


def _reviews_from_doc(doc: dict) -> tuple[list[str], list[str]]:
    """Mirror of enrich_pending._reviews_from_doc — keep in sync."""
    raw = doc.get("sources", {}).get("google", {}) or {}
    texts: list[str] = []
    ids: list[str] = []
    name = doc.get("name", "")
    area = doc.get("area", "Unknown")

    reviews = raw.get("reviews") or []
    for i, rv in enumerate(reviews[:6]):
        text = (rv.get("text") or "").strip()
        if text:
            texts.append(text[:500])
            ids.append(f"g-{raw.get('placeId', '')}-{i}")

    if raw.get("description"):
        texts.append(raw["description"].strip())

    cats = raw.get("categories") or []
    if cats:
        texts.append(f"Categories: {', '.join(cats[:6])}")

    if not texts:
        cuisines = ", ".join(doc.get("cuisines") or []) or "various dishes"
        price = doc.get("priceBand", "mid")
        if raw.get("rating"):
            texts.append(
                f"{name} in {area} is a {price} restaurant serving {cuisines}. "
                f"Rated {raw['rating']} from {raw.get('reviewCount', 0)} reviews."
            )
        else:
            texts.append(f"{name} in {area} serves {cuisines}.")

    return texts, ids


async def process_one(db, doc: dict, dry_run: bool) -> bool:
    reviews, ids = _reviews_from_doc(doc)
    name = doc.get("name", "?")
    area = doc.get("area", "?")
    attributes = (
        (doc.get("sources") or {}).get("google", {}).get("attributes")
    )
    histogram = (
        (doc.get("sources") or {}).get("google", {}).get("reviewHistogram")
    )
    try:
        # See enrich_pending.py — offload the sync SDK call to a thread so the
        # Semaphore-bound parallel coroutines actually run concurrently.
        attrs = await asyncio.to_thread(
            enrich_restaurant, name, area, reviews,
            review_ids=ids, attributes=attributes, histogram=histogram,
        )
    except Exception as e:
        log.warning("enrich failed for %s: %s", doc.get("finderSlug"), e)
        return False

    from src.ingest.price_fill import fill_price
    per, tier = fill_price(doc, attrs.price_per_head_inr, attrs.price_tier)
    attrs.price_per_head_inr = per
    attrs.price_tier = tier

    if dry_run:
        log.info(
            "DRY %s | %s | dishes=%s acts=%s aud=%s spec=%s amb=%s grp=%s conf=%.2f",
            doc.get("finderSlug"),
            name[:30],
            attrs.signature_dishes,
            attrs.activities,
            attrs.audience,
            attrs.specialty_cuisine,
            attrs.ambience,
            attrs.group_friendly,
            attrs.enrichment.confidence,
        )
        return True

    await attach_enrichment(db.finderrestaurants, doc["finderSlug"], attrs)
    return True


async def run(args):
    # Provider-aware key check
    provider = os.environ.get("ENRICH_PROVIDER", "anthropic").lower()
    needed_key = {
        "anthropic": "ANTHROPIC_API_KEY",
        "groq": "GROQ_API_KEY",
        "gemini": "GEMINI_API_KEY",
    }.get(provider, "ANTHROPIC_API_KEY")
    if not os.environ.get(needed_key):
        log.error("%s not set (ENRICH_PROVIDER=%s)", needed_key, provider)
        sys.exit(2)

    uri = _mongo_uri()
    if not uri:
        log.error("MONGODB_URI / MONGO_URL not set")
        sys.exit(2)

    client = AsyncIOMotorClient(uri, tlsCAFile=certifi.where(), serverSelectionTimeoutMS=15000)
    db = client.get_default_database()
    await db.command("ping")
    log.info("Mongo connected: db=%s", db.name)

    # Query: already enriched (enriched_at present) but on stale schema.
    # Bare-string equality on schema_version!=v2 catches both missing field
    # (legacy v1 docs) and any pre-release "v1.x" tags.
    query: dict = {
        "attributes.enrichment.enriched_at": {"$exists": True, "$ne": None},
        "$or": [
            {"attributes.enrichment.schema_version": {"$exists": False}},
            {"attributes.enrichment.schema_version": None},
            {"attributes.enrichment.schema_version": {"$ne": SCHEMA_VERSION}},
        ],
        "status": "active",
    }
    if args.area_regex:
        query["area"] = {"$regex": args.area_regex, "$options": "i"}
    if args.google_only:
        query["sources.google"] = {"$exists": True}
    if args.osm_only:
        query["sources.google"] = {"$exists": False}
        query["sources.osm"] = {"$exists": True}

    pending = await db.finderrestaurants.count_documents(query)
    log.info(
        "stale-schema docs matching query: %d (will process up to %d, target schema=%s)",
        pending, args.limit, SCHEMA_VERSION,
    )
    if pending == 0:
        log.info("nothing to do — catalog is already on schema %s", SCHEMA_VERSION)
        return

    docs = await db.finderrestaurants.find(query).limit(args.limit).to_list(length=None)
    log.info("loaded %d docs into memory; starting re-enrichment loop", len(docs))

    # See enrich_pending.py for the concurrency rationale — same pattern.
    delay = 1.0 / max(args.rps, 0.001)
    sem = asyncio.Semaphore(max(1, args.concurrency))
    n_done = 0
    n_ok = 0
    n_recovered = 0
    t0 = time.time()

    async def _bounded(doc):
        nonlocal n_done, n_ok, n_recovered
        async with sem:
            ok = await process_one(db, doc, dry_run=args.dry_run)
            if not ok:
                await asyncio.sleep(15)
                ok = await process_one(db, doc, dry_run=args.dry_run)
                if ok:
                    n_recovered += 1
            n_done += 1
            if ok:
                n_ok += 1
            if n_done % 25 == 0:
                elapsed = time.time() - t0
                rate = n_done / elapsed if elapsed > 0 else 0
                log.info(
                    "progress: %d/%d done (%.1f/s, %d ok, %d recovered)",
                    n_done, len(docs), rate, n_ok, n_recovered,
                )
            await asyncio.sleep(delay)
            return ok

    await asyncio.gather(*[_bounded(doc) for doc in docs])

    elapsed = time.time() - t0
    log.info(
        "=== DONE === re-enriched %d/%d in %.1fs (%.1f/s, recovered %d via retry)",
        n_ok, n_done, elapsed, n_done / elapsed if elapsed else 0, n_recovered,
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, default=800, help="Max docs per run")
    parser.add_argument("--rps", type=float, default=4.0, help="Inter-call sleep throttle (semaphore is primary concurrency control)")
    parser.add_argument("--concurrency", type=int, default=4, help="Max concurrent in-flight LLM calls (default 4)")
    parser.add_argument("--area-regex", help="Restrict to docs whose 'area' matches this regex")
    parser.add_argument("--google-only", action="store_true", help="Only re-enrich docs with sources.google data")
    parser.add_argument("--osm-only", action="store_true", help="Only re-enrich OSM-only docs")
    parser.add_argument("--dry-run", action="store_true", help="Call provider but don't write to Mongo")
    args = parser.parse_args()
    asyncio.run(run(args))


if __name__ == "__main__":
    main()

"""Vibe-enrichment runner for FinderRestaurant docs.

Walks Mongo docs that have NOT been enriched yet (missing
`attributes.enrichment.enrichedAt`), builds a review-text input from
whatever source data is available (Google description/about/categories,
OSM cuisines as fallback), and calls Gemini Flash to extract vibe attrs.

Usage:
  # Front-load Bandra/Khar to validate (~150 docs)
  python -m scripts.enrich_pending --area-regex 'Bandra|Khar' --limit 200

  # Front-load only Google-sourced docs (richer signal)
  python -m scripts.enrich_pending --google-only --limit 200

  # Full daily run (stays under Gemini free-tier ~1500/day)
  python -m scripts.enrich_pending --limit 1400

Reads GEMINI_API_KEY + MONGODB_URI from env (or .env).
Rate-limits: --rps controls calls per second (default 1.0 to stay
comfortably under Gemini Flash free tier 60 rpm).
"""
import argparse
import asyncio
import logging
import os
import re
import sys
import time
from datetime import datetime

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

from src.ingest.enrich_vibe import enrich_restaurant, enrich_rules_only
from src.ingest.persist import attach_enrichment

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("enrich")

# Rules-first gate: docs with fewer REAL Google reviews than this get the $0
# enrich_rules_only pass (no API call). The LLM's unique value is prose
# synthesis + judgment scores — which need review volume to mean anything.
ENRICH_MIN_REVIEWS = int(os.environ.get("ENRICH_MIN_REVIEWS", "4"))


def _mongo_uri() -> str | None:
    return os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")


def _reviews_from_doc(doc: dict) -> tuple[list[str], list[str]]:
    """Build review-text inputs + review id list from doc fields.

    Returns (texts, ids). Empty texts → enrich_restaurant returns no-reviews stub.

    Prefers (in order):
      1. sources.google.reviews[].text — actual customer voice (best signal)
      2. sources.google.description — gosom's 1-2 sentence summary
      3. sources.google.categories — multi-category list
      4. cuisines + rating + price — synthetic fallback for OSM-only docs
    """
    raw = doc.get("sources", {}).get("google", {}) or {}
    texts: list[str] = []
    ids: list[str] = []
    name = doc.get("name", "")
    area = doc.get("area", "Unknown")

    # 1. Real review snippets (best signal)
    reviews = raw.get("reviews") or []
    for i, rv in enumerate(reviews[:6]):
        text = (rv.get("text") or "").strip()
        if text:
            texts.append(text[:500])
            ids.append(f"g-{raw.get('placeId', '')}-{i}")

    # 2. Description (gosom summary)
    if raw.get("description"):
        texts.append(raw["description"].strip())

    # 3. Categories
    cats = raw.get("categories") or []
    if cats:
        texts.append(f"Categories: {', '.join(cats[:6])}")

    # 4. Synthetic fallback if nothing above (OSM-only docs)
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
    """Enrich one doc and persist. Returns True on success."""
    reviews, ids = _reviews_from_doc(doc)
    name = doc.get("name", "?")
    area = doc.get("area", "?")

    # Rules-first: too few real reviews → $0 derive_tags enrichment, no API.
    # `ids` counts ACTUAL Google review texts (the fallback description lines
    # carry no ids), so this gates on genuine review signal.
    if len(ids) < ENRICH_MIN_REVIEWS:
        attrs = enrich_rules_only(doc)
        from src.ingest.price_fill import fill_price
        per, tier = fill_price(doc, attrs.price_per_head_inr, attrs.price_tier)
        attrs.price_per_head_inr = per
        attrs.price_tier = tier
        if dry_run:
            log.info("DRY rules-only %s | %s | amb=%s reviews=%d",
                     doc.get("finderSlug"), name[:30], attrs.ambience, len(ids))
            return True
        await attach_enrichment(db.finderrestaurants, doc["finderSlug"], attrs)
        return True
    # Google ground-truth panel (parsed by parse_about during dedup). Absent on
    # most docs until the about-backfill runs — enrich degrades gracefully.
    attributes = (
        (doc.get("sources") or {}).get("google", {}).get("attributes")
    )
    # TRUE 1-5★ distribution — feeds review_synthesis majority-sentiment.
    histogram = (
        (doc.get("sources") or {}).get("google", {}).get("reviewHistogram")
    )
    try:
        # enrich_restaurant is synchronous and calls the Anthropic SDK which
        # blocks for ~2-3s per call. Running it directly in the async loop
        # would serialise everything regardless of Semaphore — the event loop
        # can't switch to another coroutine while the sync call is running.
        # asyncio.to_thread offloads to a thread pool so the loop stays
        # responsive and Semaphore(concurrency) actually parallelises.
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
        log.info("DRY %s | %s | amb=%s noise=%s bar=%s conf=%.2f",
                 doc.get("finderSlug"), name[:30], attrs.ambience, attrs.noise_level,
                 attrs.bar, attrs.enrichment.confidence)
        return True
    await attach_enrichment(db.finderrestaurants, doc["finderSlug"], attrs)
    return True


async def run(args):
    # Provider-aware key check (ENRICH_PROVIDER selects the LLM; default groq).
    provider = os.environ.get("ENRICH_PROVIDER", "groq").lower()
    key_var = {"openai": "OPENAI_API_KEY", "anthropic": "ANTHROPIC_API_KEY",
               "groq": "GROQ_API_KEY", "gemini": "GEMINI_API_KEY"}.get(provider)
    if key_var and not os.environ.get(key_var):
        log.error("%s not set (ENRICH_PROVIDER=%s). Add to sling-agentic-module/.env or export.",
                  key_var, provider)
        sys.exit(2)

    uri = _mongo_uri()
    if not uri:
        log.error("MONGODB_URI / MONGO_URL not set")
        sys.exit(2)

    client = AsyncIOMotorClient(uri, tlsCAFile=certifi.where(), serverSelectionTimeoutMS=15000)
    db = client.get_default_database()
    await db.command("ping")
    log.info("Mongo connected: db=%s", db.name)

    # Build query: missing enrichment.enriched_at
    # Field is snake_case in Mongo because Pydantic EnrichedAttributes uses
    # snake_case attrs and we write attrs.model_dump() directly (no by_alias).
    # An earlier version of this query used camelCase enrichedAt and matched
    # ZERO docs on the existence check — making the runner re-enrich every
    # Google doc repeatedly. Don't make that mistake again.
    query: dict = {
        "$or": [
            {"attributes.enrichment.enriched_at": {"$exists": False}},
            {"attributes.enrichment.enriched_at": None},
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
    log.info("pending docs matching query: %d (will process up to %d)", pending, args.limit)
    if pending == 0:
        log.info("nothing to do")
        return

    # Materialise upfront — Atlas times out idle cursors after ~10 min, and
    # our per-doc work (LLM call + throttle) easily exceeds that for big runs.
    docs = await db.finderrestaurants.find(query).limit(args.limit).to_list(length=None)
    log.info("loaded %d docs into memory; starting enrichment loop", len(docs))

    # Concurrent execution bounded by Semaphore(args.concurrency).
    # Anthropic SDK handles 429 rate-limit retries internally (max_retries=2,
    # exponential backoff). Rate-limited calls are NOT billed per Anthropic
    # policy — only successful completions are. After SDK exhausts retries,
    # process_one catches the exception and returns False; we then retry
    # ONCE more after a longer pause to recover any docs that fell through.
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
            # One-shot recovery for SDK-exhausted rate limits / transient errors.
            # process_one returns False when enrich_restaurant raised — the SDK
            # already tried 2x internally; this is our last attempt before
            # giving up on the doc.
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
            # Small inter-call sleep to smooth bursts; the semaphore is the
            # primary concurrency throttle, this just avoids stampedes when
            # many tasks finish in the same tick.
            await asyncio.sleep(delay)
            return ok

    await asyncio.gather(*[_bounded(doc) for doc in docs])

    elapsed = time.time() - t0
    log.info(
        "=== DONE === enriched %d/%d in %.1fs (%.1f/s, recovered %d via retry)",
        n_ok, n_done, elapsed, n_done / elapsed if elapsed else 0, n_recovered,
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--limit", type=int, default=1400, help="Max docs per run (default 1400; stays under Gemini Flash free-tier 1500/day)")
    parser.add_argument("--rps", type=float, default=1.0, help="Inter-call sleep throttle (per-task; semaphore is primary concurrency control)")
    parser.add_argument("--concurrency", type=int, default=4, help="Max concurrent in-flight LLM calls (default 4; Anthropic Tier-1 fits ~2, Tier-2 fits ~8)")
    parser.add_argument("--area-regex", help="Restrict to docs whose 'area' matches this regex (e.g. 'Bandra|Khar')")
    parser.add_argument("--google-only", action="store_true", help="Only enrich docs with sources.google data (richer signal)")
    parser.add_argument("--osm-only", action="store_true", help="Only enrich OSM-only docs")
    parser.add_argument("--dry-run", action="store_true", help="Call Gemini but don't write to Mongo")
    args = parser.parse_args()
    asyncio.run(run(args))


if __name__ == "__main__":
    main()

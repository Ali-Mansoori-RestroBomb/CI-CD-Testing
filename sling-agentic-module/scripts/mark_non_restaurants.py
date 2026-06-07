"""Soft-suppress docs in `finderrestaurants` that are clearly NOT restaurants.

⚠️  THE ONE RULE: only suppress a doc when EVERY one of its cuisines is a clearly
    non-food Google category (real estate, gym, salon, shop, bank, …) AND at
    least one is. A doc with ANY food-looking cuisine ("Cafe, Hardware store")
    stays. Empty / missing cuisines stay (unknown → don't over-exclude). This is
    exactly the `_is_food_doc` guard the live query path uses, so the cleanup
    can never drop a doc the query would have kept.

Symptom this fixes: a doc tagged "Real Estate Builders & Construction Company"
("What's Up Mumbai") ranked #2 for a pasta query. The query-time exclusion clause
keeps NEW results clean; this one-shot pass marks the existing offenders inactive
so they also drop out of any index/aggregation that ignores the cuisines clause.

SOFT + REVERSIBLE — mirrors the OSM-dedup pattern. We never hard-delete:

    status         -> "inactive"
    inactiveReason -> "non_restaurant"
    inactiveAt     -> utcnow

A later pass can un-suppress by clearing these fields.

NON-NEGOTIABLES:
  • Use the SAME `_is_food_doc` guard as the live query path (no second source
    of truth for "is this food?").
  • DRY-RUN FIRST: default mode counts + samples + writes NOTHING. The operator
    must pass `--apply` to write. (gosom scrape is live — do not run --apply
    without sign-off.)
"""
import argparse
import asyncio
import logging
import os
from datetime import datetime, timezone

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

from src.services.finder.orchestrator import _is_food_doc

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("mark_non_restaurants")

INACTIVE_REASON = "non_restaurant"


async def mark_non_restaurants(
    coll, *, dry_run: bool = True, limit: int | None = None
) -> dict:
    """Scan active docs; soft-suppress those whose cuisines are clearly non-food.

    Iterates docs with `status != "inactive"` that carry at least one cuisine
    (a doc with no cuisines can't be confidently classed non-food, so we skip it
    in the query for efficiency — `_is_food_doc` would keep it anyway). For each,
    apply `_is_food_doc`; when it returns False and NOT dry_run, issue exactly one
    update_one setting status/inactiveReason/inactiveAt.

    dry_run=True (default) detects + reports but writes NOTHING (suppressed=0).

    Returns {scanned, non_restaurants, suppressed} and logs a loud sample.
    """
    query = {
        "status": {"$ne": "inactive"},
        "cuisines": {"$exists": True, "$ne": []},
    }
    cursor = coll.find(query)
    if limit:
        cursor = cursor.limit(limit)
    docs = await cursor.to_list(length=None)

    scanned = 0
    non_restaurants = 0
    suppressed = 0
    sample: list[dict] = []

    for doc in docs:
        scanned += 1
        if _is_food_doc(doc):
            continue
        non_restaurants += 1
        if len(sample) < 20:
            sample.append(
                {
                    "id": str(doc["_id"]),
                    "name": doc.get("name"),
                    "area": doc.get("area"),
                    "cuisines": doc.get("cuisines"),
                }
            )
        if not dry_run:
            await coll.update_one(
                {"_id": doc["_id"]},
                {
                    "$set": {
                        "status": "inactive",
                        "inactiveReason": INACTIVE_REASON,
                        "inactiveAt": datetime.now(timezone.utc),
                    }
                },
            )
            suppressed += 1

    mode = "APPLY" if not dry_run else "DRY-RUN"
    log.info(
        "[%s] scanned=%d non_restaurants=%d suppressed=%d",
        mode,
        scanned,
        non_restaurants,
        suppressed,
    )
    if sample:
        log.info(
            "[%s] sample of docs that %s:",
            mode,
            "WOULD be suppressed" if dry_run else "were suppressed",
        )
        for s in sample:
            log.info(
                "  - %s (%s, %s)  cuisines=%s",
                s["name"],
                s["area"],
                s["id"],
                s["cuisines"],
            )
    if dry_run and non_restaurants:
        log.warning(
            "[DRY-RUN] %d non-restaurant doc(s) WOULD be suppressed. "
            "Re-run with --apply to write.",
            non_restaurants,
        )

    return {
        "scanned": scanned,
        "non_restaurants": non_restaurants,
        "suppressed": suppressed,
    }


async def main() -> None:
    parser = argparse.ArgumentParser(
        description="Soft-suppress clearly non-restaurant docs (real estate, gym, "
        "salon, shop, …) in finderrestaurants. Reversible, dry-run by default."
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="WRITE the suppressions. Default is DRY-RUN (writes nothing).",
    )
    parser.add_argument(
        "--limit", type=int, help="Cap the number of docs scanned (testing)."
    )
    args = parser.parse_args()

    mongo_uri = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")
    if not mongo_uri:
        from src.config.settings import settings

        mongo_uri = settings.mongodb_uri
    if not mongo_uri:
        parser.error("MONGODB_URI not set")

    client = AsyncIOMotorClient(mongo_uri, tlsCAFile=certifi.where())
    db = client.get_default_database()

    if not args.apply:
        log.warning("DRY-RUN mode — no writes. Pass --apply to suppress for real.")

    res = await mark_non_restaurants(
        db.finderrestaurants,
        dry_run=not args.apply,
        limit=args.limit,
    )
    log.info("done: %s", res)


if __name__ == "__main__":
    asyncio.run(main())

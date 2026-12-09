"""Zomato-link backfill for Google-sourced docs missing sources.zomato.

Roadmap A1.2. ~5,269 of our 5,959 Google docs have no Zomato link. Populating
sources.zomato.url unlocks two things with ZERO downstream code changes:
  • orchestrator._booking_urls already emits a DIRECT bookingUrls.zomato when
    sources.zomato.url exists (else the generic zomato_search fallback) — so the
    Action Sheet "Book on Zomato" button upgrades to a direct deep link.
  • scoring.cross_source_consensus counts sources-with-data, so a matched doc
    jumps 1-source → 2-source and gains ranking trust.

Strategy (actor = fatihtahta/zomato-scraper, $2.99/1k, includes PHONES):
  This actor takes Zomato URLs (startUrls) and returns a BULK list of
  restaurants with phone/geo/rating. So we:
    1. FETCH a bulk Mumbai Zomato list once via the actor (startUrls + limit).
    2. JOIN it OFFLINE to our catalog — phone-exact first (highest precision,
       we have ~5,954 phones), then geo≤250m + name≥85, then name+area.
    3. Write sources.zomato {url, rating, reviewCount, phone, matchedAt,
       matchConfidence, matchBasis} on the matched docs.
  A wrong link sends a diner to the wrong place, so matches below
  --min-confidence are skipped (the search fallback still works).

Usage:
  # validate the actor + matching on a small run (one URL, ~50 results)
  python -m scripts.backfill_zomato_urls --start-url "https://www.zomato.com/mumbai/restaurants" --limit 50 --dry-run

  # real run from a file of locality URLs (one per line), write matches
  python -m scripts.backfill_zomato_urls --start-urls-file mumbai_zomato_urls.txt --limit 8000 --apply

Reads APIFY_TOKEN, APIFY_ZOMATO_ACTOR, MONGODB_URI from env (.env).
"""
from __future__ import annotations

import argparse
import asyncio
import logging
import math
import os
import re
import sys
import time
from datetime import datetime, timezone
from typing import Optional

import certifi
from motor.motor_asyncio import AsyncIOMotorClient
from rapidfuzz import fuzz

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("backfill_zomato")

APIFY_ZOMATO_ACTOR = os.environ.get("APIFY_ZOMATO_ACTOR", "")
COST_PER_1K = float(os.environ.get("ZOMATO_COST_PER_1K", "3.0"))

NAME_RATIO_MIN = 85        # with geo confirmation
NAME_RATIO_MIN_NOGEO = 90  # without geo, demand a stronger name match
GEO_MAX_M = 250.0
DEFAULT_MIN_CONFIDENCE = 0.80


# ── helpers ────────────────────────────────────────────────────────────
def _mongo_uri() -> str | None:
    return os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")


def _norm_phone(s) -> Optional[str]:
    if not s:
        return None
    digits = re.sub(r"\D", "", str(s))
    return digits[-10:] if len(digits) >= 10 else None


def _norm_area(s: str) -> str:
    s = (s or "").lower()
    for suf in (" west", " east", " north", " south"):
        if s.endswith(suf):
            s = s[: -len(suf)]
    return s.strip()


def _haversine_m(lat1, lng1, lat2, lng2) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _zomato_path(url: str) -> str:
    """Normalise to the relative /mumbai/<slug>/info path our 690 existing docs
    store (orchestrator._booking_urls prepends the domain for relative paths)."""
    if not url:
        return url
    url = re.sub(r"^https?://(www\.)?zomato\.com", "", url)
    return url.split("?")[0].split("#")[0]


def _doc_coords(d: dict):
    geo = d.get("geo") or {}
    c = geo.get("coordinates") if isinstance(geo, dict) else None
    if c and len(c) == 2 and all(isinstance(x, (int, float)) for x in c):
        lng, lat = c  # GeoJSON [lng, lat]
        if lat != 0 and lng != 0:
            return lat, lng
    return None


def _num(*vals):
    for v in vals:
        if isinstance(v, (int, float)):
            return float(v)
        if isinstance(v, str):
            m = re.search(r"-?\d+(\.\d+)?", v)
            if m:
                return float(m.group(0))
    return None


# ── Apify: fetch the bulk Zomato list (fatihtahta/zomato-scraper) ───────
def _parse_candidate(it: dict) -> Optional[dict]:
    """Map one fatihtahta/zomato-scraper item → our candidate shape."""
    name = it.get("title") or it.get("name")
    url = it.get("url")
    if not (name and url):
        return None
    return {
        "name": str(name),
        "url": str(url),
        "phone": it.get("phone"),
        "lat": _num(it.get("latitude")),
        "lng": _num(it.get("longitude")),
        "rating": _num(it.get("rating")),
        "reviews": _num(it.get("rating_votes")),
        "address": it.get("address") or it.get("location") or "",
    }


def _fetch_zomato_bulk(start_urls: list[str], limit: int, token: str) -> list[dict]:
    """Run the actor over startUrls and return parsed candidates."""
    from apify_client import ApifyClient
    client = ApifyClient(token)
    actor = client.actor(APIFY_ZOMATO_ACTOR)
    # This actor takes startUrls as plain URL STRINGS (not {"url": ...} objects).
    run_input = {
        "startUrls": list(start_urls),
        "limit": limit,
        "proxyConfiguration": {"useApifyProxy": True},
    }
    log.info("apify: starting %s with %d startUrls, limit=%d", APIFY_ZOMATO_ACTOR, len(start_urls), limit)
    t0 = time.time()
    run = actor.call(run_input=run_input, timeout_secs=3600)
    if not run or run.get("status") != "SUCCEEDED":
        log.error("apify run failed: status=%s", (run or {}).get("status"))
        return []
    items = list(client.dataset(run["defaultDatasetId"]).iterate_items())
    out = [c for c in (_parse_candidate(it) for it in items) if c]
    log.info("apify: %d items (%d parseable) in %.0fs", len(items), len(out), time.time() - t0)
    return out


# ── offline match ──────────────────────────────────────────────────────
def _match(doc: dict, by_phone: dict, geo_cands: list[dict]) -> tuple[Optional[dict], float, str]:
    d_phone = _norm_phone((doc.get("sources", {}).get("google") or {}).get("phone"))
    if d_phone and d_phone in by_phone:
        return by_phone[d_phone], 0.99, "phone-exact"

    d_name = (doc.get("name") or "").lower()
    d_coords = _doc_coords(doc)
    d_area = _norm_area(doc.get("area") or "")
    best, best_conf, best_why = None, 0.0, ""
    for c in geo_cands:
        n = fuzz.token_set_ratio(d_name, c["name"].lower())
        if n < NAME_RATIO_MIN:
            continue
        dist = None
        if d_coords and c["lat"] and c["lng"]:
            dist = _haversine_m(d_coords[0], d_coords[1], c["lat"], c["lng"])
        if dist is not None and dist <= GEO_MAX_M:
            conf = min(0.98, n / 100.0 * (1.0 - dist / (GEO_MAX_M * 4)))
            why = f"name{n:.0f}+geo{dist:.0f}m"
        elif dist is None and n >= NAME_RATIO_MIN_NOGEO and d_area and d_area.split()[0] in (c["address"] or "").lower():
            conf, why = min(0.85, n / 100.0), f"name{n:.0f}+area"
        else:
            continue
        if conf > best_conf:
            best, best_conf, best_why = c, conf, why
    return best, best_conf, best_why


def _pending_filter(area):
    q = {"status": "active", "sources.google": {"$exists": True}, "sources.zomato": {"$exists": False}}
    if area:
        q["area"] = {"$regex": area, "$options": "i"}
    return q


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--start-url", action="append", default=[], help="Zomato URL (repeatable)")
    ap.add_argument("--start-urls-file", help="file with one Zomato URL per line")
    ap.add_argument("--limit", type=int, default=2000, help="max results per run (actor min 10)")
    ap.add_argument("--area", help="restrict OUR docs matched to this area regex")
    ap.add_argument("--min-confidence", type=float, default=DEFAULT_MIN_CONFIDENCE)
    ap.add_argument("--dry-run", action="store_true", help="fetch + match + report, NO writes")
    ap.add_argument("--apply", action="store_true", help="write matches to Mongo")
    ap.add_argument("--max-spend", type=float, default=10.0, help="hard USD ceiling")
    args = ap.parse_args()
    if not (args.dry_run or args.apply):
        ap.error("specify --dry-run or --apply")

    start_urls = list(args.start_url)
    if args.start_urls_file:
        start_urls += [l.strip() for l in open(args.start_urls_file) if l.strip() and not l.startswith("#")]
    if not start_urls:
        ap.error("no startUrls — pass --start-url or --start-urls-file")

    est = COST_PER_1K * (args.limit / 1000.0) * max(1, len(start_urls))
    log.info("estimated Apify cost: $%.2f (cap $%.2f)", est, args.max_spend)
    if est > args.max_spend:
        log.error("estimated cost exceeds --max-spend; aborting"); sys.exit(3)

    token = os.environ.get("APIFY_TOKEN")
    if not token or not APIFY_ZOMATO_ACTOR:
        log.error("APIFY_TOKEN / APIFY_ZOMATO_ACTOR not set"); sys.exit(2)

    cands = await asyncio.to_thread(_fetch_zomato_bulk, start_urls, args.limit, token)
    if not cands:
        log.error("no Zomato candidates fetched — check startUrls/actor"); sys.exit(4)
    by_phone = {p: c for c in cands if (p := _norm_phone(c["phone"]))}
    log.info("fetched %d candidates (%d with usable phone)", len(cands), len(by_phone))

    db = AsyncIOMotorClient(_mongo_uri(), tlsCAFile=certifi.where(), serverSelectionTimeoutMS=15000).get_default_database()
    await db.command("ping")
    pending = await db.finderrestaurants.find(
        _pending_filter(args.area),
        {"finderSlug": 1, "name": 1, "area": 1, "geo": 1, "sources.google.phone": 1},
    ).to_list(length=None)
    log.info("our docs missing sources.zomato: %d", len(pending))

    matched = skipped = written = 0
    now = datetime.now(timezone.utc)
    by_basis: dict[str, int] = {}
    for d in pending:
        c, conf, why = _match(d, by_phone, cands)
        if not c or conf < args.min_confidence:
            skipped += 1
            continue
        matched += 1
        by_basis[why.split("+")[0] if "+" in why else why] = by_basis.get(why.split("+")[0] if "+" in why else why, 0) + 1
        if args.apply:
            await db.finderrestaurants.update_one(
                {"finderSlug": d["finderSlug"]},
                {"$set": {"sources.zomato": {
                    "url": _zomato_path(c["url"]),
                    "rating": c.get("rating"),
                    "reviewCount": int(c["reviews"]) if c.get("reviews") else None,
                    "phone": c.get("phone"),
                    "matchedAt": now, "matchConfidence": round(conf, 3),
                    "matchBasis": why, "source": "apify-fatihtahta",
                }}},
            )
            written += 1
        if matched <= 12:
            log.info("  ✓ %.2f [%s] %s → %s", conf, why, d.get("name", "?")[:34], _zomato_path(c["url"]))

    log.info("=" * 60)
    log.info("=== %s === matched=%d (basis=%s) skipped=%d written=%d",
             "APPLIED" if args.apply else "DRY RUN", matched, by_basis, skipped, written)
    if matched:
        log.info("match rate vs pending: %.0f%%", 100 * matched / max(1, len(pending)))


if __name__ == "__main__":
    asyncio.run(main())

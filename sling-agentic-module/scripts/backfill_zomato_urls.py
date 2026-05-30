"""Zomato-link backfill for Google-sourced docs missing sources.zomato.

Roadmap A1.2. ~5,269 of our 5,959 Google docs have no Zomato link. Populating
sources.zomato.url unlocks two things with ZERO downstream code changes:
  • orchestrator._booking_urls already emits a DIRECT bookingUrls.zomato when
    sources.zomato.url exists (else the generic zomato_search fallback) — so the
    Action Sheet "Book on Zomato" button upgrades to a direct deep link.
  • scoring.cross_source_consensus counts sources-with-data, so a matched doc
    jumps 1-source → 2-source and gains ranking trust.

Why Apify (not a direct crawl like match_eazydiner): Zomato blocks crawlers
(Cloudflare, restrictive robots). An Apify Zomato actor proxies the search and
returns listing url + rating + reviewCount (+ coords/phone if available). This
mirrors backfill_phones.py's use of Apify for Google Places.

Matching (a WRONG link sends a diner to the wrong restaurant, so be strict):
  phone exact            → auto-accept (highest precision; we have ~5,954 phones)
  name≥85 AND geo≤250m   → accept           (we have ~5,957 geo coords)
  name≥90 AND area match → accept (no-coords candidates)
Below --min-confidence → skip (keep the existing search fallback).

Usage:
  python -m scripts.backfill_zomato_urls --dry-run           # no Apify, no writes
  python -m scripts.backfill_zomato_urls --limit 50          # small live test
  python -m scripts.backfill_zomato_urls --area Bandra
  python -m scripts.backfill_zomato_urls                      # full run (budget-gated)

Reads APIFY_TOKEN, APIFY_ZOMATO_ACTOR, MONGODB_URI from env (.env).

ADAPTER NOTE: Zomato actors are NOT standardized like the Google Places one.
The two functions marked `# >>> ADAPT` (build run input / parse a candidate)
are the only places to tweak for your chosen actor — the matching + writeback
below them are actor-agnostic.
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

APIFY_ZOMATO_ACTOR = os.environ.get("APIFY_ZOMATO_ACTOR", "")  # e.g. "your-org/zomato-scraper"
EST_COST_PER_DOC = float(os.environ.get("ZOMATO_COST_PER_DOC", "0.004"))

# Conservative thresholds — a wrong link is worse than no link.
NAME_RATIO_MIN = 85       # with geo confirmation
NAME_RATIO_MIN_NOGEO = 90  # without geo, demand a stronger name match
GEO_MAX_M = 250.0
DEFAULT_MIN_CONFIDENCE = 0.80


# ── helpers ────────────────────────────────────────────────────────────
def _mongo_uri() -> str | None:
    return os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")


def _norm_phone(s: str | None) -> str | None:
    if not s:
        return None
    digits = re.sub(r"\D", "", s)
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
    """Normalise to the relative /mumbai/<slug>/info path our existing 690 docs
    store (orchestrator._booking_urls prepends the domain for relative paths)."""
    if not url:
        return url
    url = re.sub(r"^https?://(www\.)?zomato\.com", "", url)
    url = url.split("?")[0].split("#")[0]
    return url


def _doc_coords(d: dict):
    geo = d.get("geo") or {}
    c = geo.get("coordinates") if isinstance(geo, dict) else None
    if c and len(c) == 2 and isinstance(c[0], (int, float)) and isinstance(c[1], (int, float)):
        lng, lat = c  # GeoJSON [lng, lat]
        if lat != 0 and lng != 0:
            return lat, lng
    return None


# ── Apify adapter — the ONLY actor-specific code ───────────────────────
def _run_apify(batch: list[dict], token: str) -> dict[str, list[dict]]:
    """Run the Zomato actor for a batch of our docs. Returns
    {finderSlug: [candidate_raw, ...]}. Each candidate_raw is whatever the
    actor emits; _parse_candidate normalises it below."""
    from apify_client import ApifyClient
    client = ApifyClient(token)
    actor = client.actor(APIFY_ZOMATO_ACTOR)

    # >>> ADAPT (1/2): build the actor's run input. Most Zomato actors take a
    # list of search terms or Zomato search URLs. We tag each with our slug so
    # we can map results back. Adjust the key names to your actor's schema.
    search_terms = [{"slug": d["finderSlug"],
                     "query": f"{d.get('name','')} {d.get('area','')} Mumbai".strip()}
                    for d in batch]
    run_input = {
        "search": [t["query"] for t in search_terms],
        "city": "mumbai",
        "maxItemsPerSearch": 3,
        "proxyConfiguration": {"useApifyProxy": True},
    }

    t0 = time.time()
    run = actor.call(run_input=run_input, timeout_secs=900)
    if not run or run.get("status") != "SUCCEEDED":
        log.error("apify run failed: status=%s", (run or {}).get("status"))
        return {}
    items = list(client.dataset(run["defaultDatasetId"]).iterate_items())
    log.info("apify: %d items in %.1fs (compute units=%.4f)",
             len(items), time.time() - t0, run.get("stats", {}).get("computeUnits", 0))

    # Group items back to our docs. If the actor echoes the search term we map
    # by fuzzy query; otherwise we hand ALL items to every doc in the batch and
    # let the strict matcher below sort it out (slower but safe for small batches).
    by_slug: dict[str, list[dict]] = {d["finderSlug"]: [] for d in batch}
    echoed = any(("searchString" in it or "query" in it) for it in items)
    if echoed:
        qmap = {t["query"].lower(): t["slug"] for t in search_terms}
        for it in items:
            q = (it.get("searchString") or it.get("query") or "").lower()
            slug = qmap.get(q)
            if slug:
                by_slug[slug].append(it)
            else:  # fallback: best query match
                best = max(qmap, key=lambda k: fuzz.token_set_ratio(q, k)) if qmap else None
                if best and fuzz.token_set_ratio(q, best) > 80:
                    by_slug[qmap[best]].append(it)
    else:
        for d in batch:
            by_slug[d["finderSlug"]] = items  # matcher filters by name+geo
    return by_slug


def _parse_candidate(it: dict) -> Optional[dict]:
    """# >>> ADAPT (2/2): normalise one actor item → {name,url,rating,reviews,
    lat,lng,phone}. Tries common key spellings; extend for your actor."""
    name = it.get("name") or it.get("title") or it.get("restaurantName")
    url = it.get("url") or it.get("link") or it.get("restaurantUrl") or it.get("permalink")
    if not (name and url):
        return None
    def num(*keys):
        for k in keys:
            v = it.get(k)
            if isinstance(v, (int, float)):
                return v
            if isinstance(v, str) and v.replace(".", "", 1).isdigit():
                return float(v)
        return None
    lat = num("lat", "latitude")
    lng = num("lng", "lon", "longitude")
    loc = it.get("location") or {}
    if lat is None and isinstance(loc, dict):
        lat, lng = loc.get("lat") or loc.get("latitude"), loc.get("lng") or loc.get("longitude")
    return {
        "name": name, "url": url,
        "rating": num("rating", "aggregateRating", "avgRating"),
        "reviews": num("reviewCount", "votes", "ratingCount", "totalRatings"),
        "lat": lat, "lng": lng,
        "phone": it.get("phone") or it.get("phoneNumber") or (it.get("contact") or {}).get("phone"),
    }


# ── strict matching ────────────────────────────────────────────────────
def _best_candidate(doc: dict, raws: list[dict]) -> tuple[Optional[dict], float, str]:
    """Pick the best Zomato candidate for our doc. Returns (cand, confidence, why)."""
    d_name = (doc.get("name") or "").lower()
    d_phone = _norm_phone((doc.get("sources", {}).get("google") or {}).get("phone"))
    d_coords = _doc_coords(doc)
    d_area = _norm_area(doc.get("area") or "")

    best, best_conf, best_why = None, 0.0, ""
    for raw in raws:
        c = _parse_candidate(raw)
        if not c:
            continue
        n_ratio = fuzz.token_set_ratio(d_name, c["name"].lower())

        # 1) phone exact → auto-accept
        if d_phone and _norm_phone(c.get("phone")) == d_phone:
            return c, 0.99, "phone-exact"

        # 2) name + geo
        dist = None
        if d_coords and c.get("lat") and c.get("lng"):
            dist = _haversine_m(d_coords[0], d_coords[1], c["lat"], c["lng"])
        if n_ratio >= NAME_RATIO_MIN and dist is not None and dist <= GEO_MAX_M:
            conf = min(0.98, n_ratio / 100.0 * (1.0 - dist / (GEO_MAX_M * 4)))
            if conf > best_conf:
                best, best_conf, best_why = c, conf, f"name{n_ratio:.0f}+geo{dist:.0f}m"
            continue

        # 3) name + area (no usable coords)
        if dist is None and n_ratio >= NAME_RATIO_MIN_NOGEO:
            # require area token overlap to avoid same-name-different-area
            if d_area and d_area.split()[0] in (c["name"] + " " + (c.get("url") or "")).lower():
                conf = min(0.85, n_ratio / 100.0)
                if conf > best_conf:
                    best, best_conf, best_why = c, conf, f"name{n_ratio:.0f}+area"
    return best, best_conf, best_why


def _pending_filter(area: str | None) -> dict:
    q: dict = {
        "status": "active",
        "sources.google": {"$exists": True},
        "sources.zomato": {"$exists": False},
    }
    if area:
        q["area"] = {"$regex": area, "$options": "i"}
    return q


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--area")
    ap.add_argument("--limit", type=int, default=600)
    ap.add_argument("--batch-size", type=int, default=50)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--max-spend", type=float, default=5.0)
    ap.add_argument("--min-confidence", type=float, default=DEFAULT_MIN_CONFIDENCE)
    args = ap.parse_args()

    uri = _mongo_uri()
    if not uri:
        log.error("MONGODB_URI not set"); sys.exit(2)
    db = AsyncIOMotorClient(uri, tlsCAFile=certifi.where(), serverSelectionTimeoutMS=15000).get_default_database()
    await db.command("ping")
    log.info("mongo connected: db=%s", db.name)

    pending = await db.finderrestaurants.find(
        _pending_filter(args.area),
        {"finderSlug": 1, "name": 1, "area": 1, "geo": 1, "sources.google.phone": 1},
    ).limit(args.limit).to_list(length=None)
    log.info("Google docs missing sources.zomato: %d (processing up to %d)", len(pending), args.limit)
    if not pending:
        log.info("nothing to do — every Google doc already has a Zomato link"); return

    est = EST_COST_PER_DOC * len(pending)
    log.info("estimated Apify cost: $%.2f (cap $%.2f)", est, args.max_spend)
    if est > args.max_spend:
        log.error("estimated cost exceeds --max-spend; aborting"); sys.exit(3)

    if args.dry_run:
        log.info("=== DRY RUN === no Apify, no writes. Sample queries:")
        for d in pending[:10]:
            log.info("  would search: %s | %s", d.get("name", "?")[:40], d.get("area", "?"))
        return

    token = os.environ.get("APIFY_TOKEN")
    if not token:
        log.error("APIFY_TOKEN not set"); sys.exit(2)
    if not APIFY_ZOMATO_ACTOR:
        log.error("APIFY_ZOMATO_ACTOR not set (e.g. 'your-org/zomato-scraper')"); sys.exit(2)

    matched = skipped = 0
    now = datetime.now(timezone.utc)
    batches = [pending[i:i + args.batch_size] for i in range(0, len(pending), args.batch_size)]
    log.info("processing %d batches of up to %d", len(batches), args.batch_size)

    for bi, batch in enumerate(batches, 1):
        log.info("── batch %d/%d (%d docs) ──", bi, len(batches), len(batch))
        cands_by_slug = await asyncio.to_thread(_run_apify, batch, token)
        for d in batch:
            cand, conf, why = _best_candidate(d, cands_by_slug.get(d["finderSlug"], []))
            if not cand or conf < args.min_confidence:
                skipped += 1
                continue
            await db.finderrestaurants.update_one(
                {"finderSlug": d["finderSlug"]},
                {"$set": {"sources.zomato": {
                    "url": _zomato_path(cand["url"]),
                    "rating": cand.get("rating"),
                    "reviewCount": int(cand["reviews"]) if cand.get("reviews") else None,
                    "matchedAt": now,
                    "matchConfidence": round(conf, 3),
                    "matchBasis": why,
                    "source": "apify",
                }}},
            )
            matched += 1
            log.info("  ✓ %.2f [%s] %s → %s", conf, why, d.get("name", "?")[:34], _zomato_path(cand["url"]))
        if bi < len(batches):
            await asyncio.sleep(2)

    log.info("=" * 60)
    log.info("=== DONE === matched=%d  skipped(low-confidence/no-cand)=%d", matched, skipped)
    after = await db.finderrestaurants.count_documents(
        {"status": "active", "sources.google": {"$exists": True}, "sources.zomato": {"$exists": True}})
    total = await db.finderrestaurants.count_documents(
        {"status": "active", "sources.google": {"$exists": True}})
    log.info("Zomato coverage now: %d/%d (%.1f%%)", after, total, 100 * after / total)


if __name__ == "__main__":
    asyncio.run(main())

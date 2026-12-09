"""Apify Zomato actor as a per-area fallback. Hard $3 spend cap.

Called by seed_mumbai_catalog when cloudscraper + playwright both fail
for an area. Tracks running spend in /tmp/apify-spend.json and refuses
to run if cumulative spend would exceed the cap.

Per v0-ranking-spec.md §"Data sources & pipeline", this is the last
resort — free-tier paths should handle >95% of areas, and Apify only
kicks in on the few that Cloudflare actively blocks.

Promoted listings are filtered the same way as the free path — caller
should pipe results through promo_filter.is_promoted before persist.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from src.ingest.promo_filter import is_promoted
from src.ingest.schemas import IngestedRestaurant

log = logging.getLogger(__name__)

# Hard ceiling on cumulative Apify spend across the citywide scrape.
SPEND_CAP_USD = 3.0

# Spend tracker file — JSON dict {"spend_usd": float, "runs": [...]}.
SPEND_FILE = Path(os.environ.get("APIFY_SPEND_FILE", "/tmp/apify-spend.json"))

# Per-area estimated cost of one zomato actor run (compute-units × CU rate).
# The apify/zomato-scraper actor averages ~0.04 USD per area for limit=100.
# We round generously upward so the cap is conservative.
ESTIMATED_COST_PER_RUN_USD = 0.05

# Apify actor IDs — kept as constants so they're trivial to swap if the
# preferred actor changes.
ZOMATO_ACTOR_ID = os.environ.get("APIFY_ZOMATO_ACTOR_ID", "apify/zomato-scraper")


async def apify_zomato_fallback(area: str, limit: int = 100) -> list[IngestedRestaurant]:
    """Run the Apify Zomato actor for one area. Returns [] on any failure.

    Side-effects:
      - Updates /tmp/apify-spend.json with the run cost estimate.
      - Refuses to run when SPEND_CAP_USD would be exceeded.
    """
    token = os.environ.get("APIFY_TOKEN")
    if not token:
        log.warning("APIFY_TOKEN missing — no fallback available for %s", area)
        return []

    if _spend_cap_exceeded():
        log.warning(
            "[apify:%s] spend cap $%.2f reached — skipping fallback",
            area, SPEND_CAP_USD,
        )
        return []

    try:
        from apify_client import ApifyClient  # type: ignore
    except ImportError:
        log.warning("apify-client not installed — fallback unavailable")
        return []

    url = f"https://www.zomato.com/mumbai/{area.lower().replace(' ', '-')}-restaurants"
    actor_input = {
        "startUrls": [{"url": url}],
        "maxItems": limit,
        "proxyConfiguration": {"useApifyProxy": True},
    }

    log.info("[apify:%s] starting actor=%s limit=%d", area, ZOMATO_ACTOR_ID, limit)

    def _run_actor_sync() -> list[dict]:
        client = ApifyClient(token)
        run = client.actor(ZOMATO_ACTOR_ID).call(run_input=actor_input, timeout_secs=300)
        if not run:
            return []
        dataset_id = run.get("defaultDatasetId")
        if not dataset_id:
            return []
        items = list(client.dataset(dataset_id).iterate_items())
        return items

    try:
        items = await asyncio.to_thread(_run_actor_sync)
    except Exception as e:
        log.warning("[apify:%s] actor run failed: %s", area, e)
        return []

    # Track spend AFTER successful invocation. Even a no-result run costs
    # compute, so we record on any non-exception completion.
    _record_run(area, ESTIMATED_COST_PER_RUN_USD)

    records: list[IngestedRestaurant] = []
    for raw in items:
        r = _apify_item_to_ingested(raw, area)
        if r is None:
            continue
        if is_promoted(r, "zomato"):
            continue
        records.append(r)

    log.info("[apify:%s] %d records (after promo filter)", area, len(records))
    return records


# ---------------------------------------------------------------------------
# Spend tracking
# ---------------------------------------------------------------------------

def _read_spend() -> dict:
    try:
        if not SPEND_FILE.exists():
            return {"spend_usd": 0.0, "runs": []}
        return json.loads(SPEND_FILE.read_text())
    except Exception as e:
        log.warning("apify spend file read failed: %s — treating as $0", e)
        return {"spend_usd": 0.0, "runs": []}


def _spend_cap_exceeded() -> bool:
    state = _read_spend()
    current = float(state.get("spend_usd", 0.0))
    # Block if even one more run would tip us over the cap.
    return (current + ESTIMATED_COST_PER_RUN_USD) > SPEND_CAP_USD


def _record_run(area: str, cost_usd: float) -> None:
    state = _read_spend()
    state["spend_usd"] = float(state.get("spend_usd", 0.0)) + float(cost_usd)
    runs = state.get("runs") or []
    runs.append({
        "area": area,
        "cost_usd": cost_usd,
        "at": datetime.now(timezone.utc).isoformat(),
    })
    # Keep only the most recent 200 entries.
    state["runs"] = runs[-200:]
    try:
        SPEND_FILE.write_text(json.dumps(state, indent=2))
    except Exception as e:
        log.warning("apify spend file write failed: %s", e)


# ---------------------------------------------------------------------------
# Apify item → IngestedRestaurant
# ---------------------------------------------------------------------------

def _apify_item_to_ingested(raw: dict, area: str) -> Optional[IngestedRestaurant]:
    if not isinstance(raw, dict):
        return None
    name = (raw.get("name") or raw.get("title") or "").strip()
    if not name:
        return None
    url = raw.get("url") or raw.get("link") or ""
    source_id = (
        raw.get("zomatoId")
        or raw.get("id")
        or _slug_from_url(url)
        or name.lower().replace(" ", "-")
    )
    cuisines = raw.get("cuisines") or []
    if isinstance(cuisines, str):
        cuisines = [c.strip() for c in cuisines.split(",") if c.strip()]
    rating = _coerce_float(raw.get("rating"))
    review_count = _coerce_int(raw.get("reviewCount") or raw.get("review_count"))
    cost_for_two = _coerce_int(raw.get("costForTwo") or raw.get("cost_for_two"))
    per_head = cost_for_two // 2 if cost_for_two else None

    lat = _coerce_float(raw.get("latitude") or raw.get("lat")) or 0.0
    lng = _coerce_float(raw.get("longitude") or raw.get("lng")) or 0.0

    is_promoted_flag = bool(
        raw.get("isPromoted") or raw.get("is_promoted") or raw.get("promoted")
    )

    return IngestedRestaurant(
        name=name,
        area=area,
        city="mumbai",
        lat=lat,
        lng=lng,
        cuisines=cuisines,
        per_head_inr=per_head,
        rating=rating,
        review_count=review_count,
        source="zomato",
        source_id=str(source_id)[:64],
        raw={
            "url": url,
            "address": raw.get("address") or "",
            "is_promoted": is_promoted_flag,
            "_extractor": "apify",
        },
    )


def _coerce_float(v):
    try:
        if v is None or v == "":
            return None
        return float(v)
    except (TypeError, ValueError):
        return None


def _coerce_int(v):
    try:
        if v is None or v == "":
            return None
        return int(float(v))
    except (TypeError, ValueError):
        return None


def _slug_from_url(url: str) -> str:
    import re
    m = re.search(r"/restaurants/([^/?#]+)", url)
    return m.group(1) if m else ""

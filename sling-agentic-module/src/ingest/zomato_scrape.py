"""Zomato scraping — multi-tier fallback against Cloudflare.

Tier 1: cloudscraper (no browser, fastest, sometimes blocked)
Tier 2: playwright-stealth (real browser, slower, almost always works)
Tier 3: Apify fallback (paid, last resort — caller's choice, see
        apify_fallback.apify_zomato_fallback)

Once we have HTML, ScrapegraphAI + Claude Haiku extracts the listing
data into IngestedRestaurant. As a defensive fallback, when SGAI is
unavailable or fails, the legacy BeautifulSoup JSON-LD parser still
runs so we degrade gracefully instead of returning empty lists.

Per v0-ranking-spec.md, paid/promoted listings are dropped at the
record level so they never enter the catalog with paid-rank bias.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from typing import Iterator, Optional

from bs4 import BeautifulSoup

from src.ingest.promo_filter import is_promoted
from src.ingest.schemas import IngestedRestaurant

log = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Public entry points
# ---------------------------------------------------------------------------

async def scrape_zomato_area(area: str, limit: int = 100) -> list[IngestedRestaurant]:
    """Scrape one Mumbai area's Zomato listing page end-to-end.

    Returns a list of IngestedRestaurant with promoted listings filtered
    out. May return an empty list when Cloudflare blocks both free tiers —
    the caller (seed_mumbai_catalog) decides whether to attempt the Apify
    fallback at that point.
    """
    url = _zomato_url_for_area(area)
    html = await _fetch_with_fallback(url)
    if not html:
        log.warning("[zomato:%s] free path failed (cloudscraper + stealth) — no HTML", area)
        return []

    records = await _extract_records(html, area, limit=limit)

    # Strip promoted listings BEFORE persist — paid never enters the catalog.
    pre_count = len(records)
    records = [r for r in records if not is_promoted(r, "zomato")]
    dropped = pre_count - len(records)
    if dropped:
        log.info("[zomato:%s] dropped %d promoted listings", area, dropped)

    return records[:limit]


# ---------------------------------------------------------------------------
# Tier 1+2 fetcher
# ---------------------------------------------------------------------------

async def _fetch_with_fallback(url: str) -> Optional[str]:
    """Try cloudscraper first, then playwright-stealth. Returns HTML or None."""
    # Tier 1: cloudscraper (no browser)
    html = await asyncio.to_thread(_fetch_cloudscraper, url)
    if html:
        return html

    # Tier 2: playwright-stealth (real Chromium)
    html = await _fetch_playwright_stealth(url)
    if html:
        return html

    return None


def _fetch_cloudscraper(url: str) -> Optional[str]:
    """Synchronous cloudscraper call — wrapped in to_thread by the caller."""
    try:
        import cloudscraper  # type: ignore
    except ImportError:
        log.warning("cloudscraper not installed — skipping tier 1")
        return None

    try:
        scraper = cloudscraper.create_scraper(
            browser={"browser": "chrome", "platform": "darwin", "desktop": True}
        )
        resp = scraper.get(url, timeout=20)
        if resp.status_code == 200 and len(resp.text) > 5000:
            log.info("cloudscraper OK (%d bytes) for %s", len(resp.text), url)
            return resp.text
        log.warning(
            "cloudscraper non-OK: status=%d len=%d for %s",
            resp.status_code, len(resp.text), url,
        )
    except Exception as e:
        log.warning("cloudscraper failed for %s: %s", url, e)
    return None


async def _fetch_playwright_stealth(url: str) -> Optional[str]:
    """Tier 2: real Chromium with stealth tweaks."""
    try:
        from playwright.async_api import async_playwright
    except ImportError:
        log.warning("playwright not installed — skipping tier 2")
        return None

    # playwright-stealth 2.x exposes Stealth() class; older versions
    # exposed stealth_async(page). Support both for compatibility.
    stealth_apply = _resolve_stealth_api()

    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(
                headless=True,
                args=[
                    "--disable-blink-features=AutomationControlled",
                    "--no-sandbox",
                ],
            )
            ctx = await browser.new_context(
                user_agent=(
                    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/124.0.0.0 Safari/537.36"
                ),
                viewport={"width": 1366, "height": 900},
                locale="en-IN",
                timezone_id="Asia/Kolkata",
            )
            page = await ctx.new_page()
            try:
                if stealth_apply is not None:
                    await stealth_apply(page)
            except Exception as e:
                log.debug("stealth apply skipped: %s", e)
            await page.goto(url, timeout=30000, wait_until="domcontentloaded")
            # Let lazy-load + Cloudflare challenge settle.
            await page.wait_for_timeout(3000)
            html = await page.content()
            await browser.close()
            if html and len(html) > 5000:
                log.info("playwright-stealth OK (%d bytes) for %s", len(html), url)
                return html
            log.warning("playwright-stealth returned short HTML (%d) for %s", len(html or ""), url)
    except Exception as e:
        log.warning("playwright-stealth failed for %s: %s", url, e)
    return None


def _resolve_stealth_api():
    """Return a coroutine `apply(page)` regardless of playwright-stealth version."""
    try:
        # 2.x API
        from playwright_stealth import Stealth  # type: ignore

        async def _apply(page):
            try:
                await Stealth().apply_stealth_async(page)
            except AttributeError:
                # Some 2.x builds expose apply_async or apply
                fn = getattr(Stealth(), "apply_async", None) or getattr(Stealth(), "apply", None)
                if fn is None:
                    return
                res = fn(page)
                if asyncio.iscoroutine(res):
                    await res

        return _apply
    except ImportError:
        pass
    try:
        # legacy 1.x API
        from playwright_stealth import stealth_async  # type: ignore
        return stealth_async
    except ImportError:
        return None


# ---------------------------------------------------------------------------
# Extraction — ScrapegraphAI primary, BS4 JSON-LD fallback
# ---------------------------------------------------------------------------

async def _extract_records(html: str, area: str, limit: int) -> list[IngestedRestaurant]:
    """Extract restaurant records from HTML using SGAI, falling back to JSON-LD."""
    records: list[IngestedRestaurant] = []

    # Primary: ScrapegraphAI + Claude Haiku
    try:
        sgai_records = await asyncio.to_thread(_extract_with_scrapegraphai, html, area)
        for raw in sgai_records[:limit]:
            r = _sgai_to_ingested(raw, area)
            if r is not None:
                records.append(r)
        if records:
            log.info("[zomato:%s] SGAI extracted %d records", area, len(records))
            return records
    except Exception as e:
        log.warning("[zomato:%s] SGAI extraction failed: %s — falling back to JSON-LD", area, e)

    # Fallback: BeautifulSoup JSON-LD parse (legacy path)
    records = list(parse_listing_page(html, area=area))
    log.info("[zomato:%s] JSON-LD fallback extracted %d records", area, len(records))
    return records


def _extract_with_scrapegraphai(html: str, area: str) -> list[dict]:
    """Synchronous SGAI call — wrapped in to_thread by the caller.

    Cost estimate: ~$0.001 per area (one Haiku call per Zomato listing page),
    so ~$0.10 for the full 90-area citywide scrape.
    """
    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        raise RuntimeError("ANTHROPIC_API_KEY missing — SGAI cannot extract")

    try:
        from scrapegraphai.graphs import SmartScraperGraph  # type: ignore
    except ImportError as e:
        # SGAI 1.76 has a known langchain_community incompatibility that
        # surfaces as ImportError on SmartScraperGraph. We degrade to the
        # JSON-LD fallback in that case — it covers Zomato listing pages
        # cleanly today (verified 2026-05-28).
        raise RuntimeError(f"scrapegraphai unavailable: {e}")

    model_id = os.environ.get("PRIMARY_MODEL", "claude-haiku-4-5-20251001")
    config = {
        "llm": {
            "api_key": api_key,
            "model": f"anthropic/{model_id}",
        },
        "verbose": False,
        "headless": True,
    }

    prompt = (
        "Extract the list of restaurants from this Zomato listing page for "
        f"the area '{area}', Mumbai. For each restaurant, return a JSON object "
        "with these keys: "
        "name (string), address (string), cuisines (list of strings), "
        "per_head_inr (integer — average cost for two divided by two, or null), "
        "rating (float, or null), review_count (integer, or null), "
        "is_promoted (boolean — true if marked 'Promoted', 'Sponsored', "
        "or 'Featured' on the card; false otherwise), "
        "zomato_url (string — absolute URL to the restaurant page). "
        "Return ONLY a JSON object with a top-level key 'restaurants' that "
        "maps to the list. No prose."
    )

    graph = SmartScraperGraph(prompt=prompt, source=html, config=config)
    result = graph.run()

    # SGAI's output shape varies — try common patterns.
    if isinstance(result, dict):
        if isinstance(result.get("restaurants"), list):
            return result["restaurants"]
        # Some versions wrap one level deeper.
        for v in result.values():
            if isinstance(v, list):
                return v
        # Single restaurant returned as dict — wrap.
        return [result]
    if isinstance(result, list):
        return result
    return []


def _sgai_to_ingested(raw: dict, area: str) -> Optional[IngestedRestaurant]:
    """Convert an SGAI-extracted record into IngestedRestaurant.

    SGAI doesn't give us geo coordinates from a listing page, but we
    don't need them for ingestion-time dedup against Google (Google
    records carry coords) — area+name is sufficient when geo missing.
    To keep the schema happy (lat/lng required), we use 0/0 for SGAI-
    only records and rely on dedup to merge them onto Google's coords.
    """
    if not isinstance(raw, dict):
        return None
    name = (raw.get("name") or "").strip()
    if not name:
        return None
    url = raw.get("zomato_url") or raw.get("url") or ""
    source_id = _slug_from_url(url) or name.lower().replace(" ", "-")
    cuisines = raw.get("cuisines")
    if isinstance(cuisines, str):
        cuisines = [c.strip() for c in cuisines.split(",") if c.strip()]
    elif not isinstance(cuisines, list):
        cuisines = []

    rating = _coerce_float(raw.get("rating"))
    review_count = _coerce_int(raw.get("review_count"))
    per_head = _coerce_int(raw.get("per_head_inr"))

    # is_promoted carried on .raw so promo_filter can detect it on the
    # IngestedRestaurant model_dump (which exposes .raw).
    is_promoted_flag = bool(raw.get("is_promoted"))

    return IngestedRestaurant(
        name=name,
        area=area,
        city="mumbai",
        lat=0.0,
        lng=0.0,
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
            "_extractor": "scrapegraphai",
        },
    )


def _coerce_float(v) -> Optional[float]:
    try:
        if v is None or v == "":
            return None
        return float(v)
    except (TypeError, ValueError):
        return None


def _coerce_int(v) -> Optional[int]:
    try:
        if v is None or v == "":
            return None
        return int(float(v))
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------------------
# Legacy JSON-LD fallback (kept for graceful degradation when SGAI fails)
# ---------------------------------------------------------------------------

def parse_listing_page(html: str, area: str) -> Iterator[IngestedRestaurant]:
    """JSON-LD parser — primary fallback when SGAI is unavailable.

    Handles both shapes Zomato emits:
      - Top-level @type=Restaurant (older pages)
      - @type=ItemList with itemListElement[].item.@type=Restaurant
        (current listing pages, 2026-05+)

    Geo coordinates are NOT present on listing pages — we emit lat=0/lng=0
    so the schema accepts the record, and rely on dedup to merge these
    onto Google's coords-bearing records by name + area.
    """
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(tag.string or "{}")
        except json.JSONDecodeError:
            continue
        blocks = data if isinstance(data, list) else [data]
        for block in blocks:
            # Path A: top-level Restaurant
            if isinstance(block, dict) and block.get("@type") == "Restaurant":
                rec = _restaurant_from_jsonld(block, area)
                if rec is not None:
                    yield rec
            # Path B: ItemList with nested Restaurant items (current shape)
            elif isinstance(block, dict) and block.get("@type") == "ItemList":
                for el in block.get("itemListElement", []) or []:
                    item = (el.get("item") or {}) if isinstance(el, dict) else {}
                    if item.get("@type") == "Restaurant":
                        rec = _restaurant_from_jsonld(item, area)
                        if rec is not None:
                            yield rec


def _restaurant_from_jsonld(item: dict, area: str) -> Optional[IngestedRestaurant]:
    """Build an IngestedRestaurant from one JSON-LD Restaurant object.

    Returns None for malformed entries. Tolerates missing geo (listing
    pages don't include coords) by falling back to lat=0/lng=0 — the
    dedup pass merges these onto coords-bearing Google records.
    """
    name = (item.get("name") or "").strip()
    if not name:
        return None
    addr = item.get("address") or {}
    if not isinstance(addr, dict):
        addr = {}
    geo = item.get("geo") or {}
    if not isinstance(geo, dict):
        geo = {}
    agg = item.get("aggregateRating") or {}
    if not isinstance(agg, dict):
        agg = {}
    url = item.get("url") or ""

    try:
        lat = float(geo["latitude"]) if geo.get("latitude") not in (None, "") else 0.0
    except (TypeError, ValueError):
        lat = 0.0
    try:
        lng = float(geo["longitude"]) if geo.get("longitude") not in (None, "") else 0.0
    except (TypeError, ValueError):
        lng = 0.0

    try:
        rating = float(agg.get("ratingValue")) if agg.get("ratingValue") else None
    except (TypeError, ValueError):
        rating = None

    review_count = None
    rc_raw = agg.get("reviewCount")
    if rc_raw is not None:
        try:
            # Zomato sometimes returns "5,218" — strip commas.
            review_count = int(str(rc_raw).replace(",", ""))
        except (TypeError, ValueError):
            review_count = None

    cuisines = [
        s.strip()
        for s in (item.get("servesCuisine") or "").split(",")
        if s.strip()
    ]

    source_id = _slug_from_url(url) or name.lower().replace(" ", "-")

    return IngestedRestaurant(
        name=name,
        area=addr.get("addressLocality") or area,
        city="mumbai",
        lat=lat,
        lng=lng,
        cuisines=cuisines,
        rating=rating,
        review_count=review_count,
        source="zomato",
        source_id=str(source_id)[:64],
        raw={
            "url": url,
            "address": addr.get("streetAddress") or "",
            "facets": {},
            "_extractor": "jsonld",
            # JSON-LD never carries an explicit promo flag — defaults False.
        },
    )


def _slug_from_url(url: str) -> str:
    m = re.search(r"/restaurants/([^/?#]+)", url)
    return m.group(1) if m else ""


def _slugify_area(area: str) -> str:
    return re.sub(r"\s+", "-", area.lower().strip())


def _zomato_url_for_area(area: str) -> str:
    return f"https://www.zomato.com/mumbai/{_slugify_area(area)}-restaurants"


# ---------------------------------------------------------------------------
# Back-compat shim — seed_mumbai_catalog.py historically called this directly.
# Kept so any external callers / tests don't break.
# ---------------------------------------------------------------------------

async def scrape_with_playwright(url: str) -> str:
    """Legacy alias used by older seed scripts. Use scrape_zomato_area instead."""
    html = await _fetch_playwright_stealth(url)
    return html or ""

"""Zomato listing scraper.

Open-source approach via BeautifulSoup against rendered HTML.
For pages requiring JS, fall back to Playwright (see scrape_with_playwright).
"""
import json
import re
from typing import Iterator
from bs4 import BeautifulSoup
from src.ingest.schemas import IngestedRestaurant


def parse_listing_page(html: str, area: str) -> Iterator[IngestedRestaurant]:
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(tag.string or "{}")
        except json.JSONDecodeError:
            continue
        items = data if isinstance(data, list) else [data]
        for item in items:
            if item.get("@type") != "Restaurant":
                continue
            name = item.get("name")
            addr = item.get("address", {}) or {}
            geo = item.get("geo", {}) or {}
            agg = item.get("aggregateRating", {}) or {}
            url = item.get("url") or ""
            if not (name and geo.get("latitude") and geo.get("longitude")):
                continue
            yield IngestedRestaurant(
                name=name,
                area=addr.get("addressLocality") or area,
                city="mumbai",
                lat=float(geo["latitude"]),
                lng=float(geo["longitude"]),
                cuisines=[s.strip() for s in (item.get("servesCuisine") or "").split(",") if s.strip()],
                rating=float(agg.get("ratingValue", 0)) or None,
                review_count=int(agg.get("reviewCount", 0)) or None,
                source="zomato",
                source_id=_slug_from_url(url) or name,
                raw={"url": url, "facets": {}}
            )


def _slug_from_url(url: str) -> str:
    m = re.search(r"/restaurants/([^/?#]+)", url)
    return m.group(1) if m else ""


async def scrape_with_playwright(url: str) -> str:
    """Fallback: render Zomato page in headless Chromium and return HTML."""
    from playwright.async_api import async_playwright
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(user_agent="Mozilla/5.0")
        await page.goto(url, wait_until="networkidle", timeout=30_000)
        html = await page.content()
        await browser.close()
        return html

"""Google Maps scraper wrapper.

Calls the gosom/google-maps-scraper binary (or a Playwright fallback)
and converts its JSON output to IngestedRestaurant.

This is gray-area per Google ToS. See spec §9 risk acknowledgement.
"""
import json
import subprocess
from typing import Iterator
from src.ingest.schemas import IngestedRestaurant

BIN = "google-maps-scraper"  # adjust if installed elsewhere


def scrape(query: str, limit: int = 50) -> list[IngestedRestaurant]:
    result = subprocess.run(
        [BIN, "-input", query, "-results", str(limit), "-json"],
        capture_output=True, text=True, timeout=600, check=True
    )
    data = json.loads(result.stdout)
    return list(parse_scraper_output(data))


def parse_scraper_output(items: list[dict]) -> Iterator[IngestedRestaurant]:
    for it in items:
        name = it.get("title") or it.get("name")
        lat, lng = it.get("latitude"), it.get("longitude")
        if not (name and lat and lng):
            continue
        place_id = it.get("place_id") or it.get("placeId") or it.get("data_id")
        if not place_id:
            continue
        yield IngestedRestaurant(
            name=name,
            area=it.get("neighborhood") or it.get("address", "Unknown").split(",")[0],
            city="mumbai",
            lat=float(lat),
            lng=float(lng),
            cuisines=[c.strip() for c in (it.get("category") or "").split(",") if c.strip()],
            rating=it.get("rating"),
            review_count=it.get("reviews_count") or it.get("reviewsCount"),
            source="google",
            source_id=str(place_id),
            raw=it
        )

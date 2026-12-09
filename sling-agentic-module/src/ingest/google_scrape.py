"""Google Maps scraper wrapper.

Calls the gosom/google-maps-scraper binary (https://github.com/gosom/google-maps-scraper)
and converts its JSON Lines output to IngestedRestaurant.

This is gray-area per Google ToS. See spec §9 risk acknowledgement.

gosom output quirks:
- Field is `longtitude` (sic) — typo upstream we have to mirror, fallback to `longitude`.
- Rating field is `review_rating`, not `rating`. Review count is `review_count`.
- Output is JSONL (one record per line), not a single JSON array.
"""
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from typing import Iterator
from src.ingest.schemas import IngestedRestaurant

# Allow override via env var so the binary can live anywhere.
BIN = os.environ.get("GOOGLE_MAPS_SCRAPER_BIN", "/Users/dashdub/go/bin/google-maps-scraper")

# Address segment parsing — Indian addresses commonly end with "<neighborhood>, <city>, <state> <pincode>"
_PINCODE_RE = re.compile(r"\b\d{6}\b")


def _metadata_timeout() -> int:
    """Subprocess timeout (seconds) for a metadata-only (non-extra-reviews) scrape.

    Env-configurable via GOOGLE_MAPS_SCRAPER_METADATA_TIMEOUT, default 240s.
    Real queries exit ~90s after the last result (`-exit-on-inactivity 90s`);
    empty/hung queries now cap at 240s instead of the old 900s waste, so a
    backfill against empty queries fails fast instead of churning 15 min/query.
    """
    return int(os.environ.get("GOOGLE_MAPS_SCRAPER_METADATA_TIMEOUT", "240"))


def scrape(query: str, geo: str | None = None, zoom: int = 15,
           exit_on_inactivity: str = "60s", extra_reviews: bool = False) -> list[IngestedRestaurant]:
    """Run the gosom binary for a single query string and return parsed records.

    geo: optional 'lat,lng' string to bias the search center.
    extra_reviews: pull the deep review set (-extra-reviews, ~1000 reviews +
        reviews_per_rating histogram). Much slower (gosom scrolls all reviews).
    """
    with tempfile.TemporaryDirectory() as tmp:
        input_path = Path(tmp) / "queries.txt"
        output_path = Path(tmp) / "results.json"
        input_path.write_text(query.strip() + "\n")
        # gosom concurrency. Defaults to 2 (the historical value); the
        # metadata-only about-backfill bumps this via GOOGLE_MAPS_SCRAPER_CONCURRENCY
        # since it has no per-review rate-limit to respect.
        concurrency = os.environ.get("GOOGLE_MAPS_SCRAPER_CONCURRENCY", "2")
        cmd = [
            BIN,
            "-input", str(input_path),
            "-results", str(output_path),
            "-json",
            "-zoom", str(zoom),
            "-exit-on-inactivity", exit_on_inactivity,
            "-c", str(concurrency),
        ]
        if extra_reviews:
            cmd.append("-extra-reviews")
        if geo:
            cmd += ["-geo", geo]
        # extra_reviews scrolls reviews until inactivity (60s) OR this cap. Popular
        # places have thousands of reviews and never go inactive, so the cap MUST
        # be modest — we only need ~60 diverse reviews + the histogram (both emitted
        # in the first ~30-60s), not all 5000. A 1-hour cap hung a worker for an
        # hour; 240s was still slow on the town/premium tail, so 120s ~doubles
        # throughput there with negligible loss (we keep only 60 reviews anyway).
        try:
            subprocess.run(cmd, capture_output=True, text=True,
                           timeout=120 if extra_reviews else _metadata_timeout(), check=True)
        except subprocess.TimeoutExpired:
            if not extra_reviews:
                raise
            # Capped a high-review place — salvage whatever gosom wrote so far
            # (the histogram + the reviews it scrolled). Better than skipping it.
        return list(parse_scraper_output_file(output_path))


def parse_scraper_output_file(path: str | os.PathLike) -> Iterator[IngestedRestaurant]:
    """Parse a JSONL file produced by gosom."""
    items = []
    with open(path) as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                items.append(json.loads(line))
            except json.JSONDecodeError:
                continue
    yield from parse_scraper_output(items)


def _area_from_address(address: str) -> str:
    """Pick neighborhood from a full Indian address.
    'Shop No, X, opp. Gym, Pali Naka West, Bandra West, Mumbai, Maharashtra 400050'
      → 'Bandra West'
    'Kamala Mills, Lower Parel, Mumbai 400013' → 'Lower Parel'
    Heuristic: walk segments from the right; drop pincode/state/city; return first
    non-trivial segment intact.
    """
    if not address:
        return "Unknown"
    parts = [p.strip() for p in address.split(",") if p.strip()]
    if not parts:
        return "Unknown"
    skip_terms = {"mumbai", "maharashtra", "india"}
    for p in reversed(parts):
        # Strip pincode digits from the segment itself.
        without_pin = _PINCODE_RE.sub("", p).strip()
        if not without_pin:
            continue
        if without_pin.lower() in skip_terms:
            continue
        return without_pin
    return parts[0]


def _price_band(price_range: str | None) -> str:
    """Map '₹400–1,200' → 'value' | 'mid' | 'premium' using range midpoint.

    Thresholds (applied to midpoint of the price range):
      midpoint < 600   → 'value'
      midpoint < 1500  → 'mid'
      otherwise        → 'premium'
    """
    if not price_range:
        return "mid"
    digits = re.findall(r"\d[\d,]*", price_range)
    if not digits:
        return "mid"
    try:
        values = [int(d.replace(",", "")) for d in digits]
    except ValueError:
        return "mid"
    mid = (min(values) + max(values)) / 2
    if mid < 600:
        return "value"
    if mid < 1500:
        return "mid"
    return "premium"


def parse_scraper_output(items: list[dict]) -> Iterator[IngestedRestaurant]:
    for it in items:
        name = it.get("title") or it.get("name")
        # gosom has a typo: 'longtitude'. Also accept 'longitude' for tests.
        lat = it.get("latitude")
        lng = it.get("longtitude") if it.get("longtitude") is not None else it.get("longitude")
        if not (name and lat is not None and lng is not None):
            continue
        place_id = it.get("place_id") or it.get("placeId") or it.get("data_id")
        if not place_id:
            continue

        # Cuisines: prefer the `categories` list if present, else split `category` string.
        cuisines = it.get("categories")
        if not cuisines:
            cuisines = [c.strip() for c in (it.get("category") or "").split(",") if c.strip()]
        # Drop generic 'Restaurant' if there are more specific tags alongside it.
        if len(cuisines) > 1:
            cuisines = [c for c in cuisines if c.lower() != "restaurant"]

        rating = it.get("review_rating") or it.get("rating")
        review_count = it.get("review_count") or it.get("reviews_count") or it.get("reviewsCount")

        yield IngestedRestaurant(
            name=name,
            area=_area_from_address(it.get("address", "")) or it.get("neighborhood") or "Unknown",
            city="mumbai",
            lat=float(lat),
            lng=float(lng),
            cuisines=cuisines,
            price_band=_price_band(it.get("price_range")),
            rating=float(rating) if rating else None,
            review_count=int(review_count) if review_count else None,
            source="google",
            source_id=str(place_id),
            raw=it,
        )

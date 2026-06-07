"""Promoted/paid-placement filter — single source of truth.

The Finder v0 ranking spec (docs/finder/v0-ranking-spec.md) explicitly
requires that paid placements never enter the catalog with platform
bias. We strip them BEFORE persist (here and in seed_mumbai_catalog),
and persist.py has a defence-in-depth backstop that refuses to upsert
records carrying an `is_promoted` flag.

This module is intentionally small and dependency-free so it can be
called from anywhere in the pipeline.
"""
from __future__ import annotations

import logging
from typing import Any

log = logging.getLogger(__name__)

# Per-source flag keys that indicate paid/promoted placement. Anything
# matching one of these keys on a record (with a truthy value) is treated
# as a paid listing and dropped from the catalog ingestion.
GOOGLE_PROMO_FLAGS = {"is_sponsored", "ad", "promoted", "sponsored"}
ZOMATO_PROMO_FLAGS = {"is_promoted", "promoted", "featured", "sponsored"}
INSTAGRAM_PROMO_FLAGS = {"paid_partnership", "branded_content"}

_FLAGS_BY_SOURCE: dict[str, set[str]] = {
    "google": GOOGLE_PROMO_FLAGS,
    "zomato": ZOMATO_PROMO_FLAGS,
    "instagram": INSTAGRAM_PROMO_FLAGS,
}

_TRUTHY_STRINGS = {"true", "yes", "1", "promoted", "sponsored", "featured", "ad"}


def _is_truthy(val: Any) -> bool:
    """Conservative truthiness — only flag clearly-paid markers.

    Accepts: True, "true"/"yes"/"1", "promoted"/"sponsored"/"featured"/"ad".
    Rejects: None, False, empty string, 0, arbitrary strings — fail open.
    """
    if val is True:
        return True
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return val == 1
    if isinstance(val, str):
        return val.strip().lower() in _TRUTHY_STRINGS
    return False


def is_promoted(record: Any, source: str) -> bool:
    """Return True if the record carries a paid-placement marker.

    Returns False on missing / malformed data — fail open so we don't
    accidentally drop legit records when a scraper changes shape.

    Recognises both top-level dict keys and the `raw` sub-dict that
    our ingest schemas attach for source-specific payloads.
    """
    if not isinstance(record, dict):
        # IngestedRestaurant pydantic model — accept .raw + .source
        if hasattr(record, "model_dump"):
            try:
                record = record.model_dump()
            except Exception:
                return False
        else:
            return False

    flags = _FLAGS_BY_SOURCE.get(source, set())
    if not flags:
        return False

    # Check top-level keys first.
    for key, val in record.items():
        if not isinstance(key, str):
            continue
        if key.lower() in flags and _is_truthy(val):
            return True

    # Then check the source-specific `raw` blob if present.
    raw = record.get("raw")
    if isinstance(raw, dict):
        for key, val in raw.items():
            if not isinstance(key, str):
                continue
            if key.lower() in flags and _is_truthy(val):
                return True

    return False

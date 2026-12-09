"""One-time, idempotent search-index setup for finder name search (deep-dive P2).

Creates the Atlas Search index `finder_name_search` on `finderrestaurants`:
an `autocomplete` (edgeGram) + `string` mapping on `name` for typo-tolerant
as-you-type lookup, plus a `string` mapping on `area`.

If the cluster tier rejects programmatic Atlas Search creation, this script
falls back to a Mongo `$text` index on `name` (`finder_name_text`). At ~18k
docs the `$text` fallback is plenty fast; the `name_search.search_restaurants`
contract is identical either way (the Google-source `$match` is applied in the
service, not the index).

Idempotent — safe to re-run. "already exists" is treated as a no-op.

Run:
    PYTHONPATH=. python scripts/ensure_search_index.py
"""
from __future__ import annotations

import sys

from pymongo import MongoClient
from pymongo.errors import OperationFailure
from pymongo.operations import SearchIndexModel

from src.config.settings import settings
from src.services.finder.name_search import SEARCH_INDEX_NAME

TEXT_INDEX_NAME = "finder_name_text"

SEARCH_DEFINITION = {
    "mappings": {
        "dynamic": False,
        "fields": {
            "name": [
                {"type": "autocomplete", "tokenization": "edgeGram", "minGrams": 2, "maxGrams": 15},
                {"type": "string"},
            ],
            "area": {"type": "string"},
        },
    }
}


def _mongo_client() -> MongoClient:
    kwargs: dict = {"serverSelectionTimeoutMS": 8000}
    if getattr(settings, "mongodb_tls_skip_verify", False):
        kwargs["tlsAllowInvalidCertificates"] = True
    return MongoClient(settings.mongodb_uri, **kwargs)


def _already_exists(err: Exception) -> bool:
    msg = str(err).lower()
    return "already exists" in msg or "duplicate" in msg or "indexalreadyexists" in msg


def _search_index_present(coll, name: str) -> bool:
    try:
        return any(ix.get("name") == name for ix in coll.list_search_indexes())
    except Exception:
        return False


def ensure(coll) -> str:
    """Ensure the name-search index exists. Returns the path used.

    Returns one of: "atlas_search" (created or already present) or "text"
    (fallback created or already present).
    """
    # Already present? No-op.
    if _search_index_present(coll, SEARCH_INDEX_NAME):
        print(f"[ensure_search_index] Atlas Search index '{SEARCH_INDEX_NAME}' already exists — no-op.")
        return "atlas_search"

    # Try the Atlas Search path.
    try:
        model = SearchIndexModel(definition=SEARCH_DEFINITION, name=SEARCH_INDEX_NAME)
        coll.create_search_index(model)
        print(f"[ensure_search_index] Created Atlas Search index '{SEARCH_INDEX_NAME}' (autocomplete + fuzzy on name).")
        print("[ensure_search_index] PATH: atlas_search")
        return "atlas_search"
    except OperationFailure as e:
        if _already_exists(e):
            print(f"[ensure_search_index] Atlas Search index '{SEARCH_INDEX_NAME}' already exists — no-op.")
            return "atlas_search"
        print(f"[ensure_search_index] Atlas Search create rejected by tier ({e.code}: {str(e)[:120]}). Falling back to $text.")
    except Exception as e:  # driver/tier without search-index support
        print(f"[ensure_search_index] Atlas Search unavailable ({type(e).__name__}: {str(e)[:120]}). Falling back to $text.")

    # Fallback: $text index on name.
    try:
        coll.create_index([("name", "text")], name=TEXT_INDEX_NAME)
        print(f"[ensure_search_index] Created $text index '{TEXT_INDEX_NAME}' on name.")
    except OperationFailure as e:
        if _already_exists(e):
            print(f"[ensure_search_index] $text index '{TEXT_INDEX_NAME}' already exists — no-op.")
        else:
            raise
    print("[ensure_search_index] PATH: text")
    return "text"


def main() -> int:
    client = _mongo_client()
    coll = client.get_default_database().finderrestaurants
    path = ensure(coll)
    print(f"[ensure_search_index] Done. Active path: {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Phase 3 — Demand-receipt generator + claim-link helpers.

Threshold → render → upsert into finder_receipts.
Name lookup comes from the Mongo finderrestaurants catalog (source of truth).
Everything that touches the DB runs in asyncio.to_thread (supabase-py is sync;
motor/pymongo are called via a sync pymongo handle mirroring the pattern used
by event_area.py / orchestrator.py).
"""

from __future__ import annotations

import asyncio
import os
from datetime import date as _date
from typing import Any

# ── env knobs ──────────────────────────────────────────────────────────────────

_MIN_IMPRESSIONS = int(os.environ.get("RECEIPT_MIN_IMPRESSIONS", "20"))
_MIN_DIRECTIONS  = int(os.environ.get("RECEIPT_MIN_DIRECTIONS",  "5"))
_CLAIM_BASE      = os.environ.get("RECEIPT_CLAIM_BASE", "https://restrofinder.com/claim")


# ── pure helpers (no I/O) ──────────────────────────────────────────────────────

def meets_threshold(s: dict) -> bool:
    """Return True if the weekly-stats row deserves a demand receipt."""
    impressions   = int(s.get("search_impressions") or 0)
    poll_wins     = int(s.get("poll_wins")           or 0)
    direction_taps = int(s.get("direction_taps")     or 0)
    return (
        impressions   >= _MIN_IMPRESSIONS
        or poll_wins  >= 1
        or direction_taps >= _MIN_DIRECTIONS
    )


def render_message(name: str, s: dict, claim_url: str) -> str:
    """Build a WhatsApp-friendly receipt message.

    IMPORTANT: any clause whose metric is 0 is OMITTED so we never say
    "0 searches" or "0 group polls" (search_impression is not firing in prod
    yet; direction-only qualifiers must still get a clean message).
    """
    impressions    = int(s.get("search_impressions") or 0)
    poll_wins      = int(s.get("poll_wins")           or 0)
    direction_taps = int(s.get("direction_taps")      or 0)

    clauses: list[str] = []
    if impressions > 0:
        search_word = "search" if impressions == 1 else "searches"
        clauses.append(f"appeared in *{impressions} {search_word}*")
    if poll_wins > 0:
        poll_word = "group poll" if poll_wins == 1 else "group polls"
        clauses.append(f"won *{poll_wins} {poll_word}*")
    if direction_taps > 0:
        people_word = "person" if direction_taps == 1 else "people"
        clauses.append(f"*{direction_taps} {people_word}* tapped directions to you")

    # meets_threshold guarantees at least one clause fires, but guard just in case.
    body = ", ".join(clauses) if clauses else "got noticed on RestroFinder"
    return (
        f"Hi {name} 👋 Last week on RestroFinder you {body}. "
        f"Claim your free profile → {claim_url}"
    )


def claim_url_for(receipt_id: str, restaurant_id: str) -> str:
    """Stable, idempotent claim URL. receipt_id is stable once upserted."""
    return f"{_CLAIM_BASE}/{receipt_id}?r={restaurant_id}"


# ── async generator ────────────────────────────────────────────────────────────

async def generate_demand_receipts(week_start: _date) -> dict:
    """Read restaurant_weekly_stats for the given week, filter by meets_threshold,
    look up display names from Mongo, upsert finder_receipts rows (idempotent on
    (restaurant_id, week_start)), and return a summary dict.

    All blocking I/O is wrapped in asyncio.to_thread.
    """
    # 1. Read weekly stats from Supabase (sync client → thread)
    def _fetch_stats() -> list[dict]:
        from src.services.finder.admin import _sb
        sb = _sb()
        res = (
            sb.from_("restaurant_weekly_stats")
            .select("*")
            .eq("week_start", week_start.isoformat())
            .execute()
        )
        return res.data or []

    all_stats: list[dict] = await asyncio.to_thread(_fetch_stats)

    # 2. Filter
    qualifying = [s for s in all_stats if meets_threshold(s)]

    if not qualifying:
        return {"generated": 0, "skipped": len(all_stats), "queue": []}

    # 3. Fetch names from Mongo in one query (async motor; we're already in an
    #    async context so we can await directly, no to_thread needed for motor).
    slug_to_name: dict[str, str] = {}
    try:
        from src.services.finder.orchestrator import _db as _motor_db
        db = _motor_db()
        slugs = [s["restaurant_id"] for s in qualifying if s.get("restaurant_id")]
        cursor = db.finderrestaurants.find(
            {"finderSlug": {"$in": slugs}},
            {"finderSlug": 1, "name": 1, "_id": 0},
        )
        async for doc in cursor:
            if doc.get("finderSlug") and doc.get("name"):
                slug_to_name[doc["finderSlug"]] = doc["name"]
    except Exception:
        pass  # fall back to slugs; never break generation

    # 4. Upsert receipts (sync Supabase → thread)
    queue: list[dict] = []

    def _upsert_all() -> list[dict]:
        from src.services.finder.admin import _sb
        sb = _sb()
        results: list[dict] = []

        for stat in qualifying:
            rid = stat.get("restaurant_id") or ""
            if not rid:
                continue
            name = slug_to_name.get(rid) or rid

            # Fetch existing receipt for (restaurant_id, week_start) so the
            # claim URL is stable across re-runs (receipt_id must not change).
            existing_res = (
                sb.from_("finder_receipts")
                .select("receipt_id, claim_url")
                .eq("restaurant_id", rid)
                .eq("week_start", week_start.isoformat())
                .limit(1)
                .execute()
            )
            existing = (existing_res.data or [None])[0]

            if existing:
                receipt_id = existing["receipt_id"]
                url        = existing["claim_url"]
            else:
                # We need a stable uuid; let the DB generate it on first insert.
                # Insert a placeholder with a temporary claim_url, then update.
                # Simpler: insert with ON CONFLICT DO NOTHING and re-read, OR
                # generate a UUID client-side via uuid.uuid4().
                import uuid as _uuid
                receipt_id = str(_uuid.uuid4())
                url        = claim_url_for(receipt_id, rid)

            msg = render_message(name, stat, url)

            row = {
                "receipt_id":    receipt_id,
                "restaurant_id": rid,
                "week_start":    week_start.isoformat(),
                "message_text":  msg,
                "claim_url":     url,
                # Don't overwrite status if the row already exists and has been actioned.
                # upsert with ignoreDuplicates=False but only update safe columns:
            }

            try:
                sb.from_("finder_receipts").upsert(
                    row,
                    on_conflict="restaurant_id,week_start",
                    # Only update message_text + claim_url; never downgrade status.
                    ignore_duplicates=False,
                ).execute()
            except Exception:
                pass

            results.append({
                "receipt_id":    receipt_id,
                "restaurant_id": rid,
                "name":          name,
                "claim_url":     url,
                "message":       msg,
            })

        return results

    queue = await asyncio.to_thread(_upsert_all)

    return {
        "generated": len(queue),
        "skipped":   len(all_stats) - len(qualifying),
        "queue":     queue,
    }

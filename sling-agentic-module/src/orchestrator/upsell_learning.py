"""Upsell relearning loop — log a suggestion, reconcile it against orders, learn what converts.

The concrete instance of the awareness learning loop, on the floor's cleanest outcome: Sling
suggests an upsell → did the item end up sold. Per-item conversion rate feeds the upsell scoring.
"""

from datetime import datetime, timedelta, timezone

import structlog

from src.tools.owner_tools import _get_db, _parse_rid

log = structlog.get_logger()

OUTCOME_WINDOW_MIN = 30     # a suggested item counts as a hit if sold within this window
DEDUP_MIN = 60             # don't re-log the same item within this many minutes


def _coll():
    db = _get_db()
    return None if db is None else db["upsell_suggestions"]


async def log_upsell(restaurant_id, item_id, item_name, now=None):
    coll = _coll()
    if coll is None:
        return
    now = now or datetime.now(timezone.utc)
    try:
        recent = await coll.find_one({"restaurantId": restaurant_id, "itemId": item_id,
                                      "resolved": False, "suggestedAt": {"$gte": now - timedelta(minutes=DEDUP_MIN)}})
        if recent:
            return
        await coll.insert_one({"restaurantId": restaurant_id, "itemId": item_id, "itemName": item_name,
                               "suggestedAt": now, "resolved": False, "hit": False})
    except Exception as e:
        log.warning("log_upsell_failed", error=str(e)[:120])


async def reconcile_upsells(restaurant_id, now=None):
    coll = _coll()
    db = _get_db()
    if coll is None or db is None:
        return 0
    now = now or datetime.now(timezone.utc)
    rid = _parse_rid(restaurant_id)
    resolved = 0
    try:
        due = await coll.find({"restaurantId": restaurant_id, "resolved": False,
                               "suggestedAt": {"$lte": now - timedelta(minutes=OUTCOME_WINDOW_MIN)}}).to_list(length=500)
        for s in due:
            start = s["suggestedAt"]
            end = start + timedelta(minutes=OUTCOME_WINDOW_MIN)
            hit = await db["orders"].count_documents({
                "restaurantId": rid, "createdAt": {"$gte": start, "$lte": end},
                "items.menuItemId": _parse_rid(s["itemId"]),
            }) > 0
            await coll.update_one({"_id": s["_id"]}, {"$set": {"resolved": True, "hit": hit}})
            resolved += 1
    except Exception as e:
        log.warning("reconcile_upsells_failed", error=str(e)[:120])
    return resolved


async def get_upsell_stats(restaurant_id):
    coll = _coll()
    if coll is None:
        return {}
    try:
        docs = await coll.find({"restaurantId": restaurant_id, "resolved": True}).to_list(length=2000)
    except Exception as e:
        log.warning("upsell_stats_failed", error=str(e)[:120])
        return {}
    agg: dict = {}
    for d in docs:
        it = d.get("itemId")
        a = agg.setdefault(it, {"suggested": 0, "hits": 0})
        a["suggested"] += 1
        if d.get("hit"):
            a["hits"] += 1
    for it, a in agg.items():
        a["rate"] = round(a["hits"] / a["suggested"], 2) if a["suggested"] else 0.0
    return agg

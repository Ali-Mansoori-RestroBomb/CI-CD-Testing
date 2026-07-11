"""Accountability ledger — tracks each Advisor item across days.

Persisted issues escalate with accrued ₹ loss; resolved issues yield an acknowledgment. Derived
purely from persistence (no reply-tracking). Mongo collection `advice_ledger`, one doc per
(restaurantId, itemId): {firstSeenAt, lastSeenAt, timesShown, dailyLoss, resolvedAt}.
"""

import re
from datetime import datetime, timezone

import structlog

log = structlog.get_logger()

ESCALATE_AFTER_DAYS = 2
_indexed = False


def _coll():
    from src.config.database import get_mongo_client
    client = get_mongo_client()
    return None if client is None else client.get_default_database()["advice_ledger"]


def _daily_loss(item: dict) -> float:
    # Only stock-outs and dead hours keep costing money each day they're unfixed.
    if item.get("category") in ("stock", "dead_hour"):
        return float(item.get("impact_inr") or 0)
    return 0.0


def _item_label(item: dict) -> str:
    """Human-readable subject for a ledger item — never a raw id.

    Prefers the action's ingredient_name; else the item title stripped of its leading
    emoji/warning glyphs and trailing advice clause ("… khatam", "… kam hai", "… (…)").
    """
    params = (item.get("action") or {}).get("params") or {}
    if params.get("ingredient_name"):
        return str(params["ingredient_name"]).strip()
    title = re.sub(r"^[^A-Za-z0-9(]+", "", str(item.get("title") or "")).strip()
    for sep in (" khatam", " kam hai", " ("):
        i = title.find(sep)
        if i > 0:
            return title[:i].strip()
    return title or str(item.get("id", "")).split(":", 1)[-1]


def _resolved_ack(doc: dict, days: int) -> str:
    # Prefer the stored human label; fall back to the id-tail only for legacy rows.
    name = doc.get("label") or str(doc.get("itemId", "")).split(":", 1)[-1]
    if days >= 1:
        return f"✅ {name} theek ho gaya ({days} din baad) — badhiya! Aur ₹ bachega ab."
    return f"✅ {name} theek ho gaya — badhiya!"


async def review_and_record(restaurant_id: str, items: list[dict], now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    coll = _coll()
    if coll is None:
        return {"acknowledgments": []}

    current_ids = {it["id"] for it in items}
    try:
        open_docs = await coll.find({"restaurantId": restaurant_id, "resolvedAt": None}).to_list(length=300)
    except Exception as e:
        log.warning("advice_ledger_read_failed", error=str(e)[:120])
        return {"acknowledgments": []}
    by_id = {d.get("itemId"): d for d in open_docs}

    acknowledgments: list[str] = []
    # Resolved: open entries that are no longer in the current brief.
    for d in open_docs:
        if d.get("itemId") not in current_ids:
            first = d.get("firstSeenAt") or now
            if first.tzinfo is None:
                first = first.replace(tzinfo=timezone.utc)
            days = max(0, (now - first).days)
            try:
                await coll.update_one({"_id": d["_id"]}, {"$set": {"resolvedAt": now}})
            except Exception:
                pass
            acknowledgments.append(_resolved_ack(d, days))

    # Current: escalate persisted, upsert history.
    for it in items:
        prev = by_id.get(it["id"])
        daily = _daily_loss(it)
        if prev:
            first = prev.get("firstSeenAt") or now
            if first.tzinfo is None:
                first = first.replace(tzinfo=timezone.utc)
            days = max(0, (now - first).days)
            if days >= ESCALATE_AFTER_DAYS and daily > 0:
                accrued = round(daily * days)
                it["escalated"] = True
                it["days_pending"] = days
                it["accrued_loss_inr"] = accrued
                it["title"] = f"⏰ {days} din se pending — {it['title']} (ab tak ~₹{accrued} ka nuksan)"
                it["urgency"] = min(1.0, float(it.get("urgency") or 0.5) + 0.2)
            try:
                # Backfill the human label on existing open rows so their eventual ack
                # shows a name, not the raw id.
                await coll.update_one({"_id": prev["_id"]},
                                      {"$set": {"lastSeenAt": now, "label": _item_label(it)},
                                       "$inc": {"timesShown": 1}})
            except Exception:
                pass
        else:
            try:
                await coll.update_one(
                    {"restaurantId": restaurant_id, "itemId": it["id"]},
                    {"$set": {"restaurantId": restaurant_id, "itemId": it["id"],
                              "category": it.get("category"), "label": _item_label(it),
                              "firstSeenAt": now,
                              "lastSeenAt": now, "dailyLoss": daily, "resolvedAt": None},
                     "$inc": {"timesShown": 1}},
                    upsert=True,
                )
            except Exception:
                pass

    return {"acknowledgments": acknowledgments}


async def get_history(restaurant_id: str, include_resolved: bool = True) -> list[dict]:
    """Every suggestion ever given to this restaurant — durable, append-only, newest-first.
    Nothing is deleted, so this always answers 'what have we told them to date'."""
    coll = _coll()
    if coll is None:
        return []
    query: dict = {"restaurantId": restaurant_id}
    if not include_resolved:
        query["resolvedAt"] = None
    try:
        return await coll.find(query).sort("firstSeenAt", -1).to_list(length=1000)
    except Exception as e:
        log.warning("advice_ledger_history_failed", error=str(e)[:120])
        return []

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
MAX_ACKNOWLEDGMENTS = 3
_OID_RE = re.compile(r"^[0-9a-f]{24}$")
_indexed = False


def _coll():
    from src.config.database import get_mongo_client
    client = get_mongo_client()
    return None if client is None else client.get_default_database()["advice_ledger"]


def _get_db():
    from src.config.database import get_mongo_client
    client = get_mongo_client()
    return None if client is None else client.get_default_database()


async def _ing_coll(db, restaurant_id):
    """Ingredients collection for this outlet — legacy or v2 (Slice 8a S12)."""
    from src.orchestrator.inventory_source import inventory_source
    src = await inventory_source(db, restaurant_id)
    return db[src["ingredients"]]


async def _lookup_ingredient_names(oids: list[str], restaurant_id: str) -> dict[str, str]:
    """Batch-resolve ingredient ObjectId strings → names (for legacy ledger rows
    saved before labels existed). Best-effort: failures return {}."""
    if not oids:
        return {}
    db = _get_db()
    if db is None:
        return {}
    coll = await _ing_coll(db, restaurant_id)
    if coll is None:
        return {}
    try:
        from bson import ObjectId
        docs = await coll.find(
            {"_id": {"$in": [ObjectId(o) for o in oids]}}, {"name": 1}
        ).to_list(length=len(oids))
        return {str(d["_id"]): str(d.get("name") or "").strip() for d in docs if d.get("name")}
    except Exception as e:
        log.warning("advice_ledger_name_lookup_failed", error=str(e)[:120])
        return {}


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


def _ack_text(name: str, days: int) -> str:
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

    # Resolved: open entries that are no longer in the current brief.
    resolved: list[tuple[dict, int]] = []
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
            resolved.append((d, days))

    # Legacy rows saved before labels existed carry only an id — resolve
    # ingredient ObjectIds to names in one batch so the owner never sees a raw id.
    unlabeled_oids = []
    for d, _days in resolved:
        if not d.get("label"):
            tail = str(d.get("itemId", "")).split(":", 1)[-1]
            if _OID_RE.match(tail):
                unlabeled_oids.append(tail)
    names_by_oid = await _lookup_ingredient_names(unlabeled_oids, restaurant_id)

    # One ack per subject (stock:<id> and depletion:<id> both track the same
    # ingredient), keeping the longest-standing row's day count; drop anything
    # that would render as a raw id; cap so acks can't bury the actual brief.
    best_by_key: dict[str, tuple[str, int]] = {}  # lowercase name → (display name, days)
    for d, days in resolved:
        name = d.get("label")
        if not name:
            tail = str(d.get("itemId", "")).split(":", 1)[-1]
            name = names_by_oid.get(tail)
        if not name:
            log.info("advice_ledger_ack_dropped_no_label", item_id=str(d.get("itemId", ""))[:60])
            continue
        name = name.strip()
        key = name.lower()
        if key not in best_by_key or days > best_by_key[key][1]:
            best_by_key[key] = (name, days)

    ranked = sorted(best_by_key.values(), key=lambda kv: kv[1], reverse=True)
    acknowledgments = [_ack_text(name, days) for name, days in ranked[:MAX_ACKNOWLEDGMENTS]]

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

"""Visit-intent lifecycle (the "i'm going → did you go? → went + tagged" loop).

One document per (deviceId, slug) in MongoDB (the main operational DB). Drives:
  • the next-day "did you make it to X?" push (the cron below), and
  • an in-app check-in fallback for users without push (e.g. iOS in a tab).

Status: going → went | skipped. The funnel analytics read finder_events; these
intents are purely the operational targeting layer for the close-the-loop nudge.
"""
from datetime import datetime, timedelta, timezone

_indexed = False


def _coll():
    from src.services.finder.orchestrator import _db
    return _db().finder_intents


def _now():
    return datetime.now(timezone.utc)


async def ensure_indexes():
    global _indexed
    if _indexed:
        return
    try:
        coll = _coll()
        await coll.create_index([("deviceId", 1), ("slug", 1)], unique=True)
        await coll.create_index([("status", 1), ("asked", 1), ("createdAt", 1)])
        _indexed = True
    except Exception:
        pass


async def create_going(device_id: str, slug: str, name: str | None = None, area: str | None = None) -> dict:
    """Record intent to visit. Idempotent per (device, slug); never downgrades an
    already-confirmed visit back to 'going'."""
    coll = _coll()
    await ensure_indexes()
    existing = await coll.find_one({"deviceId": device_id, "slug": slug})
    if existing and existing.get("status") == "went":
        return {"status": "went", "alreadyWent": True}
    await coll.update_one(
        {"deviceId": device_id, "slug": slug},
        {
            "$set": {"name": name, "area": area, "status": "going", "updatedAt": _now()},
            "$setOnInsert": {"deviceId": device_id, "slug": slug, "createdAt": _now(), "asked": False},
        },
        upsert=True,
    )
    return {"status": "going"}


async def confirm(device_id: str, slug: str, went: bool, vibe_tag: str | None = None,
                  name: str | None = None) -> dict:
    """Close the loop: went (optionally with a vibe tag) or skipped. Upserts so a
    direct 'i went here' (no prior 'going') still records cleanly."""
    coll = _coll()
    await ensure_indexes()
    status = "went" if went else "skipped"
    set_doc = {"status": status, "confirmedAt": _now(), "updatedAt": _now()}
    if vibe_tag:
        set_doc["vibeTag"] = vibe_tag
    if name:
        set_doc["name"] = name
    await coll.update_one(
        {"deviceId": device_id, "slug": slug},
        {"$set": set_doc, "$setOnInsert": {"deviceId": device_id, "slug": slug, "createdAt": _now(), "asked": True}},
        upsert=True,
    )
    return {"status": status}


async def pending_for_device(device_id: str, min_age_hours: int = 10) -> list[dict]:
    """Going-intents old enough to ask about (the in-app check-in fallback). Most
    recent first, capped — the PWA shows the top one as a check-in prompt."""
    cutoff = _now() - timedelta(hours=min_age_hours)
    rows = await _coll().find(
        {"deviceId": device_id, "status": "going", "createdAt": {"$lte": cutoff}}
    ).sort("createdAt", -1).to_list(length=5)
    return [{"slug": r["slug"], "name": r.get("name"), "area": r.get("area")} for r in rows]


async def matured_going(hours_min: int = 16, hours_max: int = 96) -> list[dict]:
    """For the cron: 'going' intents created in the ask-window that we haven't
    pushed about yet."""
    now = _now()
    rows = await _coll().find({
        "status": "going",
        "asked": {"$ne": True},
        "createdAt": {"$gte": now - timedelta(hours=hours_max), "$lte": now - timedelta(hours=hours_min)},
    }).to_list(length=5000)
    return rows


async def mark_asked(ids: list) -> None:
    if not ids:
        return
    await _coll().update_many({"_id": {"$in": ids}}, {"$set": {"asked": True, "askedAt": _now()}})


async def run_checkin_pushes() -> dict:
    """Cron job: send the 'did you make it to X?' push for matured going-intents.
    Returns {matured, sent}. Safe when push isn't configured (it just no-ops)."""
    from src.services.finder import push_sender as ps
    matured = await matured_going()
    if not matured:
        return {"matured": 0, "sent": 0}
    sent = 0
    asked_ids = []
    for it in matured:
        name = it.get("name") or "that spot"
        res = await ps.send_to_device(
            it["deviceId"],
            title=f"did you make it to {name}?",
            body="tap to tell us how it was — it sharpens your picks.",
            url=f"/r/{it['slug']}?checkin=1",
            tag=f"checkin_{it['slug']}",
        )
        if res.get("sent"):
            sent += res["sent"]
        asked_ids.append(it["_id"])
    await mark_asked(asked_ids)   # mark asked even if no live subscription — the
    # in-app check-in (pending_for_device) still catches them on next open.
    return {"matured": len(matured), "sent": sent}


# ── Funnel (read side, for Finder Insights) ─────────────────────────────────
async def funnel_totals(days: int = 30) -> dict:
    """Going/went/tagged totals from intents over the window (the reliable
    per-(device,restaurant) lifecycle). Views come from finder_events."""
    since = _now() - timedelta(days=days)
    coll = _coll()
    going = await coll.count_documents({"createdAt": {"$gte": since}})
    went = await coll.count_documents({"createdAt": {"$gte": since}, "status": "went"})
    tagged = await coll.count_documents({"createdAt": {"$gte": since}, "vibeTag": {"$exists": True, "$ne": None}})
    return {"going": going, "went": went, "tagged": tagged}

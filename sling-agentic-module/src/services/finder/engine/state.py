"""Per-session search state: accumulated intent + anchor + shown slugs. Best-effort."""
import logging
from datetime import datetime
log = logging.getLogger(__name__)
_SHOWN_CAP = 60


def _db():
    from src.services.finder.coverage import _db as _coverage_db
    return _coverage_db()


async def load_state(db, sid) -> dict:
    if not sid:
        return {}
    try:
        doc = await db.finderenginestate.find_one({"sessionId": sid})
    except Exception as e:  # noqa: BLE001
        log.warning("load_state failed: %s", e); return {}
    if not doc:
        return {}
    return {"intent": doc.get("intent") or {}, "anchor": doc.get("anchor") or {},
            "shown": list(doc.get("shown") or []), "last_pick": doc.get("last_pick"),
            "taste_asked": bool(doc.get("taste_asked"))}


async def save_state(db, sid, device, *, intent, anchor, add_shown, last_pick=None,
                     taste_asked=None) -> None:
    if not sid:
        return
    try:
        setd = {"intent": intent, "anchor": anchor, "device": device,
                "updatedAt": datetime.utcnow()}
        if last_pick:
            setd["last_pick"] = last_pick           # slug of the pick — used to explain "why this"
        if taste_asked is not None:
            setd["taste_asked"] = bool(taste_asked)   # asked the diner about their usual this session
        update = {"$set": setd}
        if add_shown:
            update["$push"] = {"shown": {"$each": list(add_shown), "$slice": -_SHOWN_CAP}}
        await db.finderenginestate.update_one({"sessionId": sid}, update, upsert=True)
    except Exception as e:  # noqa: BLE001
        log.warning("save_state failed: %s", e)

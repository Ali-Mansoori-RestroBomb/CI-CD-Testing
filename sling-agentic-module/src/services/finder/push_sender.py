"""Web-push for the RestroFinder PWA. Subscriptions live in MongoDB (the main
operational DB — Supabase is reserved for vector/brain data). Sends are
VAPID-signed via pywebpush. Phase 2 of the finder notification system.

Config (os.environ, sourced from .env when the brain runs):
  VAPID_PUBLIC_KEY   base64url uncompressed P-256 point (also sent to the browser)
  VAPID_PRIVATE_KEY  base64url raw 32-byte P-256 private scalar
  VAPID_SUBJECT      contact, e.g. 'mailto:privacy@restrobomb.com' (default below)

pywebpush is imported lazily + guarded: the brain still boots/serves without it
(subscribe/store works); only actually SENDING needs the library.
"""
import asyncio
import json
import os
from datetime import datetime, timezone

# Prune a subscription after this many consecutive failures (expired endpoint).
_MAX_FAILURES = 3
_DEFAULT_SUBJECT = "mailto:privacy@restrobomb.com"
_DEFAULT_TOPICS = ["group", "reengage", "activity", "place"]
_SEND_CONCURRENCY = 10

_indexed = False


def _coll():
    """The Mongo collection (async motor), shared with the rest of the finder."""
    from src.services.finder.orchestrator import _db
    return _db().finder_push_subscriptions


async def _ensure_indexes(coll):
    global _indexed
    if _indexed:
        return
    try:
        await coll.create_index("endpoint", unique=True)
        await coll.create_index("topics")
        _indexed = True
    except Exception:
        pass


def public_key() -> str | None:
    return os.environ.get("VAPID_PUBLIC_KEY")


def is_configured() -> bool:
    return bool(os.environ.get("VAPID_PUBLIC_KEY") and os.environ.get("VAPID_PRIVATE_KEY"))


def _now():
    return datetime.now(timezone.utc)


async def store_subscription(device_id: str, sub: dict, user_agent: str | None = None,
                             topics: list[str] | None = None) -> None:
    """Upsert a browser PushSubscription (dedupe on its endpoint)."""
    keys = (sub or {}).get("keys") or {}
    endpoint = (sub or {}).get("endpoint")
    if not (endpoint and keys.get("p256dh") and keys.get("auth")):
        raise ValueError("invalid subscription")
    coll = _coll()
    await _ensure_indexes(coll)
    await coll.update_one(
        {"endpoint": endpoint},
        {
            "$set": {
                "deviceId": device_id or "anon",
                "p256dh": keys["p256dh"],
                "auth": keys["auth"],
                "userAgent": (user_agent or "")[:300],
                "topics": topics or _DEFAULT_TOPICS,
                "failures": 0,
                "lastError": None,
            },
            "$setOnInsert": {"endpoint": endpoint, "createdAt": _now()},
        },
        upsert=True,
    )


async def delete_subscription(endpoint: str) -> None:
    if not endpoint:
        return
    await _coll().delete_one({"endpoint": endpoint})


async def subscriber_count(topic: str | None = None) -> int:
    q = {"topics": topic} if topic else {}
    try:
        return await _coll().count_documents(q)
    except Exception:
        return 0


async def _list(topic: str | None = None) -> list[dict]:
    q = {"topics": topic} if topic else {}
    return await _coll().find(q).to_list(length=50000)


async def _mark_failure(coll, sub, err):
    failures = int(sub.get("failures") or 0)
    try:
        if failures + 1 >= _MAX_FAILURES:
            await coll.delete_one({"_id": sub["_id"]})          # expired/gone → prune
        else:
            await coll.update_one({"_id": sub["_id"]},
                                  {"$set": {"failures": failures + 1, "lastError": str(err)[:300]}})
    except Exception:
        pass


def _guard():
    """Returns (webpush, WebPushException) or a no-op result dict explaining why."""
    if not is_configured():
        return None, {"configured": False, "library": True, "total": 0, "sent": 0, "failed": 0,
                      "pruned": 0, "detail": "VAPID keys not set"}
    try:
        from pywebpush import webpush, WebPushException
        return (webpush, WebPushException), None
    except ImportError:
        return None, {"configured": True, "library": False, "total": 0, "sent": 0, "failed": 0,
                      "pruned": 0, "detail": "pywebpush not installed — `pip install pywebpush`"}


async def _dispatch(subs: list[dict], title, body, url, icon, tag) -> dict:
    libs, no_op = _guard()
    if no_op is not None:
        return {**no_op, "total": len(subs)}
    webpush, WebPushException = libs
    coll = _coll()
    payload = json.dumps({"title": title, "body": body, "url": url,
                          "icon": icon or "/icon-192.png", "tag": tag})
    claims = {"sub": os.environ.get("VAPID_SUBJECT") or _DEFAULT_SUBJECT}
    priv = os.environ.get("VAPID_PRIVATE_KEY")
    sem = asyncio.Semaphore(_SEND_CONCURRENCY)

    async def _one(s):
        info = {"endpoint": s["endpoint"], "keys": {"p256dh": s["p256dh"], "auth": s["auth"]}}
        async with sem:
            try:
                # pywebpush.webpush is blocking network I/O → off the event loop.
                await asyncio.to_thread(webpush, subscription_info=info, data=payload,
                                        vapid_private_key=priv, vapid_claims=dict(claims))
                await coll.update_one({"_id": s["_id"]},
                                      {"$set": {"lastSentAt": _now(), "failures": 0, "lastError": None}})
                return ("sent", None)
            except WebPushException as e:
                status = getattr(getattr(e, "response", None), "status_code", None)
                await _mark_failure(coll, s, e)
                return ("failed", status)
            except Exception as e:
                await _mark_failure(coll, s, e)
                return ("failed", None)

    results = await asyncio.gather(*[_one(s) for s in subs])
    sent = sum(1 for r, _ in results if r == "sent")
    failed = sum(1 for r, _ in results if r == "failed")
    pruned = sum(1 for r, st in results if r == "failed" and st in (404, 410))
    return {"configured": True, "library": True, "total": len(subs),
            "sent": sent, "failed": failed, "pruned": pruned}


async def send_broadcast(title: str, body: str = "", url: str = "/", icon: str | None = None,
                         topic: str | None = None, tag: str | None = None) -> dict:
    """Send a push to every subscription (optionally filtered to a topic/segment)."""
    if not is_configured():
        return {"configured": False, "library": True, "total": 0, "sent": 0, "failed": 0, "pruned": 0,
                "detail": "VAPID keys not set"}
    subs = await _list(topic)
    return await _dispatch(subs, title, body, url, icon, tag)


async def send_to_device(device_id: str, title: str, body: str = "", url: str = "/",
                         icon: str | None = None, tag: str | None = None) -> dict:
    """Send a push to one device's subscriptions (the close-the-loop check-in)."""
    if not is_configured():
        return {"configured": False, "library": True, "total": 0, "sent": 0, "failed": 0, "pruned": 0}
    subs = await _coll().find({"deviceId": device_id}).to_list(length=20)
    return await _dispatch(subs, title, body, url, icon, tag)

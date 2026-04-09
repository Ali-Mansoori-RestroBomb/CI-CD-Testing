"""Churn prediction — score customer order frequency and detect at-risk regulars."""

from __future__ import annotations

import hashlib
from collections import Counter
from datetime import datetime, timedelta, timezone

import structlog
from bson import ObjectId

from src.config.database import get_mongo_client
from src.services.supabase_client import _get_pool

log = structlog.get_logger()

MIN_ORDERS_FOR_SCORING = 3
AT_RISK_MULTIPLIER = 1.5
CHURNED_MULTIPLIER = 3.0


def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client else None


def _parse_rid(r):
    try:
        return ObjectId(r) if len(str(r)) == 24 else r
    except Exception:
        return r


def _phone_hash(restaurant_id: str, normalized_phone: str) -> str:
    key = f"{restaurant_id}:{normalized_phone}".encode("utf-8")
    return hashlib.sha256(key).hexdigest()


def _phone_last4(normalized_phone: str) -> str | None:
    if not normalized_phone:
        return None
    if len(normalized_phone) >= 4:
        return normalized_phone[-4:]
    return normalized_phone


def _naive_utc(dt: datetime) -> datetime:
    if dt is None:
        return datetime.now(timezone.utc).replace(tzinfo=None)
    if getattr(dt, "tzinfo", None) is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


async def _get_customer_order_history(restaurant_id: str) -> list[dict]:
    """
    For each customer with ≥ MIN_ORDERS_FOR_SCORING served/delivered orders in window,
    return grouped doc: phone_norm, name, order_count, timestamps, item_names (first line per order).
    """
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    since = datetime.now(timezone.utc) - timedelta(days=180)

    pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "customerPhone": {"$exists": True, "$ne": ""},
                "createdAt": {"$gte": since},
            }
        },
        {
            "$addFields": {
                "phoneNorm": {
                    "$regexReplace": {
                        "input": {"$ifNull": ["$customerPhone", ""]},
                        "regex": "[^0-9]",
                        "replacement": "",
                    }
                }
            }
        },
        {"$match": {"phoneNorm": {"$ne": ""}}},
        {"$sort": {"createdAt": 1}},
        {
            "$group": {
                "_id": "$phoneNorm",
                "name": {"$last": "$customerName"},
                "order_count": {"$sum": 1},
                "timestamps": {"$push": "$createdAt"},
                "item_names": {"$push": {"$arrayElemAt": ["$items.name", 0]}},
            }
        },
        {"$match": {"order_count": {"$gte": MIN_ORDERS_FOR_SCORING}}},
    ]
    coll = db["orders"]
    try:
        return await coll.aggregate(pipeline).to_list(length=5000)
    except Exception as e:
        log.warning("churn_aggregate_failed", error=str(e))
        return []


def _compute_frequency(timestamps: list) -> float | None:
    if len(timestamps) < 2:
        return None
    sorted_ts = sorted(timestamps)
    gaps = []
    for i in range(len(sorted_ts) - 1):
        a, b = sorted_ts[i], sorted_ts[i + 1]
        if hasattr(a, "replace") and a.tzinfo is not None:
            a = a.astimezone(timezone.utc).replace(tzinfo=None)
        if hasattr(b, "replace") and b.tzinfo is not None:
            b = b.astimezone(timezone.utc).replace(tzinfo=None)
        if isinstance(a, datetime) and isinstance(b, datetime):
            gaps.append((b - a).days)
    return sum(gaps) / len(gaps) if gaps else None


def _get_fav_item(item_names: list) -> str | None:
    if not item_names:
        return None
    c = Counter([str(n).strip() for n in item_names if n and str(n).strip()])
    return c.most_common(1)[0][0] if c else None


def _map_segment(internal: str) -> str:
    if internal == "loyal":
        return "vip"
    return internal


def _score_customer(
    order_count: int, avg_gap: float | None, last_ts: datetime, now: datetime
) -> tuple[float, str]:
    if avg_gap is None or avg_gap <= 0:
        return 0.0, "new"

    if hasattr(last_ts, "replace") and last_ts.tzinfo is not None:
        last_ts = last_ts.astimezone(timezone.utc).replace(tzinfo=None)
    if hasattr(now, "replace") and now.tzinfo is not None:
        now = now.astimezone(timezone.utc).replace(tzinfo=None)

    days_since = (now - last_ts).days
    ratio = days_since / avg_gap

    if ratio >= CHURNED_MULTIPLIER:
        return min(1.0, ratio / CHURNED_MULTIPLIER), "churned"
    if ratio >= AT_RISK_MULTIPLIER:
        span = CHURNED_MULTIPLIER - AT_RISK_MULTIPLIER
        return (ratio - AT_RISK_MULTIPLIER) / span if span > 0 else 0.0, "at_risk"
    if order_count >= 8:
        return 0.0, "loyal"
    return 0.0, "regular"


async def _replace_stored_scores(restaurant_id: str, scores: list[dict]) -> None:
    pool = await _get_pool()
    if pool is None:
        return
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    "DELETE FROM customer_churn_scores WHERE restaurant_id = %s",
                    (restaurant_id,),
                )
                for s in scores:
                    await cur.execute(
                        """
                        INSERT INTO customer_churn_scores
                            (restaurant_id, phone_hash, name, phone_last4, segment, order_count,
                             avg_gap_days, last_order_at, days_since_last, churn_score, fav_item_name, updated_at)
                        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,now())
                        """,
                        (
                            restaurant_id,
                            s["phone_hash"],
                            s["name"],
                            s["phone_last4"],
                            _map_segment(s["segment_internal"]),
                            s["order_count"],
                            s["avg_gap_days"],
                            s["last_order_at"],
                            s["days_since_last"],
                            s["churn_score"],
                            s["fav_item_name"],
                        ),
                    )
    except Exception as e:
        log.warning("store_customer_churn_scores_failed", error=str(e))


async def run_churn_scan(restaurant_id: str) -> dict:
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    customers = await _get_customer_order_history(restaurant_id)

    scores: list[dict] = []
    for c in customers:
        phone_norm = str(c["_id"] or "").strip()
        if not phone_norm:
            continue
        phash = _phone_hash(restaurant_id, phone_norm)
        last4 = _phone_last4(phone_norm)
        timestamps = c.get("timestamps") or []
        avg_gap = _compute_frequency(timestamps)
        raw_last = timestamps[-1] if timestamps else now
        last_ts = _naive_utc(raw_last) if isinstance(raw_last, datetime) else now
        churn_score, segment_internal = _score_customer(
            int(c["order_count"]), avg_gap, last_ts, now
        )
        days_since = max(0, (now - last_ts).days)

        scores.append(
            {
                "phone_hash": phash,
                "name": (c.get("name") or "").strip() or None,
                "phone_last4": last4,
                "segment_internal": segment_internal,
                "order_count": int(c["order_count"]),
                "avg_gap_days": round(avg_gap, 1) if avg_gap is not None else None,
                "last_order_at": last_ts,
                "days_since_last": days_since,
                "churn_score": round(churn_score, 3),
                "fav_item_name": _get_fav_item(c.get("item_names") or []),
            }
        )

    await _replace_stored_scores(restaurant_id, scores)

    at_risk_sorted = sorted(
        [s for s in scores if s["segment_internal"] == "at_risk"],
        key=lambda x: x["days_since_last"],
        reverse=True,
    )[:10]

    def row_public(s: dict) -> dict:
        return {
            "name": s["name"] or (f"···{s['phone_last4']}" if s.get("phone_last4") else "Customer"),
            "phone_last4": s.get("phone_last4"),
            "days_since_last": s["days_since_last"],
            "avg_gap_days": s["avg_gap_days"],
            "fav_item": s.get("fav_item_name"),
            "order_count": s["order_count"],
        }

    return {
        "scanned": len(scores),
        "at_risk_count": len([s for s in scores if s["segment_internal"] == "at_risk"]),
        "churned_count": len([s for s in scores if s["segment_internal"] == "churned"]),
        "loyal_count": len([s for s in scores if s["segment_internal"] == "loyal"]),
        "at_risk": [row_public(s) for s in at_risk_sorted],
        "last_updated": datetime.now(timezone.utc).isoformat(),
    }


async def get_churn_report(restaurant_id: str) -> dict | None:
    """Fetch latest churn report from Supabase (does not re-scan)."""
    pool = await _get_pool()
    if pool is None:
        return None
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    SELECT segment::text AS segment, COUNT(*)::int AS c
                    FROM customer_churn_scores
                    WHERE restaurant_id = %s
                    GROUP BY segment
                    """,
                    (restaurant_id,),
                )
                seg_rows = await cur.fetchall()
                counts = {r["segment"]: r["c"] for r in seg_rows}

                await cur.execute(
                    """
                    SELECT name, phone_last4, segment::text AS segment, order_count, avg_gap_days,
                           days_since_last, churn_score, fav_item_name, updated_at
                    FROM customer_churn_scores
                    WHERE restaurant_id = %s AND segment = 'at_risk'
                    ORDER BY days_since_last DESC NULLS LAST, churn_score DESC
                    LIMIT 10
                    """,
                    (restaurant_id,),
                )
                at_risk_rows = await cur.fetchall()

                await cur.execute(
                    """
                    SELECT MAX(updated_at) AS mx FROM customer_churn_scores WHERE restaurant_id = %s
                    """,
                    (restaurant_id,),
                )
                mx = await cur.fetchone()
                last_updated = mx["mx"].isoformat() if mx and mx.get("mx") else None

                if not seg_rows and not at_risk_rows:
                    return None

                def row_from_db(r: dict) -> dict:
                    nm = (r.get("name") or "").strip()
                    pl4 = r.get("phone_last4")
                    return {
                        "name": nm or (f"···{pl4}" if pl4 else "Customer"),
                        "phone_last4": pl4,
                        "days_since_last": r.get("days_since_last"),
                        "avg_gap_days": float(r["avg_gap_days"])
                        if r.get("avg_gap_days") is not None
                        else None,
                        "fav_item": r.get("fav_item_name"),
                        "order_count": r.get("order_count"),
                    }

                return {
                    "scanned": sum(counts.values()),
                    "at_risk_count": counts.get("at_risk", 0),
                    "churned_count": counts.get("churned", 0),
                    # `loyal` scoring label is stored as Postgres enum `vip` (see _map_segment).
                    "loyal_count": counts.get("vip", 0),
                    "at_risk": [row_from_db(dict(r)) for r in at_risk_rows],
                    "last_updated": last_updated,
                }
    except Exception as e:
        log.warning("get_churn_report_failed", error=str(e))
        return None

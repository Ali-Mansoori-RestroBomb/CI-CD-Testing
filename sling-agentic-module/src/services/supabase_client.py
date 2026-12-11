"""Supabase/PostgreSQL client — async CRUD for customer_profiles, customer_memories."""

from __future__ import annotations

import json
import structlog
from psycopg_pool import AsyncConnectionPool
from psycopg.rows import dict_row

from src.config.settings import settings

log = structlog.get_logger()

_pool: AsyncConnectionPool | None = None


async def _get_pool() -> AsyncConnectionPool | None:
    global _pool
    if not settings.database_url:
        return None
    if _pool is None:
        try:
            pool = AsyncConnectionPool(
                conninfo=settings.database_url,
                min_size=1,
                max_size=4,
                kwargs={"row_factory": dict_row},
            )
            await pool.open()
            _pool = pool
        except Exception as e:
            log.warning("supabase_pool_init_failed", error=str(e))
            return None
    return _pool


def _invalidate_pool() -> None:
    """Reset the cached pool so the next _get_pool() call recreates it."""
    global _pool
    if _pool is not None:
        log.warning("supabase_pool_invalidated")
        old = _pool
        _pool = None
        try:
            import asyncio
            asyncio.get_event_loop().create_task(old.close())
        except Exception:
            pass


from contextlib import asynccontextmanager


@asynccontextmanager
async def get_connection():
    """Get a Supabase connection. Auto-invalidates pool on failure.

    Usage:
        async with get_connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(...)

    Yields None if pool is unavailable (caller must check).
    """
    pool = await _get_pool()
    if pool is None:
        yield None
        return
    try:
        async with pool.connection() as conn:
            yield conn
    except Exception:
        _invalidate_pool()
        raise


async def check_pool_status() -> str:
    """Health check: returns 'connected', 'not_configured', or 'error: ...'."""
    try:
        async with get_connection() as conn:
            if conn is None:
                return "not_configured"
            async with conn.cursor() as cur:
                await cur.execute("SELECT 1")
        return "connected"
    except Exception as e:
        return f"error: {str(e)[:80]}"


async def upsert_customer_profile(
    restaurant_id: str,
    phone_hash: str,
    name: str | None = None,
) -> dict | None:
    """Upsert customer_profiles. Returns profile row or None."""
    try:
        async with get_connection() as conn:
            if conn is None:
                return None
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    INSERT INTO customer_profiles (restaurant_id, phone_hash, name, visit_count, first_seen, last_seen)
                    VALUES (%s, %s, %s, 1, now(), now())
                    ON CONFLICT (restaurant_id, phone_hash) DO UPDATE SET
                        visit_count = customer_profiles.visit_count + 1,
                        last_seen = now(),
                        name = COALESCE(NULLIF(trim(EXCLUDED.name), ''), customer_profiles.name),
                        updated_at = now()
                    RETURNING id, restaurant_id, phone_hash, name, visit_count, first_seen, last_seen, segment,
                           last_order_items, fav_items, preferred_mood
                    """,
                    (restaurant_id, phone_hash, name or ""),
                )
                row = await cur.fetchone()
                return dict(row) if row else None
    except Exception as e:
        log.warning("upsert_customer_profile_failed", error=str(e))
        return None


async def get_customer_profile(restaurant_id: str, phone_hash: str) -> dict | None:
    """Fetch customer_profile by restaurant_id and phone_hash."""
    try:
        async with get_connection() as conn:
            if conn is None:
                return None
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    SELECT id, restaurant_id, phone_hash, name, visit_count, first_seen, last_seen, segment,
                           ltv_score, churn_risk, dietary, taste_profile,
                           last_order_items, fav_items, preferred_mood
                    FROM customer_profiles
                    WHERE restaurant_id = %s AND phone_hash = %s
                    """,
                    (restaurant_id, phone_hash),
                )
                row = await cur.fetchone()
                return dict(row) if row else None
    except Exception as e:
        log.warning("get_customer_profile_failed", error=str(e))
        return None


async def get_customer_memories(
    customer_profile_id: str,
    restaurant_id: str,
    memory_types: list[str] | None = None,
) -> list[dict]:
    """Fetch customer_memories, optionally filtered by type."""
    try:
        async with get_connection() as conn:
            if conn is None:
                return []
            async with conn.cursor() as cur:
                if memory_types:
                    await cur.execute(
                        """
                        SELECT id, customer_profile_id, memory_type, content, confidence
                        FROM customer_memories
                        WHERE customer_profile_id = %s AND restaurant_id = %s
                          AND memory_type = ANY(%s)
                          AND (expires_at IS NULL OR expires_at > now())
                        ORDER BY created_at DESC
                        """,
                        (customer_profile_id, restaurant_id, memory_types),
                    )
                else:
                    await cur.execute(
                        """
                        SELECT id, customer_profile_id, memory_type, content, confidence
                        FROM customer_memories
                        WHERE customer_profile_id = %s AND restaurant_id = %s
                          AND (expires_at IS NULL OR expires_at > now())
                        ORDER BY created_at DESC
                        """,
                        (customer_profile_id, restaurant_id),
                    )
                rows = await cur.fetchall()
                return [dict(r) for r in rows]
    except Exception as e:
        log.warning("get_customer_memories_failed", error=str(e))
        return []


def _merge_fav_items(existing: list | None, order_items: list[dict]) -> list[dict]:
    fav_counts: dict[str, dict] = {}
    for item in existing or []:
        if not isinstance(item, dict):
            continue
        iid = str(item.get("id") or "")
        if not iid:
            continue
        fav_counts[iid] = {
            "id": iid,
            "name": str(item.get("name") or ""),
            "count": int(item.get("count", 1) or 1),
        }
    for raw in order_items or []:
        iid = str(raw.get("menuItemId") or raw.get("id") or "")
        if not iid:
            continue
        nm = str(raw.get("name") or "")
        q = int(raw.get("quantity", 1) or 1)
        if iid in fav_counts:
            fav_counts[iid]["count"] = fav_counts[iid].get("count", 1) + q
            if nm and not fav_counts[iid].get("name"):
                fav_counts[iid]["name"] = nm
        else:
            fav_counts[iid] = {"id": iid, "name": nm, "count": q}
    return sorted(fav_counts.values(), key=lambda x: x["count"], reverse=True)[:10]


async def update_customer_profile_memory(
    restaurant_id: str,
    phone_hash: str,
    name: str | None,
    order_items: list[dict],
    preferred_mood: str | None = None,
) -> bool:
    """Update last order, merged favorites, and optional mood. Does not change visit_count."""
    row = await get_customer_profile(restaurant_id, phone_hash)
    if not row:
        log.warning("update_customer_memory_no_profile", restaurant_id=restaurant_id[:16])
        return False

    existing_fav = row.get("fav_items")
    if isinstance(existing_fav, str):
        try:
            existing_fav = json.loads(existing_fav)
        except json.JSONDecodeError:
            existing_fav = []
    if not isinstance(existing_fav, list):
        existing_fav = []

    fav_items = _merge_fav_items(existing_fav, order_items)
    last_order_items: list[dict] = []
    for i in (order_items or [])[:6]:
        iid = str(i.get("menuItemId") or i.get("id") or "")
        if not iid:
            continue
        last_order_items.append(
            {
                "id": iid,
                "name": str(i.get("name") or ""),
                "qty": int(i.get("quantity", 1) or 1),
            }
        )

    new_mood = row.get("preferred_mood")
    if preferred_mood is not None and str(preferred_mood).strip():
        new_mood = str(preferred_mood).strip()[:120]

    new_name = row.get("name")
    if name and str(name).strip():
        new_name = str(name).strip()[:200]

    try:
        async with get_connection() as conn:
            if conn is None:
                return False
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    UPDATE customer_profiles SET
                        last_order_items = %s::jsonb,
                        fav_items = %s::jsonb,
                        preferred_mood = %s,
                        name = COALESCE(NULLIF(trim(%s), ''), name),
                        updated_at = now()
                    WHERE restaurant_id = %s AND phone_hash = %s
                    """,
                    (
                        json.dumps(last_order_items),
                        json.dumps(fav_items),
                        new_mood,
                        new_name or "",
                        restaurant_id,
                        phone_hash,
                    ),
                )
        return True
    except Exception as e:
        log.warning("update_customer_profile_memory_failed", error=str(e))
        return False


def _training_sql_columns(keys: tuple[str, ...]) -> str:
    return ", ".join(f'"{k}"' if k == "input" else k for k in keys)


async def insert_training_data(row: dict) -> bool:
    """Insert one training example. Fire-and-forget safe; returns False on error."""
    try:
        async with get_connection() as conn:
            if conn is None:
                return False
            keys = tuple(row.keys())
            cols = _training_sql_columns(keys)
            placeholders = ", ".join(f"%({k})s" for k in keys)
            async with conn.cursor() as cur:
                await cur.execute(
                    f"INSERT INTO training_data ({cols}) VALUES ({placeholders})",
                    row,
                )
        return True
    except Exception as e:
        log.warning("insert_training_data_failed", error=str(e))
        return False

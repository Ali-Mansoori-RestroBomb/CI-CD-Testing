"""Supabase/PostgreSQL client — async CRUD for customer_profiles, customer_memories."""

from __future__ import annotations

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
            _pool = AsyncConnectionPool(
                conninfo=settings.database_url,
                min_size=1,
                max_size=4,
                kwargs={"row_factory": dict_row},
            )
            await _pool.open()
        except Exception as e:
            log.warning("supabase_pool_init_failed", error=str(e))
            return None
    return _pool


async def upsert_customer_profile(
    restaurant_id: str,
    phone_hash: str,
    name: str | None = None,
) -> dict | None:
    """Upsert customer_profiles. Returns profile row or None."""
    pool = await _get_pool()
    if not pool:
        return None
    try:
        async with pool.connection() as conn:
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
                    RETURNING id, restaurant_id, phone_hash, name, visit_count, first_seen, last_seen, segment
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
    pool = await _get_pool()
    if not pool:
        return None
    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    SELECT id, restaurant_id, phone_hash, name, visit_count, first_seen, last_seen, segment,
                           ltv_score, churn_risk, dietary, taste_profile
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
    pool = await _get_pool()
    if not pool:
        return []
    try:
        async with pool.connection() as conn:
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

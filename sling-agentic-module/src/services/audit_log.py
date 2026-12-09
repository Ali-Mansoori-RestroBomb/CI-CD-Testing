"""Brain audit logging — writes to brain_audit_log table in Supabase."""

from __future__ import annotations

import json
import structlog
from psycopg_pool import AsyncConnectionPool

from src.config.settings import settings

log = structlog.get_logger()

_audit_pool: AsyncConnectionPool | None = None


async def _get_audit_pool() -> AsyncConnectionPool | None:
    global _audit_pool
    if not settings.database_url:
        return None
    if _audit_pool is None:
        try:
            pool = AsyncConnectionPool(
                conninfo=settings.database_url,
                min_size=1,
                max_size=2,
                kwargs={"autocommit": True},
            )
            await pool.open()
            _audit_pool = pool
        except Exception as e:
            log.warning("brain_audit_pool_init_failed", error=str(e))
            return None
    return _audit_pool


async def log_brain_action(
    restaurant_id: str,
    action_type: str,
    *,
    pipeline: str | None = None,
    model_used: str | None = None,
    tokens_in: int | None = None,
    tokens_out: int | None = None,
    cost_usd: float | None = None,
    latency_ms: int | None = None,
    deterministic: bool = False,
    metadata: dict | None = None,
) -> None:
    """Log a brain action to brain_audit_log. Fire-and-forget; swallows errors."""
    pool = await _get_audit_pool()
    if pool is None:
        return
    try:
        meta_param = json.dumps(metadata, default=str) if metadata is not None else None
        async with pool.connection() as conn:
            await conn.execute(
                """
                INSERT INTO brain_audit_log (restaurant_id, action_type, pipeline, model_used,
                    tokens_in, tokens_out, cost_usd, latency_ms, deterministic, metadata)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                """,
                (
                    restaurant_id,
                    action_type,
                    pipeline,
                    model_used,
                    tokens_in,
                    tokens_out,
                    cost_usd,
                    latency_ms,
                    deterministic,
                    meta_param,
                ),
            )
    except Exception as e:
        log.warning("brain_audit_log_failed", action_type=action_type, error=str(e))

"""Brain stats — usage statistics for system health dashboard."""

from __future__ import annotations

import structlog

from src.services.supabase_client import _get_pool

log = structlog.get_logger()


async def get_brain_stats(restaurant_id: str) -> dict:
    """Get brain usage statistics for a restaurant from Supabase audit/training tables."""
    pool = await _get_pool()
    if pool is None:
        return {"stats": {}, "available": False, "reason": "database_unavailable"}

    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                # Total brain actions (from audit log)
                await cur.execute(
                    "SELECT COUNT(*) FROM brain_audit_log WHERE restaurant_id = %s",
                    (restaurant_id,),
                )
                row = await cur.fetchone()
                total_actions = row[0] if row else 0

                # Actions by type (last 30 days)
                await cur.execute(
                    "SELECT action_type, COUNT(*) as cnt "
                    "FROM brain_audit_log "
                    "WHERE restaurant_id = %s AND created_at > NOW() - INTERVAL '30 days' "
                    "GROUP BY action_type ORDER BY cnt DESC LIMIT 10",
                    (restaurant_id,),
                )
                action_rows = await cur.fetchall()
                action_breakdown = {r[0]: r[1] for r in action_rows} if action_rows else {}

                # Training examples logged
                await cur.execute(
                    "SELECT feature, COUNT(*) as cnt "
                    "FROM training_examples "
                    "WHERE restaurant_id = %s "
                    "GROUP BY feature ORDER BY cnt DESC",
                    (restaurant_id,),
                )
                training_rows = await cur.fetchall()
                training_breakdown = {r[0]: r[1] for r in training_rows} if training_rows else {}

                # Pulse count
                await cur.execute(
                    "SELECT COUNT(*) FROM daily_pulses WHERE restaurant_id = %s",
                    (restaurant_id,),
                )
                row = await cur.fetchone()
                pulse_count = row[0] if row else 0

                return {
                    "stats": {
                        "total_actions": total_actions,
                        "actions_last_30d": action_breakdown,
                        "training_examples": training_breakdown,
                        "pulse_count": pulse_count,
                    },
                    "available": True,
                }
    except Exception as e:
        log.warning("brain_stats_query_failed", error=str(e)[:100])
        # Tables might not exist yet — return graceful fallback
        return {
            "stats": {"total_actions": 0, "actions_last_30d": {}, "training_examples": {}, "pulse_count": 0},
            "available": True,
            "note": "Some stats tables may not exist yet",
        }

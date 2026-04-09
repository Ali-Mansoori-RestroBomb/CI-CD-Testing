"""Inventory scan — triggered by cron to refresh alerts and check stock levels."""

from __future__ import annotations

import structlog

from src.orchestrator.inventory_alerts import get_inventory_alerts

log = structlog.get_logger()


async def run_inventory_scan(restaurant_id: str) -> dict:
    """Full inventory scan: re-compute alerts and persist to Supabase.

    This is the endpoint called by the Node.js cron (every 4 hours).
    It delegates to get_inventory_alerts with persist=True.
    """
    try:
        result = await get_inventory_alerts(restaurant_id, persist=True)
        alert_count = len(result.get("alerts", []))
        log.info("inventory_scan_complete", restaurant_id=restaurant_id, alerts=alert_count)
        return {
            "scanned": True,
            "restaurant_id": restaurant_id,
            "alert_count": alert_count,
            "alerts": result.get("alerts", []),
        }
    except Exception as e:
        log.error("inventory_scan_failed", restaurant_id=restaurant_id, error=str(e)[:100])
        return {"scanned": False, "restaurant_id": restaurant_id, "error": str(e)[:100]}


async def execute_inventory_action(restaurant_id: str, action_type: str, item_id: str, **kwargs) -> dict:
    """Execute a specific inventory action (e.g., mark as reordered, dismiss alert).

    Currently supports:
    - dismiss: Dismiss an alert
    - acknowledge: Mark alert as seen
    """
    from src.services.supabase_client import _get_pool

    pool = await _get_pool()
    if pool is None:
        return {"success": False, "error": "Database unavailable"}

    try:
        async with pool.connection() as conn:
            async with conn.cursor() as cur:
                if action_type == "dismiss":
                    await cur.execute(
                        "UPDATE inventory_alerts SET status = 'dismissed' "
                        "WHERE restaurant_id = %s AND mongo_ingredient_id = %s AND status = 'pending'",
                        (restaurant_id, item_id),
                    )
                elif action_type == "acknowledge":
                    await cur.execute(
                        "UPDATE inventory_alerts SET status = 'acknowledged' "
                        "WHERE restaurant_id = %s AND mongo_ingredient_id = %s AND status = 'pending'",
                        (restaurant_id, item_id),
                    )
                else:
                    return {"success": False, "error": f"Unknown action type: {action_type}"}

                return {"success": True, "action": action_type, "item_id": item_id}
    except Exception as e:
        log.error("inventory_action_failed", error=str(e)[:100])
        return {"success": False, "error": str(e)[:100]}

# sling-agentic-module/src/orchestrator/training_aggregator.py
from __future__ import annotations
import logging
from typing import Iterable, Any, Optional

import structlog

from src.services.boundary import (
    anonymise_for_training, CanonicalOrder, Aggregate, BoundaryViolation,
    BOUNDARY_VERSION, _truncate_hour,
)

log = logging.getLogger(__name__)
slog = structlog.get_logger()


def _count_dropped_orders(orders_list: list[CanonicalOrder], aggregates: list[Aggregate]) -> int:
    """Number of input orders that did NOT contribute to any written aggregate.

    An order is "kept" if at least one of its lines landed in a bucket that
    survived suppression. The rest were dropped by the suppression floor /
    concentration guard.
    """
    kept_keys = {
        (a.restaurant_id, a.hour_bucket, a.item_id, a.item_category, a.channel)
        for a in aggregates
    }
    if not kept_keys:
        return len(orders_list)
    dropped = 0
    for o in orders_list:
        bucket_time = _truncate_hour(o.placed_at)
        contributed = any(
            (o.restaurant_id, bucket_time, line.item_id, line.category, o.channel) in kept_keys
            for line in o.lines
        )
        if not contributed:
            dropped += 1
    return dropped


async def _audit_boundary_run(restaurant_id: Optional[str], action: str, metadata: dict) -> None:
    """Write a boundary audit entry (spec §6.6). Best-effort, never raises.

    Writes a row to the Supabase `brain_audit_log` table via the existing
    audit_log helper when DATABASE_URL is configured; always also emits a
    structured log line so there is a record even when the DB is unavailable.
    """
    slog.info("boundary.audit", action=action, restaurant_id=restaurant_id, **metadata)
    try:
        from src.services.audit_log import log_brain_action
        await log_brain_action(
            restaurant_id or "unknown",
            action,
            pipeline="connect_boundary",
            deterministic=True,
            metadata={**metadata, "boundaryVersion": BOUNDARY_VERSION},
        )
    except Exception as e:  # pragma: no cover - defensive
        slog.warning("boundary.audit_failed", action=action, error=str(e))


async def aggregate_and_persist(
    orders: Iterable[CanonicalOrder],
    supabase_client: Any,
    import_id: Optional[str] = None,
) -> dict:
    """
    Run the boundary anonymisation over the given orders and persist the result.
    `supabase_client` is expected to have async `execute(query, *params)` and
    `executemany(query, params_iter)` methods.

    Idempotent: deletes any existing aggregates for the affected
    (restaurant_id, hour_bucket) pairs before inserting.
    Returns a summary dict for the caller (logged + returned for audit metadata).
    Writes a boundary audit entry on every run (spec §6.6).
    """
    orders_list = list(orders)
    input_count = len(orders_list)
    if not orders_list:
        summary = {
            "writtenAggregates": 0,
            "droppedBySuppression": 0,
            "droppedByKAnonymity": 0,  # backward-compat alias
            "inputOrderCount": 0,
            "importId": import_id,
            "boundaryVersion": BOUNDARY_VERSION,
        }
        return summary

    rid_for_audit = orders_list[0].restaurant_id

    try:
        aggregates: list[Aggregate] = anonymise_for_training(orders_list)
    except BoundaryViolation as e:
        await _audit_boundary_run(
            rid_for_audit, "boundary.violation",
            {"reason": str(e), "inputOrderCount": input_count, "importId": import_id},
        )
        raise

    dropped = _count_dropped_orders(orders_list, aggregates)

    if not aggregates:
        summary = {
            "writtenAggregates": 0,
            "droppedBySuppression": dropped,
            "droppedByKAnonymity": dropped,  # backward-compat alias
            "inputOrderCount": input_count,
            "importId": import_id,
            "boundaryVersion": BOUNDARY_VERSION,
        }
        await _audit_boundary_run(rid_for_audit, "boundary.aggregate", {
            "inputOrderCount": input_count,
            "bucketsWritten": 0,
            "droppedBySuppression": dropped,
            "importId": import_id,
        })
        return summary

    rid = aggregates[0].restaurant_id
    affected_hours = sorted({a.hour_bucket for a in aggregates})

    # idempotent: clear affected buckets then re-insert
    await supabase_client.execute(
        "DELETE FROM training_aggregates WHERE restaurant_id = $1 AND hour_bucket = ANY($2::timestamptz[])",
        rid, affected_hours
    )
    rows = [
        (
            a.restaurant_id, a.hour_bucket, a.item_id, a.item_category,
            a.qty_sum, a.revenue_sum, a.day_of_week, a.channel,
            a.weather_bucket, a.source_pos,
        )
        for a in aggregates
    ]
    await supabase_client.executemany(
        "INSERT INTO training_aggregates "
        "(restaurant_id, hour_bucket, item_id, item_category, qty_sum, revenue_sum, day_of_week, channel, weather_bucket, source_pos) "
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        rows,
    )

    summary = {
        "writtenAggregates": len(aggregates),
        "droppedBySuppression": dropped,
        "droppedByKAnonymity": dropped,  # backward-compat alias
        "inputOrderCount": input_count,
        "importId": import_id,
        "boundaryVersion": BOUNDARY_VERSION,
    }
    await _audit_boundary_run(rid, "boundary.aggregate", {
        "inputOrderCount": input_count,
        "bucketsWritten": len(aggregates),
        "droppedBySuppression": dropped,
        "importId": import_id,
    })
    return summary

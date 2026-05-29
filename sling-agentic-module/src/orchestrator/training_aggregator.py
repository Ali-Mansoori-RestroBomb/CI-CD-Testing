# sling-agentic-module/src/orchestrator/training_aggregator.py
from __future__ import annotations
import logging
from typing import Iterable, Any
from src.services.boundary import anonymise_for_training, CanonicalOrder, Aggregate

log = logging.getLogger(__name__)

async def aggregate_and_persist(orders: Iterable[CanonicalOrder], supabase_client: Any) -> dict:
    """
    Run the boundary anonymisation over the given orders and persist the result.
    `supabase_client` is expected to have async `execute(query, *params)` and `executemany(query, params_iter)` methods.

    Idempotent: deletes any existing aggregates for the affected (restaurant_id, hour_bucket) pairs before inserting.
    Returns a summary dict for the caller (logged + returned to caller for audit metadata).
    """
    orders_list = list(orders)
    if not orders_list:
        return {"writtenAggregates": 0, "droppedByKAnonymity": 0, "inputOrderCount": 0}

    aggregates: list[Aggregate] = anonymise_for_training(orders_list)
    if not aggregates:
        return {"writtenAggregates": 0, "droppedByKAnonymity": len(orders_list), "inputOrderCount": len(orders_list)}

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

    return {
        "writtenAggregates": len(aggregates),
        "droppedByKAnonymity": 0,
        "inputOrderCount": len(orders_list),
    }

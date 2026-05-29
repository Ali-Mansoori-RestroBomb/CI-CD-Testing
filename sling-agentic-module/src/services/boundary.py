# sling-agentic-module/src/services/boundary.py
from __future__ import annotations
from dataclasses import dataclass, field
from datetime import datetime
from collections import defaultdict
from typing import Optional

K_ANONYMITY_MIN = 5

FORBIDDEN_INPUT_FIELDS = frozenset({
    "customer_name", "customer_phone", "customer_email", "customer_address",
    "customer_id", "order_id", "order_notes", "delivery_address", "rider_phone",
    "upi_id", "card_last4", "customer_dob",
})

class BoundaryViolation(Exception):
    """Raised when input contains forbidden identifying fields or crosses safety invariants."""

@dataclass
class CanonicalOrderLine:
    item_id: str
    category: str
    qty: int
    unit_price: float
    line_total: float

@dataclass
class CanonicalOrder:
    restaurant_id: str
    placed_at: datetime
    channel: str
    source_pos: str
    lines: list[CanonicalOrderLine] = field(default_factory=list)
    weather_bucket: Optional[str] = None

@dataclass(frozen=True)
class Aggregate:
    restaurant_id: str
    hour_bucket: datetime
    item_id: str
    item_category: str
    qty_sum: int
    revenue_sum: float
    day_of_week: int
    channel: str
    weather_bucket: Optional[str]
    source_pos: str

def _truncate_hour(dt: datetime) -> datetime:
    return dt.replace(minute=0, second=0, microsecond=0)

def _assert_no_forbidden_fields(o: CanonicalOrder) -> None:
    for f in FORBIDDEN_INPUT_FIELDS:
        if hasattr(o, f):
            raise BoundaryViolation(f"forbidden_field:{f}")

def anonymise_for_training(orders: list[CanonicalOrder]) -> list[Aggregate]:
    if not orders:
        return []
    rids = {o.restaurant_id for o in orders}
    if len(rids) > 1:
        raise BoundaryViolation("multi-restaurant batch")
    for o in orders:
        _assert_no_forbidden_fields(o)

    # group by (restaurant_id, hour_bucket, item_id, category, channel)
    buckets: dict[tuple, list[tuple[CanonicalOrder, CanonicalOrderLine]]] = defaultdict(list)
    for o in orders:
        bucket_time = _truncate_hour(o.placed_at)
        for line in o.lines:
            key = (o.restaurant_id, bucket_time, line.item_id, line.category, o.channel)
            buckets[key].append((o, line))

    out: list[Aggregate] = []
    for key, members in buckets.items():
        distinct_orders = {id(m[0]) for m in members}
        if len(distinct_orders) < K_ANONYMITY_MIN:
            continue
        rid, hour_bucket, item_id, category, channel = key
        out.append(Aggregate(
            restaurant_id=rid,
            hour_bucket=hour_bucket,
            item_id=item_id,
            item_category=category,
            qty_sum=sum(line.qty for _, line in members),
            revenue_sum=sum(line.line_total for _, line in members),
            day_of_week=hour_bucket.weekday(),
            channel=channel,
            weather_bucket=members[0][0].weather_bucket,
            source_pos=members[0][0].source_pos,
        ))
    # deterministic order
    out.sort(key=lambda a: (a.restaurant_id, a.hour_bucket.isoformat(), a.item_id, a.channel))
    return out

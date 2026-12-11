# sling-agentic-module/src/services/boundary.py
"""Two-pipeline anonymisation boundary for Restrobomb Connect.

This module is the SINGLE code path that produces rows for the
`training_aggregates` Supabase table (spec §6.1). Everything that crosses from
restaurant-specific data into the shared training pool MUST pass through
`anonymise_for_training`.

Safety design (spec §6.2 / §6.3):

- **Closed allowlist input.** `CanonicalOrder` / `CanonicalOrderLine` are pydantic
  models with `extra='forbid'`. Constructing either with ANY field not declared
  here raises `pydantic.ValidationError`. This flips the guarantee from
  "reject 12 known-bad fields" (a denylist a future POS adapter could route
  around by inventing a new identifier like `loyalty_card_id`) to
  "reject anything not known-good". Only the fields enumerated on these models
  can ever reach the aggregator.

- **UTC hour truncation.** `placed_at` is normalised to UTC and truncated to the
  hour before bucketing. Naive (tz-unaware) datetimes are rejected
  (`BoundaryViolation('naive_datetime')`) so callers must be explicit about
  timezone — an IST 14:37 and a UTC 14:37 must not land in the same bucket.

What the suppression threshold guarantees — and what it does NOT
----------------------------------------------------------------
The boundary cannot count distinct DINERS: by design no diner identifier is ever
an input field (that is the whole point of the allowlist). What we can count is
distinct ORDERS in a (restaurant, hour, item, category, channel) bucket.

`MIN_BUCKET_ORDERS` is therefore an **order-count suppression floor**, NOT
per-diner k-anonymity. A bucket is dropped unless it contains at least
`MIN_BUCKET_ORDERS` distinct orders. This reduces re-identification risk from
low-count cells (a single highly-specific order in an otherwise empty hour), but
it does NOT guarantee that the orders in a kept bucket came from `MIN_BUCKET_ORDERS`
distinct people — five orders could in principle come from one regular customer.
We additionally drop a bucket where a single order constitutes the entire bucket
revenue, to cut the most obvious single-actor cells.

See spec §6 for the auditable description (the ToS §8.3 wording calls this
"k-anonymity"; see the TODO near the threshold — this naming needs counsel sign-off).
"""
from __future__ import annotations
from datetime import datetime, timezone
from collections import defaultdict
from typing import Optional

from pydantic import BaseModel, ConfigDict, field_validator

BOUNDARY_VERSION = "v1.0"

# Minimum distinct ORDERS required to emit a bucket. This is an order-count
# suppression floor, not per-diner k-anonymity (see module docstring).
MIN_BUCKET_ORDERS = 5

# Backward-compat alias. Several callers/tests still import K_ANONYMITY_MIN.
# TODO(dpdpa-counsel): reconcile ToS §8.3 "k-anonymity" wording with the actual
# order-count suppression this enforces; the boundary cannot count distinct diners.
K_ANONYMITY_MIN = MIN_BUCKET_ORDERS


class BoundaryViolation(Exception):
    """Raised when input crosses a safety invariant (e.g. naive datetime, multi-restaurant batch)."""


class CanonicalOrderLine(BaseModel):
    # Closed allowlist: any field not declared here is rejected at construction.
    model_config = ConfigDict(extra="forbid")

    item_id: str
    category: str
    qty: int
    unit_price: float
    line_total: float


class CanonicalOrder(BaseModel):
    # Closed allowlist: any field not declared here is rejected at construction.
    model_config = ConfigDict(extra="forbid")

    restaurant_id: str
    placed_at: datetime
    channel: str
    source_pos: str
    lines: list[CanonicalOrderLine] = []
    weather_bucket: Optional[str] = None


class Aggregate(BaseModel):
    model_config = ConfigDict(frozen=True)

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
    """Normalise to UTC and truncate to the hour. Rejects naive datetimes."""
    if dt.tzinfo is None or dt.tzinfo.utcoffset(dt) is None:
        raise BoundaryViolation("naive_datetime")
    dt_utc = dt.astimezone(timezone.utc)
    return dt_utc.replace(minute=0, second=0, microsecond=0)


def map_mongo_orders_to_canonical(docs: list[dict]) -> list[CanonicalOrder]:
    """Map raw Mongo order documents to CanonicalOrder, copying ONLY safe fields.

    This is the explicit, field-by-field bridge from operational Mongo docs into
    the boundary's closed-allowlist input. It deliberately does NOT splat the
    Mongo doc: any diner identifier the doc carries (customerPhone, customerName,
    loyaltyId, deliveryAddress, per-line instructions, ...) is simply never read.
    Even if a future field were copied by mistake, CanonicalOrder's extra='forbid'
    would reject it — this mapper is the first line of defence, the model the second.

    Orders with no mappable lines (missing item_id) are dropped.
    """
    out: list[CanonicalOrder] = []
    for doc in docs:
        rid = doc.get("restaurantId")
        if rid is None:
            continue
        placed_at = doc.get("placedAt") or doc.get("createdAt")
        if placed_at is None:
            continue
        # channel: prefer cloud-kitchen source, else orderType, else 'unknown'
        channel = doc.get("orderType") or doc.get("source") or "unknown"
        data_origin = doc.get("dataOrigin") or {}
        source_pos = data_origin.get("kind") or "unknown"

        lines: list[CanonicalOrderLine] = []
        for item in (doc.get("items") or []):
            raw_item_id = item.get("menuItemId") or item.get("itemId") or item.get("id")
            if raw_item_id is None:
                continue
            qty = int(item.get("quantity") or 0)
            unit_price = float(item.get("price") or 0.0)
            category = item.get("category")
            lines.append(CanonicalOrderLine(
                item_id=str(raw_item_id),
                category=str(category) if category is not None else "uncategorized",
                qty=qty,
                unit_price=unit_price,
                line_total=round(unit_price * qty, 2),
            ))
        if not lines:
            continue

        out.append(CanonicalOrder(
            restaurant_id=str(rid),
            placed_at=placed_at,
            channel=str(channel),
            source_pos=str(source_pos),
            lines=lines,
        ))
    return out


def anonymise_for_training(orders: list[CanonicalOrder]) -> list[Aggregate]:
    if not orders:
        return []
    rids = {o.restaurant_id for o in orders}
    if len(rids) > 1:
        raise BoundaryViolation("multi-restaurant batch")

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
        # Order-count suppression floor (NOT per-diner k-anonymity — see docstring).
        if len(distinct_orders) < MIN_BUCKET_ORDERS:
            continue
        revenue_sum = sum(line.line_total for _, line in members)
        # Concentration guard: drop a bucket if a single order is the entire
        # bucket revenue (the most obvious single-actor cell). Cheap, defensible.
        if revenue_sum > 0:
            per_order_rev: dict[int, float] = defaultdict(float)
            for o, line in members:
                per_order_rev[id(o)] += line.line_total
            if max(per_order_rev.values()) >= revenue_sum:
                continue
        rid, hour_bucket, item_id, category, channel = key
        out.append(Aggregate(
            restaurant_id=rid,
            hour_bucket=hour_bucket,
            item_id=item_id,
            item_category=category,
            qty_sum=sum(line.qty for _, line in members),
            revenue_sum=revenue_sum,
            day_of_week=hour_bucket.weekday(),
            channel=channel,
            weather_bucket=members[0][0].weather_bucket,
            source_pos=members[0][0].source_pos,
        ))
    # deterministic order
    out.sort(key=lambda a: (a.restaurant_id, a.hour_bucket.isoformat(), a.item_id, a.channel))
    return out

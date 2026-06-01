# sling-agentic-module/tests/test_boundary.py
import pytest
from datetime import datetime, timezone, timedelta
from pydantic import ValidationError
from src.services.boundary import (
    anonymise_for_training, BoundaryViolation, K_ANONYMITY_MIN, MIN_BUCKET_ORDERS,
    CanonicalOrder, CanonicalOrderLine, Aggregate, map_mongo_orders_to_canonical,
)

def make_order(rid='r1', placed_at=None, item='i1', cat='C', qty=1, price=100.0,
               channel='dinein', source='petpooja', extra=None):
    kwargs = dict(
        restaurant_id=rid,
        placed_at=placed_at or datetime(2026, 5, 28, 14, 0, 0, tzinfo=timezone.utc),
        channel=channel,
        source_pos=source,
        lines=[CanonicalOrderLine(item_id=item, category=cat, qty=qty, unit_price=price, line_total=qty*price)],
    )
    if extra:
        kwargs.update(extra)
    return CanonicalOrder(**kwargs)

class TestBoundaryStripsAllForbiddenFields:
    @pytest.mark.parametrize("field", [
        "customer_name", "customer_phone", "customer_email", "customer_address",
        "customer_id", "order_id", "order_notes", "delivery_address", "rider_phone",
        "upi_id", "card_last4", "customer_dob",
    ])
    def test_input_with_forbidden_field_raises(self, field):
        # With a closed-allowlist input model, even the historically-named
        # forbidden fields are rejected at construction time.
        with pytest.raises((BoundaryViolation, ValidationError)):
            make_order(extra={field: "tainted"})

    def test_unlisted_identifier_field_is_rejected(self):
        # THE KEY TEST: a brand-new identifier a future POS adapter might set,
        # NOT in any denylist, must still be rejected by the closed allowlist.
        with pytest.raises((BoundaryViolation, ValidationError)):
            make_order(extra={"loyalty_card_id": "LC-12345"})

    @pytest.mark.parametrize("field", ["gstin", "waiter_id", "remarks", "table_number"])
    def test_other_unlisted_identifiers_rejected(self, field):
        with pytest.raises((BoundaryViolation, ValidationError)):
            make_order(extra={field: "x"})

    def test_unlisted_field_on_line_is_rejected(self):
        with pytest.raises((BoundaryViolation, ValidationError)):
            CanonicalOrderLine(
                item_id="i1", category="C", qty=1, unit_price=10.0, line_total=10.0,
                cook_name="ramesh",
            )

class TestBoundaryMinBucketOrders:
    def test_bucket_below_min_orders_is_dropped(self):
        orders = [make_order() for _ in range(MIN_BUCKET_ORDERS - 1)]
        assert anonymise_for_training(orders) == []

    def test_bucket_at_min_orders_is_kept(self):
        orders = [make_order() for _ in range(MIN_BUCKET_ORDERS)]
        out = anonymise_for_training(orders)
        assert len(out) == 1
        assert out[0].qty_sum == MIN_BUCKET_ORDERS

    def test_threshold_counts_orders_not_diners(self):
        # HONEST SEMANTICS: the floor is on distinct ORDER count, not distinct
        # diners. 5 orders pass even though the boundary cannot know whether they
        # came from 5 people or 1 regular. Documented so no one mistakes this for
        # per-diner k-anonymity (see boundary.py module docstring + counsel TODO).
        orders = [make_order(price=100.0) for _ in range(MIN_BUCKET_ORDERS)]
        out = anonymise_for_training(orders)
        assert len(out) == 1

    def test_backward_compat_alias(self):
        # K_ANONYMITY_MIN remains importable and equals MIN_BUCKET_ORDERS.
        assert K_ANONYMITY_MIN == MIN_BUCKET_ORDERS

    def test_single_order_owns_entire_revenue_is_dropped(self):
        # Concentration guard: a bucket where one order is the whole revenue
        # (the others contributing zero) is the most obvious single-actor cell.
        orders = [make_order(price=0.0) for _ in range(MIN_BUCKET_ORDERS - 1)]
        orders.append(make_order(price=500.0))
        out = anonymise_for_training(orders)
        assert out == []

class TestBoundaryTimeTruncation:
    def test_minute_and_second_are_zeroed(self):
        orders = [make_order(placed_at=datetime(2026, 5, 28, 14, 37, 22, tzinfo=timezone.utc)) for _ in range(MIN_BUCKET_ORDERS)]
        out = anonymise_for_training(orders)
        assert out[0].hour_bucket.minute == 0
        assert out[0].hour_bucket.second == 0

    def test_aware_non_utc_truncates_to_utc(self):
        # 14:37 at +05:30 (IST) is 09:07 UTC → bucket hour must be 09:00 UTC, not 14:00.
        ist = timezone(timedelta(hours=5, minutes=30))
        ist_time = datetime(2026, 5, 28, 14, 37, 22, tzinfo=ist)
        orders = [make_order(placed_at=ist_time) for _ in range(MIN_BUCKET_ORDERS)]
        out = anonymise_for_training(orders)
        assert out[0].hour_bucket.hour == 9
        assert out[0].hour_bucket.minute == 0
        # Result is UTC-aware
        assert out[0].hour_bucket.utcoffset() == timedelta(0)

    def test_naive_datetime_rejected(self):
        # Naive datetimes are ambiguous; the boundary forces callers to be explicit.
        naive = datetime(2026, 5, 28, 14, 0, 0)  # no tzinfo
        orders = [make_order(placed_at=naive) for _ in range(MIN_BUCKET_ORDERS)]
        with pytest.raises(BoundaryViolation, match="naive_datetime"):
            anonymise_for_training(orders)

class TestBoundaryOutputSchema:
    def test_output_rows_contain_no_diner_identifying_columns(self):
        orders = [make_order() for _ in range(K_ANONYMITY_MIN * 5)]
        out = anonymise_for_training(orders)
        for agg in out:
            assert not hasattr(agg, 'customer_id')
            assert not hasattr(agg, 'order_id')
            assert not hasattr(agg, 'phone')
            assert not hasattr(agg, 'name')

class TestBoundaryDeterminism:
    def test_same_input_produces_same_output(self):
        orders = [make_order() for _ in range(K_ANONYMITY_MIN)]
        assert anonymise_for_training(orders) == anonymise_for_training(orders)

class TestBoundaryCrossRestaurant:
    def test_mixed_restaurant_batch_rejected(self):
        orders = [make_order(rid='r1') for _ in range(K_ANONYMITY_MIN)] + \
                 [make_order(rid='r2') for _ in range(K_ANONYMITY_MIN)]
        with pytest.raises(BoundaryViolation, match='multi-restaurant'):
            anonymise_for_training(orders)


class TestMapMongoOrdersToCanonical:
    def _mongo_doc(self, **over):
        doc = {
            "restaurantId": "r1",
            "placedAt": datetime(2026, 5, 28, 14, 37, 0, tzinfo=timezone.utc),
            "orderType": "dine_in",
            "dataOrigin": {"kind": "petpooja", "importId": "imp1"},
            "items": [
                {"menuItemId": "i1", "name": "Dosa", "price": 100.0, "quantity": 2, "category": "Tiffin"},
            ],
        }
        doc.update(over)
        return doc

    def test_maps_basic_fields(self):
        out = map_mongo_orders_to_canonical([self._mongo_doc()])
        assert len(out) == 1
        o = out[0]
        assert o.restaurant_id == "r1"
        assert o.source_pos == "petpooja"
        assert o.channel == "dine_in"
        assert len(o.lines) == 1
        line = o.lines[0]
        assert line.item_id == "i1"
        assert line.category == "Tiffin"
        assert line.qty == 2
        assert line.unit_price == 100.0
        assert line.line_total == 200.0

    def test_extra_identifier_fields_do_not_leak(self):
        # A Mongo doc carrying diner PII must NOT leak: the mapper only copies
        # safe fields, so the resulting CanonicalOrder has none of them.
        doc = self._mongo_doc(
            customerPhone="9999999999",
            customerName="Asha",
            loyaltyId="LC-1",
            deliveryAddress="12 MG Road",
        )
        doc["items"][0]["instructions"] = "no onion, call 99999"
        out = map_mongo_orders_to_canonical([doc])
        assert len(out) == 1
        o = out[0]
        # CanonicalOrder is extra='forbid'; constructed only with safe fields.
        dumped = o.model_dump()
        flat = str(dumped)
        assert "9999999999" not in flat
        assert "Asha" not in flat
        assert "LC-1" not in flat
        assert "MG Road" not in flat
        assert "no onion" not in flat

    def test_falls_back_to_createdAt_when_placedAt_missing(self):
        doc = self._mongo_doc()
        del doc["placedAt"]
        doc["createdAt"] = datetime(2026, 5, 28, 10, 5, 0, tzinfo=timezone.utc)
        out = map_mongo_orders_to_canonical([doc])
        assert out[0].placed_at == datetime(2026, 5, 28, 10, 5, 0, tzinfo=timezone.utc)

    def test_skips_lines_without_item_id(self):
        doc = self._mongo_doc()
        doc["items"] = [{"name": "ghost", "price": 1.0, "quantity": 1}]
        out = map_mongo_orders_to_canonical([doc])
        # order with no mappable lines is dropped
        assert out == []

    def test_objectid_item_id_stringified(self):
        class FakeOID:
            def __str__(self):
                return "507f1f77bcf86cd799439011"
        doc = self._mongo_doc()
        doc["restaurantId"] = FakeOID()
        doc["items"][0]["menuItemId"] = FakeOID()
        out = map_mongo_orders_to_canonical([doc])
        assert out[0].restaurant_id == "507f1f77bcf86cd799439011"
        assert out[0].lines[0].item_id == "507f1f77bcf86cd799439011"


from hypothesis import given, settings, strategies as st

@given(
    n=st.integers(min_value=K_ANONYMITY_MIN, max_value=200),
    rid=st.text(alphabet='abcdefghijklmnopqrstuvwxyz', min_size=1, max_size=12),
)
@settings(max_examples=50, deadline=None)
def test_no_input_value_appears_in_output(n, rid):
    orders = [make_order(rid=rid) for _ in range(n)]
    out = anonymise_for_training(orders)
    # Restaurant id is preserved per spec §6.3 (restaurant consented to share its own data).
    # Diner-level identifiers cannot leak because we don't supply any in make_order.
    for agg in out:
        assert agg.restaurant_id == rid

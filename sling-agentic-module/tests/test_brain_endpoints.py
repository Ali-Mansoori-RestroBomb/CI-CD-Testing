"""Integration tests for all brain endpoints.

Tests verify:
1. Route registration (endpoints respond, not 404)
2. Response shape (required keys present)
3. Graceful degradation (empty data → valid response, not crash)
4. Input validation (bad requests → 422)
"""

from __future__ import annotations

from datetime import datetime, timedelta
from unittest.mock import AsyncMock, patch, MagicMock
from bson import ObjectId

import pytest

from tests.conftest import FAKE_RID, FakeDatabase, FakeMongoClient, FakeCollection, FakeCursor


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _order_doc(item_name="Butter Chicken", price=350, qty=2, status="served", mins_ago=30):
    """Build a minimal order document."""
    now = datetime.utcnow()
    return {
        "_id": ObjectId(),
        "restaurantId": ObjectId(FAKE_RID),
        "items": [{"name": item_name, "price": price, "quantity": qty}],
        "total": price * qty,
        "status": status,
        "createdAt": now - timedelta(minutes=mins_ago),
        "updatedAt": now - timedelta(minutes=max(0, mins_ago - 10)),
        "readyAt": now - timedelta(minutes=max(0, mins_ago - 15)),
        "orderNumber": f"ORD-{abs(hash(item_name)) % 9999:04d}",
    }


def _staff_doc(name="Rahul", role="supervisor"):
    sid = ObjectId()
    return {"_id": sid, "restaurantId": ObjectId(FAKE_RID), "name": name, "role": role, "isActive": True}


def _complaint_doc(category="food_quality", message="Cold food", severity="medium"):
    return {
        "_id": ObjectId(),
        "restaurantId": ObjectId(FAKE_RID),
        "category": category,
        "message": message,
        "severity": severity,
        "status": "open",
        "createdAt": datetime.utcnow() - timedelta(days=2),
    }


def _menu_item_doc(name="Paneer Tikka", price=280, cost=100):
    return {
        "_id": ObjectId(),
        "restaurantId": ObjectId(FAKE_RID),
        "name": name,
        "price": price,
        "cost": cost,
        "category": "starters",
        "isActive": True,
    }


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------

class TestHealth:
    def test_health_endpoint_returns_ok(self, client):
        r = client.get("/brain/health")
        assert r.status_code == 200
        data = r.json()
        assert data.get("status") == "ok"


# ---------------------------------------------------------------------------
# Kitchen
# ---------------------------------------------------------------------------

class TestKitchenBottlenecks:
    def test_returns_200_with_empty_data(self, client, rid):
        r = client.get(f"/brain/kitchen/bottlenecks/{rid}")
        assert r.status_code == 200
        data = r.json()
        assert "bottlenecks" in data
        assert isinstance(data["bottlenecks"], list)
        assert "summary" in data

    def test_response_shape_valid(self, client, rid):
        """Even with no data, the response shape is consistent."""
        r = client.get(f"/brain/kitchen/bottlenecks/{rid}")
        assert r.status_code == 200
        data = r.json()
        assert "bottlenecks" in data
        assert isinstance(data["bottlenecks"], list)
        assert "summary" in data
        assert isinstance(data["summary"], str)


class TestKitchenSequence:
    def test_returns_200_with_empty_order_ids(self, client, rid):
        r = client.post("/brain/kitchen/sequence", json={
            "restaurant_id": rid,
            "order_ids": [],
        })
        assert r.status_code == 200
        data = r.json()
        assert "sequence" in data
        assert "rationale" in data

    def test_rejects_missing_restaurant_id(self, client):
        r = client.post("/brain/kitchen/sequence", json={"order_ids": []})
        assert r.status_code == 422  # Pydantic validation


# ---------------------------------------------------------------------------
# Staff Insights
# ---------------------------------------------------------------------------

class TestStaffInsights:
    def test_returns_200_empty_staff(self, client, rid):
        r = client.get(f"/brain/staff/insights/{rid}")
        assert r.status_code == 200
        data = r.json()
        assert "staff" in data
        assert isinstance(data["staff"], list)
        assert "summary" in data


# ---------------------------------------------------------------------------
# Complaint Patterns
# ---------------------------------------------------------------------------

class TestComplaintPatterns:
    def test_returns_200_no_complaints(self, client, rid):
        r = client.get(f"/brain/complaints/patterns/{rid}")
        assert r.status_code == 200
        data = r.json()
        assert "patterns" in data
        assert "recommendations" in data
        assert "total_complaints" in data
        assert data["total_complaints"] == 0


# ---------------------------------------------------------------------------
# Revenue Forecast
# ---------------------------------------------------------------------------

class TestRevenueForecast:
    def test_returns_200_no_data(self, client, rid):
        r = client.get(f"/brain/forecast/{rid}?days=7")
        assert r.status_code == 200
        data = r.json()
        assert "forecast" in data
        assert "summary" in data

    def test_validates_days_param(self, client, rid):
        r = client.get(f"/brain/forecast/{rid}?days=0")
        assert r.status_code == 422  # ge=1

    def test_caps_days_at_30(self, client, rid):
        r = client.get(f"/brain/forecast/{rid}?days=31")
        assert r.status_code == 422  # le=30

    def test_default_7_days(self, client, rid):
        r = client.get(f"/brain/forecast/{rid}")
        assert r.status_code == 200


# ---------------------------------------------------------------------------
# Pricing Suggestions
# ---------------------------------------------------------------------------

class TestPricingSuggestions:
    def test_returns_200_no_menu(self, client, rid):
        r = client.get(f"/brain/pricing/suggestions/{rid}")
        assert r.status_code == 200
        data = r.json()
        assert "suggestions" in data
        assert isinstance(data["suggestions"], list)


# ---------------------------------------------------------------------------
# Inventory Scan & Action
# ---------------------------------------------------------------------------

class TestInventoryScan:
    def test_scan_returns_200(self, client, rid):
        r = client.post("/brain/inventory/scan", json={"restaurant_id": rid})
        assert r.status_code == 200
        data = r.json()
        assert "scanned" in data
        assert "restaurant_id" in data

    def test_rejects_missing_body(self, client):
        r = client.post("/brain/inventory/scan", json={})
        assert r.status_code == 422


class TestInventoryAction:
    def test_action_returns_200(self, client, rid):
        r = client.post("/brain/inventory/action", json={
            "restaurant_id": rid,
            "action_type": "dismiss",
            "item_id": "item123",
        })
        assert r.status_code == 200

    def test_rejects_missing_fields(self, client):
        r = client.post("/brain/inventory/action", json={"restaurant_id": "abc"})
        assert r.status_code == 422


# ---------------------------------------------------------------------------
# Nudge
# ---------------------------------------------------------------------------

class TestNudge:
    def test_nudge_returns_200(self, client, rid):
        r = client.post("/brain/nudge", json={
            "restaurant_id": rid,
            "trigger": "idle",
        })
        assert r.status_code == 200
        data = r.json()
        assert "nudge" in data

    def test_nudge_with_cart(self, client, rid):
        r = client.post("/brain/nudge", json={
            "restaurant_id": rid,
            "cart_items": [{"name": "Naan", "price": 40}],
            "trigger": "first_add",
        })
        assert r.status_code == 200

    def test_nudge_all_triggers(self, client, rid):
        for trigger in ("idle", "first_add", "pre_checkout", "post_order"):
            r = client.post("/brain/nudge", json={
                "restaurant_id": rid,
                "trigger": trigger,
            })
            assert r.status_code == 200, f"Failed for trigger={trigger}"


class TestReorder:
    def test_reorder_returns_200(self, client, rid):
        r = client.post("/brain/reorder", json={
            "restaurant_id": rid,
            "customer_phone_hash": "abc123hash",
        })
        assert r.status_code == 200
        data = r.json()
        assert "suggestions" in data

    def test_reorder_no_history(self, client, rid):
        r = client.post("/brain/reorder", json={
            "restaurant_id": rid,
            "customer_phone_hash": "nonexistent_hash",
        })
        assert r.status_code == 200
        data = r.json()
        assert data["suggestions"] == []


# ---------------------------------------------------------------------------
# Review Response
# ---------------------------------------------------------------------------

class TestReviewResponse:
    def test_review_response_positive(self, client, rid):
        r = client.post("/brain/review-response", json={
            "restaurant_id": rid,
            "review_text": "Amazing food, loved the butter chicken!",
            "rating": 5,
            "customer_name": "Priya",
        })
        assert r.status_code == 200
        data = r.json()
        assert "response" in data
        assert isinstance(data["response"], str)
        assert len(data["response"]) > 10
        assert data["editable"] is True

    def test_review_response_negative(self, client, rid):
        r = client.post("/brain/review-response", json={
            "restaurant_id": rid,
            "review_text": "Food was cold and service was terrible",
            "rating": 1,
        })
        assert r.status_code == 200
        data = r.json()
        assert "response" in data
        assert data["tone"] == "fallback"  # No API key in tests

    def test_review_response_defaults(self, client, rid):
        r = client.post("/brain/review-response", json={
            "restaurant_id": rid,
            "review_text": "It was okay",
        })
        assert r.status_code == 200

    def test_rejects_missing_review_text(self, client):
        r = client.post("/brain/review-response", json={
            "restaurant_id": "abc",
        })
        assert r.status_code == 422


# ---------------------------------------------------------------------------
# Stats
# ---------------------------------------------------------------------------

class TestBrainStats:
    def test_stats_returns_200(self, client, rid):
        r = client.get(f"/brain/stats/{rid}")
        assert r.status_code == 200
        data = r.json()
        assert "stats" in data
        assert "available" in data


# ---------------------------------------------------------------------------
# Existing endpoints — regression checks
# ---------------------------------------------------------------------------

class TestExistingEndpoints:
    """Smoke tests to ensure existing routes still respond."""

    def test_inventory_alerts(self, client, rid):
        r = client.get(f"/brain/inventory/alerts/{rid}")
        assert r.status_code == 200

    def test_churn_report(self, client, rid):
        r = client.get(f"/brain/churn/{rid}")
        assert r.status_code == 200

    def test_churn_scan(self, client, rid):
        r = client.post("/brain/churn/scan", json={"restaurant_id": rid})
        assert r.status_code == 200

    def test_offer_suggestions(self, client, rid):
        r = client.get(f"/brain/offers/suggestions/{rid}")
        assert r.status_code == 200

    def test_offer_generate(self, client, rid):
        r = client.post("/brain/offers/generate", json={"restaurant_id": rid})
        assert r.status_code == 200

    def test_menu_doctor(self, client, rid):
        r = client.get(f"/brain/menu-doctor/{rid}")
        assert r.status_code == 200

    def test_prep_get(self, client, rid):
        r = client.get(f"/brain/prep/{rid}")
        assert r.status_code == 200

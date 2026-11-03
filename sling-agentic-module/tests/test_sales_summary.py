"""#265 Bug 6 — "Aaj ka sale kitna hua?" answered ₹0 while the till had sales.

Three causes, each pinned here:
  1. query_orders counted only served/delivered orders. A counter bill that is
     PAID keeps its received/ready status, so a cafe's day summed to ₹0.
  2. The window came from LLM-written ISO strings with no timezone, read as
     UTC — 5h30 off the restaurant's day — and a date-only start == end was an
     empty window.
  3. When the data could not be read, the tool answered with zeros, which the
     model reported as fact.
The sales figure itself now comes from Node (the dashboard's own number) via
sales_summary; anything that stops it is "unavailable", never ₹0.
"""

import asyncio
from datetime import datetime, timezone
from unittest.mock import AsyncMock, MagicMock, patch

from src.tools import owner_tools
from src.tools.owner_tools import query_orders, sales_summary

RID = "666f6f6f6f6f6f6f6f6f6f6f"


# ── sales_summary: the dashboard's number, or an honest "unavailable" ─────────

class _FakeResp:
    def __init__(self, status_code, body):
        self.status_code = status_code
        self._body = body
        self.text = str(body)

    def json(self):
        return self._body


def _fake_client(resp=None, exc=None, calls=None):
    class _Client:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def get(self, url, params=None, headers=None):
            if calls is not None:
                calls.append({"url": url, "params": params, "headers": headers})
            if exc:
                raise exc
            return resp

    return _Client


def test_sales_summary_reads_the_dashboard_figure_from_node():
    calls = []
    body = {
        "available": True, "timezone": "Asia/Kolkata", "fromYmd": "2026-11-03", "toYmd": "2026-11-03",
        "totals": {"orders": 3, "revenue": 1000, "aov": 333.33}, "open": {"orders": 1, "amount": 220},
    }
    with patch.object(owner_tools.httpx, "AsyncClient", _fake_client(_FakeResp(200, body), calls=calls)), \
         patch.object(owner_tools.settings, "node_internal_secret", "s3cret"):
        out = asyncio.run(sales_summary(RID, date="2026-11-03"))
    assert out["available"] is True
    assert out["totals"]["revenue"] == 1000
    assert out["open"]["amount"] == 220
    assert calls[0]["url"].endswith(f"/api/v1/internal/restaurants/{RID}/sales-summary")
    assert calls[0]["params"] == {"date": "2026-11-03"}
    assert calls[0]["headers"]["X-Brain-Secret"] == "s3cret"


def test_sales_summary_no_date_means_the_current_business_day():
    calls = []
    with patch.object(owner_tools.httpx, "AsyncClient", _fake_client(_FakeResp(200, {"available": True}), calls=calls)):
        asyncio.run(sales_summary(RID))
    assert calls[0]["params"] == {}


def test_sales_summary_passes_a_preset_or_a_range():
    calls = []
    with patch.object(owner_tools.httpx, "AsyncClient", _fake_client(_FakeResp(200, {"available": True}), calls=calls)):
        asyncio.run(sales_summary(RID, preset="yesterday"))
        asyncio.run(sales_summary(RID, from_date="2026-11-01", to_date="2026-11-03"))
    assert calls[0]["params"] == {"preset": "yesterday"}
    assert calls[1]["params"] == {"from": "2026-11-01", "to": "2026-11-03"}


def test_sales_summary_unreachable_is_unavailable_never_zero():
    with patch.object(owner_tools.httpx, "AsyncClient", _fake_client(exc=RuntimeError("connection refused"))):
        out = asyncio.run(sales_summary(RID))
    assert out["available"] is False
    assert "reason" in out
    assert "totals" not in out and "total_revenue" not in out


def test_sales_summary_http_error_is_unavailable_never_zero():
    with patch.object(owner_tools.httpx, "AsyncClient", _fake_client(_FakeResp(503, {"error": "down"}))):
        out = asyncio.run(sales_summary(RID))
    assert out["available"] is False
    assert "totals" not in out


# ── query_orders: what counts, and over which window ─────────────────────────

def _capture_db(rows=()):
    cursor = MagicMock()
    cursor.limit.return_value = cursor
    cursor.to_list = AsyncMock(return_value=list(rows))
    coll = MagicMock()
    coll.find.return_value = cursor
    db = MagicMock()
    db.__getitem__ = MagicMock(return_value=coll)
    return db, coll


def _run_query(**kw):
    db, coll = _capture_db()
    with patch("src.tools.owner_tools._get_db", return_value=db), \
         patch("src.tools.owner_tools.get_business_tz", new=AsyncMock(return_value="Asia/Kolkata")):
        out = asyncio.run(query_orders(RID, **kw))
    return out, coll.find.call_args[0][0]


def test_query_orders_counts_a_paid_counter_bill_still_in_received():
    _, match = _run_query()
    assert "status" not in match, "a bare status filter drops paid counter bills"
    ors = match["$or"]
    assert {"status": {"$in": ["served", "delivered"]}} in ors
    paid = next(o for o in ors if "payment.status" in o)
    assert paid["payment.status"] == "paid"
    assert set(paid["status"]["$in"]) >= {"received", "preparing", "ready"}
    assert "cancelled" not in paid["status"]["$in"]


def test_query_orders_date_only_window_is_the_whole_restaurant_day():
    _, match = _run_query(time_start="2026-11-03", time_end="2026-11-03")
    rng = match["createdAt"]
    # 00:00 → 24:00 IST on the 3rd, as UTC instants.
    assert rng["$gte"] == datetime(2026, 11, 2, 18, 30, tzinfo=timezone.utc)
    assert rng["$lt"] == datetime(2026, 11, 3, 18, 30, tzinfo=timezone.utc)


def test_query_orders_naive_datetime_is_restaurant_local_not_utc():
    _, match = _run_query(time_start="2026-11-03T00:00:00", time_end="2026-11-04T00:00:00")
    assert match["createdAt"]["$gte"] == datetime(2026, 11, 2, 18, 30, tzinfo=timezone.utc)
    assert match["createdAt"]["$lt"] == datetime(2026, 11, 3, 18, 30, tzinfo=timezone.utc)


def test_query_orders_explicit_utc_is_kept():
    _, match = _run_query(time_start="2026-11-03T05:00:00Z")
    assert match["createdAt"]["$gte"] == datetime(2026, 11, 3, 5, 0, tzinfo=timezone.utc)


def test_query_orders_without_a_database_is_unavailable_not_zero():
    with patch("src.tools.owner_tools._get_db", return_value=None):
        out = asyncio.run(query_orders(RID))
    assert out["available"] is False
    assert "total_revenue" not in out


# ── the model is pointed at the right tool and told not to invent zeros ──────

def test_sales_tool_is_bound_for_a_sales_lookup():
    from src.agent.sling_agent import _pick_tools

    names = {t.name for t in _pick_tools("Aaj ka sale kitna hua?")}
    assert "tool_sales_summary" in names


def test_persona_routes_sales_to_the_sales_tool_and_forbids_a_made_up_zero():
    from src.agent.sling_persona import build_sling_system_prompt

    p = build_sling_system_prompt(
        name="Chotu", gender="male", restaurant_name="Sip", segment="cafe", restaurant_id=RID, today="x",
    )
    assert "sales_summary" in p
    assert "available" in p and "₹0" in p

"""Owner query tools — read from MongoDB, write via Node.js internal API."""

from __future__ import annotations

import re
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
import structlog
from bson import ObjectId

from src.config.database import get_mongo_client
from src.config.settings import settings
from src.orchestrator.inventory_source import inventory_source
from src.orchestrator.tz_util import get_business_tz, to_local

log = structlog.get_logger()

TOOL_TIMEOUT_SECONDS = 5.0

# Mirrors LIVE_STATUSES in server/src/utils/orderRollup.js — a real, non-voided order.
LIVE_STATUSES = ["received", "preparing", "ready", "served", "out_for_delivery", "delivered"]


def _get_db():
    client = get_mongo_client()
    if client is None:
        return None
    return client.get_default_database()


def _parse_rid(restaurant_id: str):
    try:
        return ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return restaurant_id


def _parse_iso(iso_str: str | None) -> datetime | None:
    if not iso_str:
        return None
    try:
        return datetime.fromisoformat(iso_str.replace("Z", "+00:00"))
    except ValueError:
        return None


_DATE_ONLY = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _parse_local(iso_str: str | None, tz: str, *, end: bool = False) -> datetime | None:
    """An LLM-written bound, read on the restaurant's clock (#265).

    The model writes "2026-11-03" or "2026-11-03T00:00:00" — no offset. Read as
    UTC that is 5h30 off an Indian restaurant's day. A naive value is the
    restaurant's wall clock; an explicit offset ("Z", "+05:30") is kept. A bare
    DATE as the END bound means "through that day", so start == end == a date
    is the whole day instead of an empty window.
    """
    if not iso_str:
        return None
    raw = iso_str.strip()
    dt = _parse_iso(raw)
    if dt is None:
        return None
    if dt.tzinfo is None:
        try:
            dt = dt.replace(tzinfo=ZoneInfo(tz))
        except Exception:
            dt = dt.replace(tzinfo=ZoneInfo("Asia/Kolkata"))
    if end and _DATE_ONLY.match(raw):
        dt = dt + timedelta(days=1)
    return dt.astimezone(ZoneInfo("UTC"))


def _time_filter(time_start: str | None, time_end: str | None, tz: str | None = None) -> dict:
    filt: dict = {}
    if tz:
        start = _parse_local(time_start, tz)
        end = _parse_local(time_end, tz, end=True)
    else:
        start = _parse_iso(time_start)
        end = _parse_iso(time_end)
    if start or end:
        filt["createdAt"] = {}
        if start:
            filt["createdAt"]["$gte"] = start
        if end:
            filt["createdAt"]["$lt"] = end
    return filt


def _dish_regex(dish_name: str) -> dict:
    """Build a case-insensitive Mongo $regex match for a dish name, with the
    user/LLM-supplied text regex-escaped to prevent ReDoS / operator injection."""
    return {"$regex": re.escape(dish_name), "$options": "i"}


async def query_orders(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    group_by: str | None = None,
    dish_name: str | None = None,
    category: str | None = None,
    payment_status: str | None = None,
    limit: int = 500,
) -> dict:
    """Query orders: count, revenue, avg order value, grouped breakdown, and payment (paid/unpaid). payment_status='unpaid' finds bills with no payment recorded; 'paid' finds collected ones."""
    db = _get_db()
    if db is None:
        # Never zeros: the model reads a 0 as "no sales" and says so (#265).
        return {"available": False, "reason": "orders database unavailable"}

    rid = _parse_rid(restaurant_id)
    tz = await get_business_tz(db, restaurant_id)
    match: dict = {
        "restaurantId": rid,
        # A sale is a finished order OR a paid bill. A counter/QSR bill is paid
        # while still received/ready — it never becomes "served" — so the old
        # served/delivered-only filter summed a cafe's whole day to ₹0 (#265).
        "$or": [
            {"status": {"$in": ["served", "delivered"]}},
            {"status": {"$in": LIVE_STATUSES}, "payment.status": "paid"},
        ],
        "internal.isInternal": {"$ne": True},
    }
    match.update(_time_filter(time_start, time_end, tz))

    if dish_name:
        match["items.name"] = _dish_regex(dish_name)

    if payment_status == "unpaid":
        match["paymentMethod"] = None
    elif payment_status == "paid":
        match["paymentMethod"] = {"$ne": None}

    coll = db["orders"]
    cursor = coll.find(match, {"items": 1, "total": 1, "createdAt": 1, "paymentMethod": 1}).limit(limit)
    orders = await cursor.to_list(length=limit)

    menu_coll = db["menuitems"]

    async def line_category(line: dict) -> str:
        if line.get("category"):
            return str(line["category"])
        mid = line.get("menuItemId")
        if mid:
            doc = await menu_coll.find_one({"_id": mid}, {"category": 1})
            return (doc or {}).get("category") or "Uncategorized"
        return "Uncategorized"

    if category:
        filtered = []
        for o in orders:
            keep = False
            for item in o.get("items") or []:
                cat_name = await line_category(item)
                if category.lower() in cat_name.lower():
                    keep = True
                    break
            if keep:
                filtered.append(o)
        orders = filtered

    total_revenue = sum(float(o.get("total") or 0) for o in orders)
    total_orders = len(orders)
    avg_value = total_revenue / total_orders if total_orders else 0

    groups = []
    if group_by == "day":
        by_day: dict = {}
        for o in orders:
            day = to_local(o["createdAt"], tz).strftime("%Y-%m-%d") if o.get("createdAt") else "unknown"
            by_day.setdefault(day, {"date": day, "orders": 0, "revenue": 0})
            by_day[day]["orders"] += 1
            by_day[day]["revenue"] += float(o.get("total") or 0)
        groups = sorted(by_day.values(), key=lambda x: x["date"])
    elif group_by == "weekday":
        by_wd: dict = {}
        for o in orders:
            wd = to_local(o["createdAt"], tz).strftime("%A") if o.get("createdAt") else "unknown"
            by_wd.setdefault(wd, {"weekday": wd, "orders": 0, "revenue": 0})
            by_wd[wd]["orders"] += 1
            by_wd[wd]["revenue"] += float(o.get("total") or 0)
        groups = list(by_wd.values())
    elif group_by == "hour":
        by_hr: dict = {}
        for o in orders:
            hr = to_local(o["createdAt"], tz).hour if o.get("createdAt") else 0
            label = f"{hr:02d}:00"
            by_hr.setdefault(label, {"hour": label, "orders": 0, "revenue": 0})
            by_hr[label]["orders"] += 1
            by_hr[label]["revenue"] += float(o.get("total") or 0)
        groups = sorted(by_hr.values(), key=lambda x: x["hour"])
    elif group_by == "dish":
        by_dish: dict = {}
        for o in orders:
            for item in o.get("items") or []:
                name = item.get("name") or "Unknown"
                by_dish.setdefault(name, {"name": name, "quantity": 0, "revenue": 0})
                qty = int(item.get("quantity") or 0)
                price = float(item.get("price") or 0)
                by_dish[name]["quantity"] += qty
                by_dish[name]["revenue"] += price * qty
        groups = sorted(by_dish.values(), key=lambda x: x["revenue"], reverse=True)
    elif group_by == "category":
        by_cat: dict = {}
        for o in orders:
            for item in o.get("items") or []:
                cat = await line_category(item)
                by_cat.setdefault(cat, {"category": cat, "orders": 0, "revenue": 0})
                by_cat[cat]["orders"] += 1
                by_cat[cat]["revenue"] += float(item.get("price") or 0) * int(item.get("quantity") or 0)
        groups = sorted(by_cat.values(), key=lambda x: x["revenue"], reverse=True)

    unpaid = [o for o in orders if not o.get("paymentMethod")]
    by_payment: dict = {}
    for o in orders:
        key = o.get("paymentMethod") or "unpaid"
        by_payment[key] = by_payment.get(key, 0) + 1

    return {
        "total_orders": total_orders,
        "total_revenue": round(total_revenue, 2),
        "avg_order_value": round(avg_value, 2),
        "unpaid_orders": len(unpaid),
        "unpaid_amount": round(sum(float(o.get("total") or 0) for o in unpaid), 2),
        "by_payment": by_payment,
        "orders_by_group": groups[:30],
    }


async def query_top_items(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    sort_by: str = "quantity",
    limit: int = 10,
    category: str | None = None,
) -> dict:
    """Top-selling items by quantity or revenue."""
    db = _get_db()
    if db is None:
        return {"items": []}

    rid = _parse_rid(restaurant_id)
    match: dict = {
        "restaurantId": rid,
        "status": {"$in": ["served", "delivered"]},
        "internal.isInternal": {"$ne": True},
    }
    match.update(_time_filter(time_start, time_end))

    coll = db["orders"]
    cursor = coll.find(match, {"items": 1}).limit(1000)
    orders = await cursor.to_list(length=1000)

    menu_coll = db["menuitems"]
    items: dict = {}
    for o in orders:
        for line in o.get("items") or []:
            name = line.get("name") or "Unknown"
            cat = line.get("category")
            if not cat and line.get("menuItemId"):
                doc = await menu_coll.find_one({"_id": line["menuItemId"]}, {"category": 1})
                cat = (doc or {}).get("category") or "Uncategorized"
            else:
                cat = cat or "Uncategorized"
            if category and cat.lower() != category.lower():
                continue
            items.setdefault(name, {"name": name, "category": cat, "quantity": 0, "revenue": 0})
            qty = int(line.get("quantity") or 0)
            price = float(line.get("price") or 0)
            items[name]["quantity"] += qty
            items[name]["revenue"] += price * qty

    sort_key = "quantity" if sort_by == "quantity" else "revenue"
    sorted_items = sorted(items.values(), key=lambda x: x[sort_key], reverse=True)[:limit]

    for item in sorted_items:
        doc = await menu_coll.find_one(
            {"restaurantId": rid, "name": {"$regex": f"^{re.escape(item['name'])}$", "$options": "i"}},
            {"avgRating": 1},
        )
        item["avg_rating"] = doc.get("avgRating") if doc else None

    return {"items": sorted_items}


async def query_item_performance(
    restaurant_id: str,
    item_name_or_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
) -> dict:
    """Detailed performance for a single item: orders, revenue, reviews, trend."""
    db = _get_db()
    if db is None:
        return {
            "name": item_name_or_id,
            "orders": 0,
            "revenue": 0,
            "avg_rating": None,
            "reviews": [],
            "trend_vs_prev_period": None,
        }

    rid = _parse_rid(restaurant_id)
    match: dict = {
        "restaurantId": rid,
        "status": {"$in": ["served", "delivered"]},
        "items.name": _dish_regex(item_name_or_id),
        "internal.isInternal": {"$ne": True},
    }
    match.update(_time_filter(time_start, time_end))

    coll = db["orders"]
    cursor = coll.find(match, {"items": 1, "createdAt": 1}).limit(1000)
    orders = await cursor.to_list(length=1000)

    total_qty = 0
    total_rev = 0.0
    for o in orders:
        for line in o.get("items") or []:
            if item_name_or_id.lower() in (line.get("name") or "").lower():
                qty = int(line.get("quantity") or 0)
                price = float(line.get("price") or 0)
                total_qty += qty
                total_rev += price * qty

    review_coll = db["reviews"]
    review_match: dict = {
        "restaurantId": rid,
        "dishRatings.menuItemName": _dish_regex(item_name_or_id),
    }
    review_match.update(_time_filter(time_start, time_end))
    review_cursor = review_coll.find(review_match, {"dishRatings": 1, "createdAt": 1}).limit(20)
    raw_reviews = await review_cursor.to_list(length=20)

    reviews = []
    ratings = []
    for r in raw_reviews:
        for dr in r.get("dishRatings") or []:
            if item_name_or_id.lower() in (dr.get("menuItemName") or "").lower():
                star = dr.get("stars")
                reviews.append({
                    "stars": star,
                    "comment": (dr.get("comment") or "")[:100],
                    "date": r["createdAt"].isoformat() if r.get("createdAt") else None,
                })
                if star is not None:
                    ratings.append(star)

    avg_rating = round(sum(ratings) / len(ratings), 1) if ratings else None

    start_dt = _parse_iso(time_start)
    end_dt = _parse_iso(time_end)
    trend = None
    if start_dt and end_dt:
        period_len = end_dt - start_dt
        prev_start = start_dt - period_len
        prev_match: dict = {
            "restaurantId": rid,
            "status": {"$in": ["served", "delivered"]},
            "items.name": _dish_regex(item_name_or_id),
            "createdAt": {"$gte": prev_start, "$lt": start_dt},
            "internal.isInternal": {"$ne": True},
        }
        prev_cursor = coll.find(prev_match, {"items": 1}).limit(1000)
        prev_orders = await prev_cursor.to_list(length=1000)
        prev_qty = 0
        for o in prev_orders:
            for line in o.get("items") or []:
                if item_name_or_id.lower() in (line.get("name") or "").lower():
                    prev_qty += int(line.get("quantity") or 0)
        if prev_qty > 0:
            trend = round(((total_qty - prev_qty) / prev_qty) * 100, 1)
        elif total_qty > 0:
            trend = 100.0

    return {
        "name": item_name_or_id,
        "orders": total_qty,
        "revenue": round(total_rev, 2),
        "avg_rating": avg_rating,
        "reviews": reviews[:10],
        "trend_vs_prev_period": trend,
    }


async def query_time_patterns(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    granularity: str = "hour",
) -> dict:
    """Order patterns by hour, day, or weekday."""
    db = _get_db()
    if db is None:
        return {"patterns": [], "peak": None, "slowest": None}

    rid = _parse_rid(restaurant_id)
    match: dict = {
        "restaurantId": rid,
        "status": {"$in": ["served", "delivered"]},
        "internal.isInternal": {"$ne": True},
    }
    match.update(_time_filter(time_start, time_end))

    coll = db["orders"]
    cursor = coll.find(match, {"total": 1, "createdAt": 1}).limit(2000)
    orders = await cursor.to_list(length=2000)

    tz = await get_business_tz(db, restaurant_id)
    buckets: dict = {}
    for o in orders:
        dt = o.get("createdAt")
        if not dt:
            continue
        dt = to_local(dt, tz)
        if granularity == "hour":
            slot = f"{dt.hour:02d}:00"
        elif granularity == "day":
            slot = dt.strftime("%Y-%m-%d")
        elif granularity == "weekday":
            slot = dt.strftime("%A")
        else:
            slot = "all"
        buckets.setdefault(slot, {"slot": slot, "order_count": 0, "revenue": 0})
        buckets[slot]["order_count"] += 1
        buckets[slot]["revenue"] += float(o.get("total") or 0)

    patterns = sorted(buckets.values(), key=lambda x: x["slot"])
    peak = max(patterns, key=lambda x: x["order_count"]) if patterns else None
    slowest = min(patterns, key=lambda x: x["order_count"]) if patterns else None

    return {"patterns": patterns, "peak": peak, "slowest": slowest}


async def query_reviews(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    min_stars: int | None = None,
    max_stars: int | None = None,
    dish_name: str | None = None,
    limit: int = 20,
) -> dict:
    """Review summary: count, avg stars, individual reviews (approved only)."""
    db = _get_db()
    if db is None:
        return {"total": 0, "avg_stars": None, "reviews": []}

    rid = _parse_rid(restaurant_id)
    match: dict = {"restaurantId": rid, "status": "approved"}
    match.update(_time_filter(time_start, time_end))

    if dish_name:
        match["dishRatings.menuItemName"] = _dish_regex(dish_name)

    coll = db["reviews"]
    cursor = (
        coll.find(match, {"dishRatings": 1, "createdAt": 1, "customerName": 1})
        .sort("createdAt", -1)
        .limit(limit * 3)
    )
    raw = await cursor.to_list(length=limit * 3)

    reviews = []
    all_ratings = []
    for r in raw:
        for dr in r.get("dishRatings") or []:
            if dish_name and dish_name.lower() not in (dr.get("menuItemName") or "").lower():
                continue
            rating = dr.get("stars")
            if min_stars and rating is not None and rating < min_stars:
                continue
            if max_stars and rating is not None and rating > max_stars:
                continue
            if rating is not None:
                all_ratings.append(rating)
            reviews.append({
                "dish": dr.get("menuItemName"),
                "stars": rating,
                "text": (dr.get("comment") or "")[:120],
                "date": r["createdAt"].isoformat() if r.get("createdAt") else None,
            })
            if len(reviews) >= limit:
                break
        if len(reviews) >= limit:
            break

    avg_stars = round(sum(all_ratings) / len(all_ratings), 1) if all_ratings else None
    return {"total": len(reviews), "avg_stars": avg_stars, "reviews": reviews[:limit]}


async def query_category_breakdown(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
) -> dict:
    """Revenue and order count by menu category."""
    result = await query_orders(restaurant_id, time_start, time_end, group_by="category")
    categories = result.get("orders_by_group", [])
    total_rev = result.get("total_revenue", 0)
    for cat in categories:
        cat["pct_of_total"] = round((cat["revenue"] / total_rev * 100), 1) if total_rev else 0
    return {"categories": categories}


async def query_customers(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    sort_by: str = "orders",
    limit: int = 10,
) -> dict:
    """Customer stats from orders."""
    db = _get_db()
    if db is None:
        return {"total_unique": 0, "new_vs_returning": {}, "top": []}

    rid = _parse_rid(restaurant_id)
    match: dict = {
        "restaurantId": rid,
        "status": {"$in": ["served", "delivered"]},
        "internal.isInternal": {"$ne": True},
    }
    match.update(_time_filter(time_start, time_end))

    coll = db["orders"]
    cursor = coll.find(match, {"customerName": 1, "customerPhone": 1, "total": 1}).limit(2000)
    orders = await cursor.to_list(length=2000)

    customers: dict = {}
    for o in orders:
        phone = o.get("customerPhone") or o.get("customerName") or "anonymous"
        customers.setdefault(phone, {"name": o.get("customerName") or "Guest", "orders": 0, "spend": 0})
        customers[phone]["orders"] += 1
        customers[phone]["spend"] += float(o.get("total") or 0)

    sort_key = "orders" if sort_by == "orders" else "spend"
    top = sorted(customers.values(), key=lambda x: x[sort_key], reverse=True)[:limit]
    new_count = sum(1 for c in customers.values() if c["orders"] == 1)
    returning = len(customers) - new_count

    return {
        "total_unique": len(customers),
        "new_vs_returning": {"new": new_count, "returning": returning},
        "top": top,
    }


def _internal_headers() -> dict[str, str]:
    return {
        "Content-Type": "application/json",
        "X-Brain-Secret": settings.node_internal_secret,
    }


async def sales_summary(
    restaurant_id: str,
    date: str | None = None,
    preset: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
) -> dict:
    """Sales for a day or period — the SAME figure as the dashboard's Today card (#265).

    Node computes it (restaurant timezone, business day, settled bills), so
    Chotu and the dashboard cannot disagree. No arguments = today's business
    day. Anything that stops the figure being read comes back
    {"available": False, ...} — never a zero, which the model would report as
    "no sales".
    """
    params: dict[str, str] = {}
    if preset:
        params["preset"] = preset
    elif from_date or to_date:
        params["from"] = from_date or to_date
        params["to"] = to_date or from_date
    elif date:
        params["date"] = date
    base = settings.node_internal_url.rstrip("/")
    url = f"{base}/api/v1/internal/restaurants/{restaurant_id}/sales-summary"
    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.get(url, params=params, headers=_internal_headers())
        if resp.status_code == 200:
            data = resp.json()
            data.setdefault("available", True)
            return data
        log.warning("sales_summary_http_error", status=resp.status_code, body=resp.text[:200])
        return {"available": False, "reason": f"sales figure unavailable (HTTP {resp.status_code})"}
    except Exception as e:
        log.error("read_tool_failed", tool="sales_summary", error=str(e))
        return {"available": False, "reason": "sales figure unavailable (could not reach the server)"}


async def update_item_availability(restaurant_id: str, item_id: str, available: bool) -> dict:
    """Toggle menu item availability via Node.js internal API."""
    base = settings.node_internal_url.rstrip("/")
    url = f"{base}/api/v1/internal/restaurants/{restaurant_id}/menu-items/{item_id}/availability"
    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.patch(
                url,
                json={"available": available},
                headers=_internal_headers(),
            )
            if resp.status_code == 200:
                data = resp.json()
                return {"success": True, "item_name": data.get("name", ""), "available": available}
            return {"success": False, "error": f"HTTP {resp.status_code}: {resp.text[:200]}"}
    except Exception as e:
        log.error("write_tool_failed", tool="update_item_availability", error=str(e))
        return {"success": False, "error": str(e)}


async def update_item_price(restaurant_id: str, item_id: str, new_price: float) -> dict:
    """Update menu item price via Node.js internal API."""
    base = settings.node_internal_url.rstrip("/")
    url = f"{base}/api/v1/internal/restaurants/{restaurant_id}/menu-items/{item_id}/price"
    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.patch(
                url,
                json={"price": new_price},
                headers=_internal_headers(),
            )
            if resp.status_code == 200:
                data = resp.json()
                return {
                    "success": True,
                    "item_name": data.get("name", ""),
                    "old_price": data.get("oldPrice"),
                    "new_price": new_price,
                }
            return {"success": False, "error": f"HTTP {resp.status_code}: {resp.text[:200]}"}
    except Exception as e:
        log.error("write_tool_failed", tool="update_item_price", error=str(e))
        return {"success": False, "error": str(e)}


async def add_ingredient_stock(restaurant_id: str, ingredient_id: str, quantity: float,
                               ingredient_name: str = "", unit: str = "") -> dict:
    """Add stock to an ingredient via Node internal API (purchase/stock-in)."""
    base = settings.node_internal_url.rstrip("/")
    url = f"{base}/api/v1/internal/restaurants/{restaurant_id}/ingredients/{ingredient_id}/add-stock"
    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.post(url, json={"quantity": quantity, "note": "Added via Sling chat"},
                                     headers=_internal_headers())
            if resp.status_code == 200:
                data = resp.json()
                return {"success": True, "name": data.get("name", ingredient_name),
                        "unit": data.get("unit", unit), "before": data.get("before"), "after": data.get("after")}
            return {"success": False, "error": f"HTTP {resp.status_code}: {resp.text[:200]}"}
    except Exception as e:
        log.error("write_tool_failed", tool="add_ingredient_stock", error=str(e))
        return {"success": False, "error": str(e)}


async def log_ingredient_waste(restaurant_id: str, ingredient_id: str, quantity: float,
                                ingredient_name: str = "", unit: str = "") -> dict:
    """Log wasted/spoiled ingredient stock via Node internal API."""
    base = settings.node_internal_url.rstrip("/")
    url = f"{base}/api/v1/internal/restaurants/{restaurant_id}/ingredients/{ingredient_id}/waste"
    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.post(url, json={"quantity": quantity, "note": "Logged via Sling chat"},
                                     headers=_internal_headers())
            if resp.status_code == 200:
                data = resp.json()
                return {"success": True, "name": data.get("name", ingredient_name),
                        "unit": data.get("unit", unit), "before": data.get("before"), "after": data.get("after")}
            return {"success": False, "error": f"HTTP {resp.status_code}: {resp.text[:200]}"}
    except Exception as e:
        log.error("write_tool_failed", tool="log_ingredient_waste", error=str(e))
        return {"success": False, "error": str(e)}


async def create_ingredient(restaurant_id: str, name: str, unit: str,
                            minimum_stock: float = 0, initial_stock: float = 0) -> dict:
    """Create a new ingredient (optionally with initial stock) via Node internal API."""
    base = settings.node_internal_url.rstrip("/")
    url = f"{base}/api/v1/internal/restaurants/{restaurant_id}/ingredients/create"
    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.post(
                url,
                json={"name": name, "unit": unit, "minimum_stock": minimum_stock, "initial_stock": initial_stock},
                headers=_internal_headers(),
            )
            if resp.status_code == 200:
                return {"success": True, **resp.json()}
            if resp.status_code == 409:
                data = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
                return {"success": False, "error": "already_exists", **data}
            return {"success": False, "error": f"HTTP {resp.status_code}: {resp.text[:200]}"}
    except Exception as e:
        log.error("write_tool_failed", tool="create_ingredient", error=str(e))
        return {"success": False, "error": str(e)}


async def create_offer(
    restaurant_id: str,
    label: str,
    offer_type: str,
    value: float,
    item_ids: list[str] | None = None,
    duration_minutes: int = 120,
    daily_start: int | None = None,
    daily_end: int | None = None,
) -> dict:
    """Create a time-boxed offer (e.g. happy-hour discount) via Node internal API."""
    base = settings.node_internal_url.rstrip("/")
    url = f"{base}/api/v1/internal/restaurants/{restaurant_id}/offers/create"
    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.post(
                url,
                json={
                    "label": label,
                    "offer_type": offer_type,
                    "value": value,
                    "item_ids": item_ids,
                    "duration_minutes": duration_minutes,
                    "daily_start": daily_start,
                    "daily_end": daily_end,
                },
                headers=_internal_headers(),
            )
            if resp.status_code == 200:
                data = resp.json()
                return {
                    "success": True,
                    "offer_id": data.get("offer_id"),
                    "label": data.get("label", label),
                    "type": data.get("type", offer_type),
                    "value": data.get("value", value),
                }
            return {"success": False, "error": f"HTTP {resp.status_code}: {resp.text[:200]}"}
    except Exception as e:
        log.error("write_tool_failed", tool="create_offer", error=str(e))
        return {"success": False, "error": str(e)}


async def create_announcement(restaurant_id: str, text: str, target: str = "all") -> dict:
    """Send announcement via Node.js internal API."""
    base = settings.node_internal_url.rstrip("/")
    url = f"{base}/api/v1/internal/restaurants/{restaurant_id}/announcements"
    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.post(
                url,
                json={"text": text, "target": target},
                headers=_internal_headers(),
            )
            if resp.status_code in (200, 201):
                data = resp.json()
                return {"success": True, "announcement_id": data.get("id")}
            return {"success": False, "error": f"HTTP {resp.status_code}: {resp.text[:200]}"}
    except Exception as e:
        log.error("write_tool_failed", tool="create_announcement", error=str(e))
        return {"success": False, "error": str(e)}


async def query_inventory(restaurant_id: str, name: str | None = None) -> dict:
    """Current ingredient stock levels (currentStock, unit, minimumStock, low flag)."""
    db = _get_db()
    if db is None:
        return {"ingredients": []}
    src = await inventory_source(db, restaurant_id)
    match: dict = {"restaurantId": _parse_rid(restaurant_id)}
    if name:
        match["name"] = {"$regex": re.escape(name), "$options": "i"}
    cursor = db[src["ingredients"]].find(
        match, {"name": 1, src["stock"]: 1, "unit": 1, src["par"]: 1}
    ).limit(300)
    rows = await cursor.to_list(length=300)
    items = []
    for r in rows:
        cur = r.get(src["stock"], 0) or 0
        mn = r.get(src["par"], 0) or 0
        items.append({
            "id": str(r.get("_id", "")),  # needed so write tools (add-stock/waste) get the real id
            "name": r.get("name", ""),
            "currentStock": cur,
            "unit": r.get("unit", ""),
            "minimumStock": mn,
            "low": bool(mn) and cur <= mn,
        })
    total = len(items)
    items.sort(key=lambda x: (not x["low"], x["currentStock"]))  # low/negative first — most actionable
    CAP = 40
    out = {"ingredients": items[:CAP], "count": total}
    if total > CAP:
        out["truncated"] = True
        out["note"] = f"showing {CAP} of {total} (low-stock first) — filter by name for a specific item"
    return out


OWNER_READ_TOOLS = {
    "query_orders": query_orders,
    "query_top_items": query_top_items,
    "query_item_performance": query_item_performance,
    "query_time_patterns": query_time_patterns,
    "query_reviews": query_reviews,
    "query_category_breakdown": query_category_breakdown,
    "query_customers": query_customers,
    "query_inventory": query_inventory,
    "sales_summary": sales_summary,
}

OWNER_WRITE_TOOLS = {
    "update_item_availability": update_item_availability,
    "update_item_price": update_item_price,
    "create_announcement": create_announcement,
    "add_ingredient_stock": add_ingredient_stock,
    "log_ingredient_waste": log_ingredient_waste,
    "create_ingredient": create_ingredient,
    "create_offer": create_offer,
}

OWNER_ALL_TOOLS = {**OWNER_READ_TOOLS, **OWNER_WRITE_TOOLS}

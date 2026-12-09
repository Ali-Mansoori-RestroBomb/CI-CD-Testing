# Ask Your Restaurant — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a natural-language query interface where restaurant owners ask questions about their business and get streamed, data-backed answers with actionable suggestions.

**Architecture:** Two-tier system inside the FastAPI brain service. Tier 1 (orchestrator) handles common questions with deterministic query pipelines + single LLM synthesis. Tier 2 (LangGraph supervisor) handles complex multi-step reasoning, comparisons, and write actions. Both tiers stream status updates + answer tokens via SSE. Dashboard gets a persistent spotlight bar + slide-over chat panel.

**Tech Stack:** Python 3.11+ / FastAPI / Motor (async MongoDB) / Anthropic SDK / LangGraph / SSE (sse-starlette) | Node.js / Express | React 18 / Vite / Tailwind CSS / Zustand

---

## File Structure

### Python — Brain (`sling-agentic-module/src/`)

| File | Responsibility |
|------|---------------|
| `prompts/ask_prompts.py` | All system prompts: classifier, Tier 1 synthesis, Tier 2 supervisor |
| `tools/owner_tools.py` | 7 read tools + 3 write tools (MongoDB queries, Node.js callbacks) |
| `orchestrator/ask_classifier.py` | Intent classification — 1 Haiku call → structured JSON |
| `orchestrator/ask.py` | Tier 1 orchestrator: intent → pipeline → tools → synthesis → SSE stream |
| `agent/ask_graph.py` | Tier 2 LangGraph graph: owner-specific config, tool bindings, checkpoint |
| `routes/ask.py` | FastAPI endpoints: `POST /brain/ask` (SSE), `POST /brain/ask/confirm` |

### Node.js — Gateway (`server/src/`)

| File | Responsibility |
|------|---------------|
| `routes/brain.routes.js` | Add ask + confirm routes with auth middleware |
| `controllers/brain.controller.js` | `askOwner()` SSE proxy, `confirmAction()` |
| `routes/brain.internal.routes.js` | Internal write-back routes (shared-secret auth) |
| `controllers/brain.internal.controller.js` | Execute writes: availability, price, announcements |
| `config/plans.js` | Add `brainAsk` feature flag |

### React — Dashboard (`client/src/`)

| File | Responsibility |
|------|---------------|
| `hooks/useAskStream.js` | SSE connection hook: EventSource, event parsing, token buffering |
| `components/owner/AskSpotlight.jsx` | Persistent search bar with context-aware suggestions |
| `components/owner/AskPanel.jsx` | Slide-over chat panel: thread, SSE listener, action cards |
| `components/owner/AskMessage.jsx` | Single message renderer: status, text, actions, follow-ups |
| `config/plans.js` | Add `brainAsk` feature flag (client mirror) |
| `layouts/OwnerLayout.jsx` | Mount AskSpotlight + AskPanel |

---

### Task 1: System Prompts

**Files:**
- Create: `sling-agentic-module/src/prompts/ask_prompts.py`

- [ ] **Step 1: Create the prompts module**

```python
# sling-agentic-module/src/prompts/ask_prompts.py
"""System prompts for Ask Your Restaurant — classifier, synthesis, supervisor."""

from __future__ import annotations


CLASSIFIER_SYSTEM = """\
You are a restaurant query classifier. Given the owner's question and optional conversation history, classify the intent.

Output ONLY valid JSON (no markdown fences):
{"intent": "<intent>", "complexity": "simple|complex", "time_range": "today|yesterday|this_week|last_week|this_month|last_month|custom|null", "time_start": "<ISO datetime or null>", "time_end": "<ISO datetime or null>", "entity": "<dish name or category or null>", "follow_up": <true|false>}

Intent categories:
- top_items: best sellers, most popular, top dishes
- revenue: revenue, sales, income, earnings, how much made
- order_count: how many orders, order volume, order numbers
- item_performance: how is [dish] doing, [dish] stats, [dish] reviews
- category_breakdown: which category sells most, category comparison
- time_patterns: busiest hour, peak days, slowest time, rush hours
- review_summary: what are customers saying, reviews, feedback, ratings
- compare: compare periods, this week vs last, day vs day
- diagnose: why did X drop, why is X not selling, what went wrong
- recommend: what should I change, prep suggestions, promote what
- action: disable item, change price, mark unavailable, send announcement
- unknown: off-topic, unclear, greeting

Complexity rules:
- Single data lookup = "simple"
- Comparison across time periods, correlation across data types, multi-step reasoning = "complex"
- Any write/action intent = "complex"
- Follow-up to a previous complex question = "complex"

Time range: if the owner doesn't specify, set time_range to null (caller will default to last 7 days).
Convert relative dates to ISO using today's date: {today_iso}. Timezone: {timezone}.
"""


SYNTHESIS_SYSTEM = """\
You are the AI brain for "{restaurant_name}" ({segment}).

The owner asked: "{question}"

Here is the data from our database:
{tool_results}

Rules:
- Answer concisely in 2-4 sentences. Use specific numbers from the data.
- If the data reveals something noteworthy (spike, drop, pattern), call it out.
- If you'd recommend an action, suggest it clearly and specifically.
- Use ₹ for currency.
- Do NOT fabricate numbers — only use what's in the data above.

After your answer, on a NEW line, output exactly:
FOLLOW_UPS: ["suggestion 1", "suggestion 2", "suggestion 3"]
These should be natural follow-up questions the owner might ask next.
"""


SUPERVISOR_SYSTEM = """\
You are the AI brain for "{restaurant_name}" ({segment}). The owner is asking you a question that requires analysis.

You have tools to query the restaurant's data. Use them to gather the information you need, then synthesize a clear, data-backed answer.

Rules:
- Always query real data before answering. Never guess or fabricate numbers.
- For comparisons, query both time periods separately and compare.
- For diagnostics ("why did X drop?"), check multiple data sources: orders, reviews, time patterns.
- For recommendations, look at current performance data before suggesting changes.
- Use ₹ for currency. Be specific with numbers.
- Keep your final answer to 3-6 sentences.
- If suggesting an action that modifies data, use the appropriate write tool (it will ask the owner for confirmation).

After your answer, on a NEW line, output exactly:
FOLLOW_UPS: ["suggestion 1", "suggestion 2"]
"""


CLARIFICATION_RESPONSE = """\
I'm not sure I understand that question. I can help you with:

- **Sales & revenue** — "How much did I make this week?"
- **Top sellers** — "What are my best-selling dishes?"
- **Time patterns** — "What's my busiest hour?"
- **Menu performance** — "How is Paneer Tikka doing?"
- **Reviews** — "What are customers saying?"
- **Comparisons** — "Compare this week to last week"
- **Actions** — "Mark Paneer Tikka as unavailable"

Try asking one of these!

FOLLOW_UPS: ["Top sellers this week", "Revenue today", "Any bad reviews?"]
"""
```

- [ ] **Step 2: Verify the file is importable**

Run: `cd sling-agentic-module && python -c "from src.prompts.ask_prompts import CLASSIFIER_SYSTEM, SYNTHESIS_SYSTEM, SUPERVISOR_SYSTEM, CLARIFICATION_RESPONSE; print('OK')"`
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/src/prompts/ask_prompts.py
git commit -m "feat(brain): add system prompts for Ask Your Restaurant"
```

---

### Task 2: Owner Data Tools

**Files:**
- Create: `sling-agentic-module/src/tools/owner_tools.py`
- Reference: `sling-agentic-module/src/tools/restaurant_tools.py` (existing MongoDB query pattern)
- Reference: `sling-agentic-module/src/orchestrator/pulse.py` (existing _get_db, ObjectId pattern)

- [ ] **Step 1: Create owner_tools.py with all 7 read tools + 3 write tools**

```python
# sling-agentic-module/src/tools/owner_tools.py
"""Owner query tools — read from MongoDB, write via Node.js internal API.

All read tools accept restaurant_id + time_start/time_end (ISO strings).
All tools return structured dicts, never raw MongoDB documents.
Write tools call back to Node.js Express for validation + socket emissions.
"""

from __future__ import annotations

import os
from datetime import datetime

import structlog
from bson import ObjectId

from src.config.database import get_mongo_client

log = structlog.get_logger()

TOOL_TIMEOUT_SECONDS = 5
NODE_INTERNAL_URL = os.getenv("NODE_INTERNAL_URL", "http://127.0.0.1:5000")
NODE_INTERNAL_SECRET = os.getenv("NODE_INTERNAL_SECRET", "")


def _get_db():
    client = get_mongo_client()
    if not client:
        return None
    return client.get_default_database()


def _parse_rid(restaurant_id: str):
    """Parse restaurant_id to ObjectId if valid, else return as-is."""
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


def _time_filter(time_start: str | None, time_end: str | None) -> dict:
    """Build MongoDB createdAt filter from ISO strings."""
    filt = {}
    start = _parse_iso(time_start)
    end = _parse_iso(time_end)
    if start or end:
        filt["createdAt"] = {}
        if start:
            filt["createdAt"]["$gte"] = start
        if end:
            filt["createdAt"]["$lt"] = end
    return filt


# ── Read Tools ────────────────────────────────────────────────────────


async def query_orders(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    group_by: str | None = None,
    dish_name: str | None = None,
    category: str | None = None,
    limit: int = 500,
) -> dict:
    """Query orders: total count, revenue, avg order value, grouped breakdown.

    group_by: "day" | "weekday" | "hour" | "dish" | "category" | None
    """
    db = _get_db()
    if not db:
        return {"total_orders": 0, "total_revenue": 0, "avg_order_value": 0, "orders_by_group": []}

    rid = _parse_rid(restaurant_id)
    match = {"restaurantId": rid, "status": {"$in": ["served", "delivered"]}}
    match.update(_time_filter(time_start, time_end))

    if dish_name:
        match["items.name"] = {"$regex": dish_name, "$options": "i"}
    if category:
        match["items.category"] = {"$regex": category, "$options": "i"}

    coll = db["orders"]
    cursor = coll.find(match, {"items": 1, "total": 1, "createdAt": 1}).limit(limit)
    orders = await cursor.to_list(length=limit)

    total_revenue = sum(float(o.get("total") or 0) for o in orders)
    total_orders = len(orders)
    avg_value = total_revenue / total_orders if total_orders else 0

    groups = []
    if group_by == "day":
        by_day = {}
        for o in orders:
            day = o["createdAt"].strftime("%Y-%m-%d") if o.get("createdAt") else "unknown"
            by_day.setdefault(day, {"date": day, "orders": 0, "revenue": 0})
            by_day[day]["orders"] += 1
            by_day[day]["revenue"] += float(o.get("total") or 0)
        groups = sorted(by_day.values(), key=lambda x: x["date"])
    elif group_by == "weekday":
        by_wd = {}
        for o in orders:
            wd = o["createdAt"].strftime("%A") if o.get("createdAt") else "unknown"
            by_wd.setdefault(wd, {"weekday": wd, "orders": 0, "revenue": 0})
            by_wd[wd]["orders"] += 1
            by_wd[wd]["revenue"] += float(o.get("total") or 0)
        groups = list(by_wd.values())
    elif group_by == "hour":
        by_hr = {}
        for o in orders:
            hr = o["createdAt"].hour if o.get("createdAt") else 0
            label = f"{hr:02d}:00"
            by_hr.setdefault(label, {"hour": label, "orders": 0, "revenue": 0})
            by_hr[label]["orders"] += 1
            by_hr[label]["revenue"] += float(o.get("total") or 0)
        groups = sorted(by_hr.values(), key=lambda x: x["hour"])
    elif group_by == "dish":
        by_dish = {}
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
        by_cat = {}
        for o in orders:
            for item in o.get("items") or []:
                cat = item.get("category") or "Uncategorized"
                by_cat.setdefault(cat, {"category": cat, "orders": 0, "revenue": 0})
                by_cat[cat]["orders"] += 1
                by_cat[cat]["revenue"] += float(item.get("price") or 0) * int(item.get("quantity") or 0)
        groups = sorted(by_cat.values(), key=lambda x: x["revenue"], reverse=True)

    return {
        "total_orders": total_orders,
        "total_revenue": round(total_revenue, 2),
        "avg_order_value": round(avg_value, 2),
        "orders_by_group": groups[:50],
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
    if not db:
        return {"items": []}

    rid = _parse_rid(restaurant_id)
    match = {"restaurantId": rid, "status": {"$in": ["served", "delivered"]}}
    match.update(_time_filter(time_start, time_end))

    coll = db["orders"]
    cursor = coll.find(match, {"items": 1}).limit(1000)
    orders = await cursor.to_list(length=1000)

    items = {}
    for o in orders:
        for line in o.get("items") or []:
            name = line.get("name") or "Unknown"
            cat = line.get("category") or "Uncategorized"
            if category and cat.lower() != category.lower():
                continue
            items.setdefault(name, {"name": name, "category": cat, "quantity": 0, "revenue": 0})
            qty = int(line.get("quantity") or 0)
            price = float(line.get("price") or 0)
            items[name]["quantity"] += qty
            items[name]["revenue"] += price * qty

    sort_key = "quantity" if sort_by == "quantity" else "revenue"
    sorted_items = sorted(items.values(), key=lambda x: x[sort_key], reverse=True)[:limit]

    # Attach avg rating from menuitems collection
    menu_coll = db["menuitems"]
    for item in sorted_items:
        doc = await menu_coll.find_one(
            {"restaurantId": rid, "name": {"$regex": f"^{item['name']}$", "$options": "i"}},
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
    if not db:
        return {"name": item_name_or_id, "orders": 0, "revenue": 0, "avg_rating": None, "reviews": [], "trend_vs_prev_period": None}

    rid = _parse_rid(restaurant_id)
    match = {"restaurantId": rid, "status": {"$in": ["served", "delivered"]}, "items.name": {"$regex": item_name_or_id, "$options": "i"}}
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

    # Reviews mentioning this item
    review_coll = db["reviews"]
    review_match = {"restaurantId": rid, "dishRatings.menuItemName": {"$regex": item_name_or_id, "$options": "i"}}
    review_match.update(_time_filter(time_start, time_end))
    review_cursor = review_coll.find(review_match, {"dishRatings": 1, "createdAt": 1}).limit(20)
    raw_reviews = await review_cursor.to_list(length=20)

    reviews = []
    ratings = []
    for r in raw_reviews:
        for dr in r.get("dishRatings") or []:
            if item_name_or_id.lower() in (dr.get("menuItemName") or "").lower():
                reviews.append({
                    "stars": dr.get("rating"),
                    "comment": (dr.get("comment") or "")[:100],
                    "date": r["createdAt"].isoformat() if r.get("createdAt") else None,
                })
                if dr.get("rating"):
                    ratings.append(dr["rating"])

    avg_rating = round(sum(ratings) / len(ratings), 1) if ratings else None

    # Trend: compare to previous period of same length
    start_dt = _parse_iso(time_start)
    end_dt = _parse_iso(time_end)
    trend = None
    if start_dt and end_dt:
        period_len = end_dt - start_dt
        prev_start = start_dt - period_len
        prev_match = {"restaurantId": rid, "status": {"$in": ["served", "delivered"]}, "items.name": {"$regex": item_name_or_id, "$options": "i"}, "createdAt": {"$gte": prev_start, "$lt": start_dt}}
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
    """Order patterns by hour, day, or weekday. Returns peak and slowest slots."""
    db = _get_db()
    if not db:
        return {"patterns": [], "peak": None, "slowest": None}

    rid = _parse_rid(restaurant_id)
    match = {"restaurantId": rid, "status": {"$in": ["served", "delivered"]}}
    match.update(_time_filter(time_start, time_end))

    coll = db["orders"]
    cursor = coll.find(match, {"total": 1, "createdAt": 1}).limit(2000)
    orders = await cursor.to_list(length=2000)

    buckets = {}
    for o in orders:
        dt = o.get("createdAt")
        if not dt:
            continue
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
    """Review summary: count, avg stars, individual reviews."""
    db = _get_db()
    if not db:
        return {"total": 0, "avg_stars": None, "reviews": []}

    rid = _parse_rid(restaurant_id)
    match = {"restaurantId": rid, "status": "approved"}
    match.update(_time_filter(time_start, time_end))

    if dish_name:
        match["dishRatings.menuItemName"] = {"$regex": dish_name, "$options": "i"}

    coll = db["reviews"]
    cursor = coll.find(match, {"dishRatings": 1, "createdAt": 1, "customerName": 1}).sort("createdAt", -1).limit(limit)
    raw = await cursor.to_list(length=limit)

    reviews = []
    all_ratings = []
    for r in raw:
        for dr in r.get("dishRatings") or []:
            if dish_name and dish_name.lower() not in (dr.get("menuItemName") or "").lower():
                continue
            rating = dr.get("rating")
            if min_stars and rating and rating < min_stars:
                continue
            if max_stars and rating and rating > max_stars:
                continue
            if rating:
                all_ratings.append(rating)
            reviews.append({
                "dish": dr.get("menuItemName"),
                "stars": rating,
                "text": (dr.get("comment") or "")[:120],
                "date": r["createdAt"].isoformat() if r.get("createdAt") else None,
            })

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
    """Customer stats: unique count, new vs returning, top customers."""
    db = _get_db()
    if not db:
        return {"total_unique": 0, "new_vs_returning": {}, "top": []}

    rid = _parse_rid(restaurant_id)
    match = {"restaurantId": rid, "status": {"$in": ["served", "delivered"]}}
    match.update(_time_filter(time_start, time_end))

    coll = db["orders"]
    cursor = coll.find(match, {"customerName": 1, "customerPhone": 1, "total": 1}).limit(2000)
    orders = await cursor.to_list(length=2000)

    customers = {}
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


# ── Write Tools (call Node.js internal API) ───────────────────────────


async def update_item_availability(restaurant_id: str, item_id: str, available: bool) -> dict:
    """Toggle menu item availability via Node.js internal API."""
    import httpx

    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.patch(
                f"{NODE_INTERNAL_URL}/api/v1/internal/restaurants/{restaurant_id}/menu-items/{item_id}/availability",
                json={"available": available},
                headers={"X-Brain-Secret": NODE_INTERNAL_SECRET},
            )
            if resp.status_code == 200:
                data = resp.json()
                return {"success": True, "item_name": data.get("name", ""), "available": available}
            return {"success": False, "error": f"HTTP {resp.status_code}"}
    except Exception as e:
        log.error("write_tool_failed", tool="update_item_availability", error=str(e))
        return {"success": False, "error": str(e)}


async def update_item_price(restaurant_id: str, item_id: str, new_price: float) -> dict:
    """Update menu item price via Node.js internal API."""
    import httpx

    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.patch(
                f"{NODE_INTERNAL_URL}/api/v1/internal/restaurants/{restaurant_id}/menu-items/{item_id}/price",
                json={"price": new_price},
                headers={"X-Brain-Secret": NODE_INTERNAL_SECRET},
            )
            if resp.status_code == 200:
                data = resp.json()
                return {"success": True, "item_name": data.get("name", ""), "old_price": data.get("oldPrice"), "new_price": new_price}
            return {"success": False, "error": f"HTTP {resp.status_code}"}
    except Exception as e:
        log.error("write_tool_failed", tool="update_item_price", error=str(e))
        return {"success": False, "error": str(e)}


async def create_announcement(restaurant_id: str, text: str, target: str = "all") -> dict:
    """Send announcement via Node.js internal API (emits socket event)."""
    import httpx

    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.post(
                f"{NODE_INTERNAL_URL}/api/v1/internal/restaurants/{restaurant_id}/announcements",
                json={"text": text, "target": target},
                headers={"X-Brain-Secret": NODE_INTERNAL_SECRET},
            )
            if resp.status_code in (200, 201):
                data = resp.json()
                return {"success": True, "announcement_id": data.get("id")}
            return {"success": False, "error": f"HTTP {resp.status_code}"}
    except Exception as e:
        log.error("write_tool_failed", tool="create_announcement", error=str(e))
        return {"success": False, "error": str(e)}


# ── Tool Registry (for LangGraph binding) ─────────────────────────────

OWNER_READ_TOOLS = {
    "query_orders": query_orders,
    "query_top_items": query_top_items,
    "query_item_performance": query_item_performance,
    "query_time_patterns": query_time_patterns,
    "query_reviews": query_reviews,
    "query_category_breakdown": query_category_breakdown,
    "query_customers": query_customers,
}

OWNER_WRITE_TOOLS = {
    "update_item_availability": update_item_availability,
    "update_item_price": update_item_price,
    "create_announcement": create_announcement,
}

OWNER_ALL_TOOLS = {**OWNER_READ_TOOLS, **OWNER_WRITE_TOOLS}
```

- [ ] **Step 2: Verify the file is importable**

Run: `cd sling-agentic-module && python -c "from src.tools.owner_tools import OWNER_ALL_TOOLS, OWNER_READ_TOOLS; print(f'{len(OWNER_ALL_TOOLS)} tools loaded')"`
Expected: `10 tools loaded`

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/src/tools/owner_tools.py
git commit -m "feat(brain): add 10 owner data tools for Ask Your Restaurant"
```

---

### Task 3: Intent Classifier

**Files:**
- Create: `sling-agentic-module/src/orchestrator/ask_classifier.py`
- Reference: `sling-agentic-module/src/prompts/ask_prompts.py` (Task 1)
- Reference: `sling-agentic-module/src/llm/anthropic_provider.py` (existing LLM provider)

- [ ] **Step 1: Create the classifier module**

```python
# sling-agentic-module/src/orchestrator/ask_classifier.py
"""Intent classifier for Ask Your Restaurant — 1 Haiku call → structured JSON."""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta

import structlog

from src.config.settings import settings
from src.prompts.ask_prompts import CLASSIFIER_SYSTEM

log = structlog.get_logger()

# Default time ranges when classifier returns a named range
_RANGE_BUILDERS = {
    "today": lambda now: (now.replace(hour=0, minute=0, second=0, microsecond=0), now),
    "yesterday": lambda now: (
        now.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=1),
        now.replace(hour=0, minute=0, second=0, microsecond=0),
    ),
    "this_week": lambda now: (
        now - timedelta(days=now.weekday()),
        now,
    ),
    "last_week": lambda now: (
        now - timedelta(days=now.weekday() + 7),
        now - timedelta(days=now.weekday()),
    ),
    "this_month": lambda now: (
        now.replace(day=1, hour=0, minute=0, second=0, microsecond=0),
        now,
    ),
    "last_month": lambda now: (
        (now.replace(day=1) - timedelta(days=1)).replace(day=1, hour=0, minute=0, second=0, microsecond=0),
        now.replace(day=1, hour=0, minute=0, second=0, microsecond=0),
    ),
}

# Default: last 7 days
_DEFAULT_RANGE = lambda now: (now - timedelta(days=7), now)


def _resolve_time_range(
    time_range: str | None,
    time_start: str | None,
    time_end: str | None,
) -> tuple[str, str]:
    """Resolve classifier output to absolute ISO start/end strings."""
    now = datetime.utcnow()

    if time_start and time_end:
        return (time_start, time_end)

    if time_range and time_range in _RANGE_BUILDERS:
        start, end = _RANGE_BUILDERS[time_range](now)
    else:
        start, end = _DEFAULT_RANGE(now)

    return (start.isoformat(), end.isoformat())


async def classify_question(
    question: str,
    conversation_history: list[dict] | None = None,
    timezone: str = "Asia/Kolkata",
) -> dict:
    """Classify owner question. Returns dict with intent, complexity, time_start, time_end, entity, follow_up.

    Uses 1 Haiku call. Falls back to {intent: "unknown", complexity: "simple"} on error.
    """
    from anthropic import AsyncAnthropic

    today_iso = date.today().isoformat()
    system_prompt = CLASSIFIER_SYSTEM.format(today_iso=today_iso, timezone=timezone)

    user_content = ""
    if conversation_history:
        for msg in conversation_history[-4:]:  # last 4 messages for context
            role = msg.get("role", "user")
            text = msg.get("content", "")
            user_content += f"{role}: {text}\n"
    user_content += f"user: {question}"

    fallback = {
        "intent": "unknown",
        "complexity": "simple",
        "time_range": None,
        "time_start": None,
        "time_end": None,
        "entity": None,
        "follow_up": False,
    }

    if not settings.anthropic_api_key:
        log.warning("classifier_no_api_key")
        return fallback

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        resp = await client.messages.create(
            model=settings.primary_model,
            max_tokens=200,
            system=system_prompt,
            messages=[{"role": "user", "content": user_content}],
        )
        raw = ""
        for block in resp.content:
            if hasattr(block, "text"):
                raw += block.text

        # Strip markdown fences if present
        raw = raw.strip()
        if raw.startswith("```"):
            raw = raw.split("\n", 1)[-1]
        if raw.endswith("```"):
            raw = raw.rsplit("```", 1)[0]
        raw = raw.strip()

        parsed = json.loads(raw)

        # Resolve time range to absolute dates
        time_start, time_end = _resolve_time_range(
            parsed.get("time_range"),
            parsed.get("time_start"),
            parsed.get("time_end"),
        )

        return {
            "intent": parsed.get("intent", "unknown"),
            "complexity": parsed.get("complexity", "simple"),
            "time_range": parsed.get("time_range"),
            "time_start": time_start,
            "time_end": time_end,
            "entity": parsed.get("entity"),
            "follow_up": parsed.get("follow_up", False),
        }
    except json.JSONDecodeError as e:
        log.warning("classifier_json_error", error=str(e), raw=raw[:200])
        return fallback
    except Exception as e:
        log.warning("classifier_error", error=str(e))
        return fallback
```

- [ ] **Step 2: Verify importable**

Run: `cd sling-agentic-module && python -c "from src.orchestrator.ask_classifier import classify_question; print('OK')"`
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/src/orchestrator/ask_classifier.py
git commit -m "feat(brain): add intent classifier for owner queries"
```

---

### Task 4: Tier 1 Orchestrator with SSE Streaming

**Files:**
- Create: `sling-agentic-module/src/orchestrator/ask.py`
- Reference: `sling-agentic-module/src/orchestrator/ask_classifier.py` (Task 3)
- Reference: `sling-agentic-module/src/tools/owner_tools.py` (Task 2)
- Reference: `sling-agentic-module/src/prompts/ask_prompts.py` (Task 1)

- [ ] **Step 1: Create the Tier 1 orchestrator**

```python
# sling-agentic-module/src/orchestrator/ask.py
"""Tier 1 Ask orchestrator: intent → deterministic pipeline → tools → LLM synthesis → SSE stream."""

from __future__ import annotations

import json
from typing import AsyncGenerator

import structlog
from anthropic import AsyncAnthropic

from src.config.settings import settings
from src.orchestrator.ask_classifier import classify_question
from src.prompts.ask_prompts import SYNTHESIS_SYSTEM, CLARIFICATION_RESPONSE
from src.tools.owner_tools import (
    query_category_breakdown,
    query_customers,
    query_item_performance,
    query_orders,
    query_reviews,
    query_time_patterns,
    query_top_items,
)

log = structlog.get_logger()

# Intent → tool pipeline mapping (Tier 1 only)
INTENT_PIPELINES: dict[str, list] = {
    "top_items": [query_top_items],
    "revenue": [query_orders],
    "order_count": [query_orders],
    "item_performance": [query_item_performance],
    "category_breakdown": [query_category_breakdown],
    "time_patterns": [query_time_patterns],
    "review_summary": [query_reviews],
    "unknown": [],
}


def _sse_event(event_type: str, data: dict) -> str:
    """Format a single SSE event string."""
    return f"event: {event_type}\ndata: {json.dumps(data)}\n\n"


def _parse_follow_ups(text: str) -> tuple[str, list[str]]:
    """Extract FOLLOW_UPS line from the end of the answer text.

    Returns (clean_answer, follow_ups_list).
    """
    lines = text.strip().split("\n")
    follow_ups = []
    clean_lines = []
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("FOLLOW_UPS:"):
            try:
                raw = stripped[len("FOLLOW_UPS:"):].strip()
                follow_ups = json.loads(raw)
            except (json.JSONDecodeError, ValueError):
                pass
        else:
            clean_lines.append(line)
    return "\n".join(clean_lines).strip(), follow_ups


async def ask_tier1(
    restaurant_id: str,
    question: str,
    restaurant_name: str = "Restaurant",
    segment: str = "restro",
    conversation_history: list[dict] | None = None,
) -> AsyncGenerator[str, None]:
    """Tier 1 Ask: classify → query tools → synthesize → yield SSE events.

    Yields SSE-formatted strings ready to write to the response stream.
    """
    # Step 1: Classify
    yield _sse_event("status", {"type": "thinking", "message": "Understanding your question..."})

    classification = await classify_question(question, conversation_history)
    intent = classification["intent"]
    complexity = classification["complexity"]
    time_start = classification["time_start"]
    time_end = classification["time_end"]
    entity = classification["entity"]

    # Escalate to Tier 2 if complex
    if complexity == "complex":
        yield _sse_event("status", {"type": "escalate", "message": "This needs deeper analysis..."})
        return  # Caller checks for escalate event and switches to Tier 2

    # Step 2: Unknown intent → clarification
    if intent == "unknown" or intent not in INTENT_PIPELINES:
        for line in CLARIFICATION_RESPONSE.split("\n"):
            yield _sse_event("token", {"text": line + "\n"})
        yield _sse_event("done", {"total_tokens": 0, "tools_used": [], "follow_ups": ["Top sellers this week", "Revenue today", "Any bad reviews?"]})
        return

    # Step 3: Run tools
    pipeline = INTENT_PIPELINES[intent]
    tool_results = {}
    tools_used = []

    for tool_fn in pipeline:
        tool_name = tool_fn.__name__
        yield _sse_event("status", {"type": "tool", "message": f"Querying {tool_name.replace('_', ' ')}...", "tool": tool_name})

        kwargs = {"restaurant_id": restaurant_id, "time_start": time_start, "time_end": time_end}
        if entity and intent == "item_performance":
            kwargs["item_name_or_id"] = entity
        elif entity and intent == "top_items":
            kwargs["category"] = entity
        elif entity and intent == "review_summary":
            kwargs["dish_name"] = entity

        # Add group_by for revenue/order_count to get daily breakdown
        if intent == "revenue":
            kwargs["group_by"] = "day"
        elif intent == "order_count":
            kwargs["group_by"] = "day"
        elif intent == "time_patterns":
            kwargs["granularity"] = "hour"

        try:
            result = await tool_fn(**kwargs)
            tool_results[tool_name] = result
            tools_used.append(tool_name)

            # Summary message for tool result
            summary = _summarize_tool_result(tool_name, result)
            yield _sse_event("status", {"type": "tool_result", "message": summary, "tool": tool_name})
        except Exception as e:
            log.warning("tool_error", tool=tool_name, error=str(e))
            yield _sse_event("status", {"type": "tool_result", "message": f"Error querying {tool_name}", "tool": tool_name})

    # Step 4: LLM synthesis
    if not tool_results:
        yield _sse_event("token", {"text": "I couldn't find any data for that query. Try a different time range or check if you have orders in that period."})
        yield _sse_event("done", {"total_tokens": 0, "tools_used": tools_used, "follow_ups": ["Revenue this week", "Orders today"]})
        return

    yield _sse_event("status", {"type": "thinking", "message": "Analyzing the data..."})

    system_prompt = SYNTHESIS_SYSTEM.format(
        restaurant_name=restaurant_name,
        segment=segment,
        question=question,
        tool_results=json.dumps(tool_results, indent=2, default=str),
    )

    if not settings.anthropic_api_key:
        # Fallback: dump raw numbers
        text = f"Here's what I found: {json.dumps(tool_results, indent=2, default=str)}"
        yield _sse_event("token", {"text": text})
        yield _sse_event("done", {"total_tokens": 0, "tools_used": tools_used, "follow_ups": []})
        return

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)

        full_text = ""
        async with client.messages.stream(
            model=settings.primary_model,
            max_tokens=400,
            system=system_prompt,
            messages=[{"role": "user", "content": question}],
        ) as stream:
            async for text_chunk in stream.text_stream:
                full_text += text_chunk
                yield _sse_event("token", {"text": text_chunk})

        clean_answer, follow_ups = _parse_follow_ups(full_text)
        # If follow_ups were part of streamed text, we already streamed them — that's OK,
        # the client strips the FOLLOW_UPS line from display.

        final_msg = await stream.get_final_message()
        total_tokens = (final_msg.usage.input_tokens or 0) + (final_msg.usage.output_tokens or 0)

        yield _sse_event("done", {
            "total_tokens": total_tokens,
            "tools_used": tools_used,
            "follow_ups": follow_ups or ["Ask me something else"],
        })

    except Exception as e:
        log.warning("synthesis_error", error=str(e))
        yield _sse_event("token", {"text": f"I found the data but had trouble summarizing. Raw results: {json.dumps(tool_results, default=str)[:500]}"})
        yield _sse_event("done", {"total_tokens": 0, "tools_used": tools_used, "follow_ups": []})


def _summarize_tool_result(tool_name: str, result: dict) -> str:
    """Short human-readable summary of a tool result for status event."""
    if tool_name == "query_orders":
        return f"Found {result.get('total_orders', 0)} orders, ₹{result.get('total_revenue', 0):,.0f} revenue"
    elif tool_name == "query_top_items":
        items = result.get("items", [])
        return f"Found {len(items)} items" + (f" — top: {items[0]['name']}" if items else "")
    elif tool_name == "query_item_performance":
        return f"{result.get('name', '?')}: {result.get('orders', 0)} orders, ₹{result.get('revenue', 0):,.0f}"
    elif tool_name == "query_time_patterns":
        peak = result.get("peak")
        return f"Peak: {peak['slot']} ({peak['order_count']} orders)" if peak else "No pattern data"
    elif tool_name == "query_reviews":
        return f"{result.get('total', 0)} reviews, avg {result.get('avg_stars', '?')} stars"
    elif tool_name == "query_category_breakdown":
        cats = result.get("categories", [])
        return f"{len(cats)} categories" + (f" — top: {cats[0]['category']}" if cats else "")
    elif tool_name == "query_customers":
        return f"{result.get('total_unique', 0)} unique customers"
    return "Done"
```

- [ ] **Step 2: Verify importable**

Run: `cd sling-agentic-module && python -c "from src.orchestrator.ask import ask_tier1, INTENT_PIPELINES; print(f'{len(INTENT_PIPELINES)} pipelines')"`
Expected: `7 pipelines`

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/src/orchestrator/ask.py
git commit -m "feat(brain): add Tier 1 orchestrator with SSE streaming for owner queries"
```

---

### Task 5: Tier 2 LangGraph Supervisor

**Files:**
- Create: `sling-agentic-module/src/agent/ask_graph.py`
- Reference: `sling-agentic-module/src/agent/graph.py` (existing graph builder)
- Reference: `sling-agentic-module/src/agent/state.py` (SupervisorState)
- Reference: `sling-agentic-module/src/tools/owner_tools.py` (Task 2)
- Reference: `sling-agentic-module/src/prompts/ask_prompts.py` (Task 1)

- [ ] **Step 1: Create the owner-specific LangGraph graph**

```python
# sling-agentic-module/src/agent/ask_graph.py
"""Tier 2 LangGraph graph for owner 'Ask Your Restaurant' — complex queries with tool chaining.

Reuses existing agent nodes (router, tools, response, supervision) but binds owner-specific
tools and prompts. Supports SSE streaming via astream_events.
"""

from __future__ import annotations

import json
from typing import AsyncGenerator

import structlog
from langchain_anthropic import ChatAnthropic
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_core.tools import tool as langchain_tool
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.graph import END, StateGraph

from src.agent.state import SupervisorState
from src.config.settings import settings
from src.orchestrator.ask import _sse_event, _parse_follow_ups
from src.prompts.ask_prompts import SUPERVISOR_SYSTEM
from src.tools.owner_tools import (
    OWNER_READ_TOOLS,
    OWNER_WRITE_TOOLS,
    query_category_breakdown,
    query_customers,
    query_item_performance,
    query_orders,
    query_reviews,
    query_time_patterns,
    query_top_items,
    update_item_availability,
    update_item_price,
    create_announcement,
)

log = structlog.get_logger()


# ── LangChain tool wrappers ──────────────────────────────────────────

@langchain_tool
async def tool_query_orders(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    group_by: str | None = None,
    dish_name: str | None = None,
    category: str | None = None,
) -> str:
    """Query restaurant orders: total count, revenue, avg order value, grouped breakdown.
    group_by can be: day, weekday, hour, dish, category."""
    result = await query_orders(restaurant_id, time_start, time_end, group_by, dish_name, category)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_query_top_items(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    sort_by: str = "quantity",
    limit: int = 10,
    category: str | None = None,
) -> str:
    """Get top-selling menu items by quantity or revenue."""
    result = await query_top_items(restaurant_id, time_start, time_end, sort_by, limit, category)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_query_item_performance(
    restaurant_id: str,
    item_name_or_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
) -> str:
    """Get detailed performance for a specific menu item: orders, revenue, reviews, trend vs previous period."""
    result = await query_item_performance(restaurant_id, item_name_or_id, time_start, time_end)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_query_time_patterns(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    granularity: str = "hour",
) -> str:
    """Get order patterns by hour, day, or weekday. Returns peak and slowest slots.
    granularity can be: hour, day, weekday."""
    result = await query_time_patterns(restaurant_id, time_start, time_end, granularity)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_query_reviews(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    min_stars: int | None = None,
    max_stars: int | None = None,
    dish_name: str | None = None,
) -> str:
    """Get review summary: count, average stars, individual review texts."""
    result = await query_reviews(restaurant_id, time_start, time_end, min_stars, max_stars, dish_name)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_query_category_breakdown(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
) -> str:
    """Get revenue and order count broken down by menu category."""
    result = await query_category_breakdown(restaurant_id, time_start, time_end)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_query_customers(
    restaurant_id: str,
    time_start: str | None = None,
    time_end: str | None = None,
    sort_by: str = "orders",
) -> str:
    """Get customer stats: unique count, new vs returning, top customers by orders or spend."""
    result = await query_customers(restaurant_id, time_start, time_end, sort_by)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_update_item_availability(
    restaurant_id: str,
    item_id: str,
    available: bool,
) -> str:
    """Toggle a menu item's availability (available/unavailable). Requires owner confirmation."""
    result = await update_item_availability(restaurant_id, item_id, available)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_update_item_price(
    restaurant_id: str,
    item_id: str,
    new_price: float,
) -> str:
    """Update a menu item's price. Requires owner confirmation."""
    result = await update_item_price(restaurant_id, item_id, new_price)
    return json.dumps(result, default=str)


@langchain_tool
async def tool_create_announcement(
    restaurant_id: str,
    text: str,
    target: str = "all",
) -> str:
    """Send an announcement to kitchen, staff, or all. Requires owner confirmation."""
    result = await create_announcement(restaurant_id, text, target)
    return json.dumps(result, default=str)


# All LangChain tools for binding
ALL_LC_TOOLS = [
    tool_query_orders,
    tool_query_top_items,
    tool_query_item_performance,
    tool_query_time_patterns,
    tool_query_reviews,
    tool_query_category_breakdown,
    tool_query_customers,
    tool_update_item_availability,
    tool_update_item_price,
    tool_create_announcement,
]

WRITE_TOOL_NAMES = {"tool_update_item_availability", "tool_update_item_price", "tool_create_announcement"}


async def ask_tier2(
    restaurant_id: str,
    question: str,
    restaurant_name: str = "Restaurant",
    segment: str = "restro",
    session_id: str = "default",
    conversation_history: list[dict] | None = None,
    classification: dict | None = None,
) -> AsyncGenerator[str, None]:
    """Tier 2 Ask: LangGraph supervisor with tool chaining.

    Yields SSE-formatted strings. Write tools emit 'action' events for confirmation.
    """
    yield _sse_event("status", {"type": "thinking", "message": "Analyzing your question..."})

    system_prompt = SUPERVISOR_SYSTEM.format(
        restaurant_name=restaurant_name,
        segment=segment,
    )

    # Inject restaurant_id context so the LLM knows to pass it to tools
    context_note = f"\n\nContext: restaurant_id = \"{restaurant_id}\""
    if classification:
        context_note += f"\nClassified intent: {classification.get('intent')}"
        context_note += f"\nTime range: {classification.get('time_start')} to {classification.get('time_end')}"
        if classification.get("entity"):
            context_note += f"\nEntity: {classification['entity']}"

    model = ChatAnthropic(
        model=settings.smart_model or "claude-sonnet-4-6",
        api_key=settings.anthropic_api_key,
        max_tokens=600,
    )
    model_with_tools = model.bind_tools(ALL_LC_TOOLS)

    messages = [SystemMessage(content=system_prompt + context_note)]

    # Add conversation history
    if conversation_history:
        for msg in conversation_history[-6:]:
            role = msg.get("role", "user")
            content = msg.get("content", "")
            if role == "user":
                messages.append(HumanMessage(content=content))
            else:
                from langchain_core.messages import AIMessage
                messages.append(AIMessage(content=content))

    messages.append(HumanMessage(content=question))

    # Simple tool-calling loop (max 5 iterations)
    tools_used = []
    total_tokens = 0
    pending_actions = []

    for iteration in range(5):
        try:
            response = await model_with_tools.ainvoke(messages)
        except Exception as e:
            log.error("tier2_llm_error", error=str(e), iteration=iteration)
            yield _sse_event("token", {"text": f"I ran into an error analyzing that. Please try again."})
            yield _sse_event("done", {"total_tokens": total_tokens, "tools_used": tools_used, "follow_ups": []})
            return

        # Track tokens
        if hasattr(response, "response_metadata"):
            usage = response.response_metadata.get("usage", {})
            total_tokens += (usage.get("input_tokens", 0) + usage.get("output_tokens", 0))

        # Check for tool calls
        if response.tool_calls:
            from langchain_core.messages import AIMessage, ToolMessage

            messages.append(response)

            for tc in response.tool_calls:
                tool_name = tc["name"]
                tool_args = tc["args"]
                tools_used.append(tool_name)

                # Check if write tool — emit action event instead of executing
                if tool_name in WRITE_TOOL_NAMES:
                    action_id = f"act_{session_id}_{iteration}_{tool_name}"
                    pending_actions.append({
                        "id": action_id,
                        "tool": tool_name,
                        "params": tool_args,
                    })
                    yield _sse_event("action", {
                        "type": "confirm",
                        "id": action_id,
                        "label": _action_label(tool_name, tool_args),
                        "tool": tool_name,
                        "params": tool_args,
                    })
                    # Add a fake tool result so the LLM can continue
                    messages.append(ToolMessage(
                        content=json.dumps({"status": "pending_owner_confirmation", "action_id": action_id}),
                        tool_call_id=tc["id"],
                    ))
                    continue

                # Read tool — execute
                yield _sse_event("status", {"type": "tool", "message": f"Running {tool_name.replace('tool_', '').replace('_', ' ')}...", "tool": tool_name})

                try:
                    # Find and call the matching tool function
                    tool_fn = None
                    for t in ALL_LC_TOOLS:
                        if t.name == tool_name:
                            tool_fn = t
                            break

                    if tool_fn:
                        tool_result = await tool_fn.ainvoke(tool_args)
                    else:
                        tool_result = json.dumps({"error": f"Unknown tool: {tool_name}"})

                    # Parse for status message
                    try:
                        parsed_result = json.loads(tool_result)
                        summary = _summarize_result(tool_name, parsed_result)
                    except (json.JSONDecodeError, TypeError):
                        summary = "Done"

                    yield _sse_event("status", {"type": "tool_result", "message": summary, "tool": tool_name})
                    messages.append(ToolMessage(content=tool_result, tool_call_id=tc["id"]))

                except Exception as e:
                    log.warning("tier2_tool_error", tool=tool_name, error=str(e))
                    messages.append(ToolMessage(
                        content=json.dumps({"error": str(e)}),
                        tool_call_id=tc["id"],
                    ))

            continue  # Loop back for next LLM call with tool results

        # No tool calls — this is the final answer
        answer_text = response.content if isinstance(response.content, str) else str(response.content)
        clean_answer, follow_ups = _parse_follow_ups(answer_text)

        # Stream the answer
        # Since we got the full text at once (not streaming), emit it in chunks for UX
        chunk_size = 20
        for i in range(0, len(clean_answer), chunk_size):
            yield _sse_event("token", {"text": clean_answer[i:i + chunk_size]})

        yield _sse_event("done", {
            "total_tokens": total_tokens,
            "tools_used": tools_used,
            "follow_ups": follow_ups or ["Ask me something else"],
            "pending_actions": [a["id"] for a in pending_actions],
        })
        return

    # Max iterations reached
    yield _sse_event("token", {"text": "I spent too long analyzing that. Could you try a simpler question?"})
    yield _sse_event("done", {"total_tokens": total_tokens, "tools_used": tools_used, "follow_ups": []})


def _action_label(tool_name: str, args: dict) -> str:
    """Human-readable label for a write action confirmation."""
    if tool_name == "tool_update_item_availability":
        status = "available" if args.get("available") else "unavailable"
        return f"Mark item as {status}"
    elif tool_name == "tool_update_item_price":
        return f"Change price to ₹{args.get('new_price', '?')}"
    elif tool_name == "tool_create_announcement":
        return f"Send announcement to {args.get('target', 'all')}"
    return f"Execute {tool_name}"


def _summarize_result(tool_name: str, result: dict) -> str:
    """Short summary of a tool result for SSE status."""
    clean_name = tool_name.replace("tool_", "")
    if "total_orders" in result:
        return f"Found {result['total_orders']} orders, ₹{result.get('total_revenue', 0):,.0f} revenue"
    if "items" in result:
        items = result["items"]
        return f"Found {len(items)} items" + (f" — top: {items[0]['name']}" if items else "")
    if "total" in result:
        return f"{result['total']} results, avg {result.get('avg_stars', '?')} stars"
    if "total_unique" in result:
        return f"{result['total_unique']} unique customers"
    if "patterns" in result:
        peak = result.get("peak")
        return f"Peak: {peak['slot']} ({peak['order_count']} orders)" if peak else "Patterns analyzed"
    if "categories" in result:
        return f"{len(result['categories'])} categories found"
    return "Done"
```

- [ ] **Step 2: Verify importable**

Run: `cd sling-agentic-module && python -c "from src.agent.ask_graph import ask_tier2, ALL_LC_TOOLS; print(f'{len(ALL_LC_TOOLS)} LangChain tools')"`
Expected: `10 LangChain tools`

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/src/agent/ask_graph.py
git commit -m "feat(brain): add Tier 2 LangGraph supervisor for complex owner queries"
```

---

### Task 6: FastAPI Ask Route

**Files:**
- Create: `sling-agentic-module/src/routes/ask.py`
- Modify: `sling-agentic-module/src/app.py:71-81` (add ask router)
- Reference: `sling-agentic-module/src/routes/pulse.py` (existing route pattern)

- [ ] **Step 1: Create the ask route**

```python
# sling-agentic-module/src/routes/ask.py
"""Ask Your Restaurant routes — POST /brain/ask (SSE), POST /brain/ask/confirm."""

from __future__ import annotations

import json
from typing import Any

import structlog
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sse_starlette.sse import EventSourceResponse

from src.orchestrator.ask import ask_tier1, _sse_event
from src.orchestrator.ask_classifier import classify_question
from src.agent.ask_graph import ask_tier2
from src.services.audit_log import log_brain_action
from src.tools.owner_tools import OWNER_WRITE_TOOLS

log = structlog.get_logger()

router = APIRouter()


class AskRequest(BaseModel):
    restaurant_id: str = Field(..., description="Restaurant ID")
    question: str = Field(..., min_length=1, max_length=500, description="Owner's question")
    restaurant_name: str = Field("Restaurant", description="Restaurant name for prompt")
    segment: str = Field("restro", description="Restaurant segment")
    session_id: str = Field("default", description="Session ID for conversation memory")
    conversation_history: list[dict] | None = Field(None, description="Previous messages in session")


class ConfirmRequest(BaseModel):
    restaurant_id: str = Field(..., description="Restaurant ID")
    action_id: str = Field(..., description="Action ID from the action SSE event")
    tool: str = Field(..., description="Tool name to execute")
    params: dict = Field(..., description="Tool parameters")
    session_id: str = Field("default", description="Session ID")


@router.post("/brain/ask")
async def ask_route(req: AskRequest):
    """Owner asks a question. Returns SSE stream with status updates + answer tokens."""

    async def event_generator():
        # First classify to determine tier
        classification = await classify_question(
            req.question,
            req.conversation_history,
        )

        tier = 1 if classification["complexity"] == "simple" else 2
        escalated = False

        if tier == 1:
            async for event in ask_tier1(
                restaurant_id=req.restaurant_id,
                question=req.question,
                restaurant_name=req.restaurant_name,
                segment=req.segment,
                conversation_history=req.conversation_history,
            ):
                # Check for escalation event
                if '"type": "escalate"' in event:
                    escalated = True
                    break
                yield event

        if tier == 2 or escalated:
            async for event in ask_tier2(
                restaurant_id=req.restaurant_id,
                question=req.question,
                restaurant_name=req.restaurant_name,
                segment=req.segment,
                session_id=req.session_id,
                conversation_history=req.conversation_history,
                classification=classification,
            ):
                yield event

        await log_brain_action(
            req.restaurant_id,
            "ask",
            pipeline="supervisor" if (tier == 2 or escalated) else "orchestrator",
            metadata={"intent": classification.get("intent"), "tier": 2 if (tier == 2 or escalated) else 1},
        )

    return EventSourceResponse(event_generator())


@router.post("/brain/ask/confirm")
async def confirm_action(req: ConfirmRequest) -> dict[str, Any]:
    """Owner confirms a write action proposed by the brain."""
    tool_name = req.tool.replace("tool_", "")  # Strip LangChain prefix if present

    if tool_name not in OWNER_WRITE_TOOLS:
        raise HTTPException(status_code=400, detail=f"Unknown write tool: {tool_name}")

    tool_fn = OWNER_WRITE_TOOLS[tool_name]

    try:
        result = await tool_fn(**req.params)

        await log_brain_action(
            req.restaurant_id,
            f"ask_confirm_{tool_name}",
            pipeline="supervisor",
            metadata={"action_id": req.action_id, "params": req.params, "result": result},
        )

        return {"success": result.get("success", False), "result": result}
    except Exception as e:
        log.error("confirm_action_error", tool=tool_name, error=str(e))
        raise HTTPException(status_code=500, detail=str(e))
```

- [ ] **Step 2: Register the router in app.py**

Add after the existing router imports in `sling-agentic-module/src/app.py`:

```python
# In sling-agentic-module/src/app.py, after line 75 (search_router import):
from src.routes.ask import router as ask_router
```

And after line 81 (search_router include):

```python
# In sling-agentic-module/src/app.py, after line 81:
app.include_router(ask_router, tags=["brain"])
```

The modified imports and includes block should look like:

```python
from src.routes.mood import router as mood_router
from src.routes.chat import router as chat_router
from src.routes.customer import router as customer_router
from src.routes.pulse import router as pulse_router
from src.routes.search import router as search_router
from src.routes.ask import router as ask_router

app.include_router(mood_router, tags=["brain"])
app.include_router(chat_router, tags=["brain"])
app.include_router(customer_router, tags=["brain"])
app.include_router(pulse_router, tags=["brain"])
app.include_router(search_router, tags=["brain"])
app.include_router(ask_router, tags=["brain"])
```

- [ ] **Step 3: Add `sse-starlette` and `httpx` to requirements.txt if not present**

Check: `cd sling-agentic-module && grep -E "sse-starlette|httpx" requirements.txt`

If missing, add to `sling-agentic-module/requirements.txt`:

```
sse-starlette>=2.0.0
httpx>=0.27.0
```

- [ ] **Step 4: Verify the route is registered**

Run: `cd sling-agentic-module && python -c "from src.app import app; routes = [r.path for r in app.routes]; print('/brain/ask' in routes, '/brain/ask/confirm' in routes)"`
Expected: `True True`

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/routes/ask.py sling-agentic-module/src/app.py sling-agentic-module/requirements.txt
git commit -m "feat(brain): add /brain/ask SSE route and /brain/ask/confirm endpoint"
```

---

### Task 7: Node.js Gateway — Ask Routes + Controller

**Files:**
- Modify: `server/src/routes/brain.routes.js`
- Modify: `server/src/controllers/brain.controller.js`

- [ ] **Step 1: Add ask routes to brain.routes.js**

Replace the full file content:

```javascript
// server/src/routes/brain.routes.js
import express from 'express';
import { requireOwner } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as brainController from '../controllers/brain.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

router.get('/:restaurantId/brain/pulse', requireOwner, requireActivePlan, requirePlanFeature('digest'), brainController.getPulse);
router.post('/:restaurantId/brain/ask', requireOwner, requireActivePlan, requirePlanFeature('brainAsk'), brainController.askOwner);
router.post('/:restaurantId/brain/ask/confirm', requireOwner, requireActivePlan, requirePlanFeature('brainAsk'), brainController.confirmAction);

export default router;
```

- [ ] **Step 2: Add askOwner and confirmAction to brain.controller.js**

Replace the full file content:

```javascript
// server/src/controllers/brain.controller.js
/**
 * Brain controller — pulse, ask, etc. Proxies to FastAPI brain service.
 */

import { brain } from '../services/brainClient.js';
import Restaurant from '../models/Restaurant.js';

function assertOwnerAccess(req) {
  const restaurantId = req.params.restaurantId;
  if (req.user.role !== 'owner' || req.user.restaurantId !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function getPulse(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);
    const dateStr = req.query.date;

    const data = await brain.pulse(restaurantId, dateStr);

    if (!data) {
      return res.json({
        date: new Date().toISOString().slice(0, 10),
        highlights: [],
        predictions: [],
        alerts: [],
        actions: [],
        inventory_warnings: [],
        summary: null,
      });
    }

    res.json(data);
  } catch (err) {
    next(err);
  }
}

export async function askOwner(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);

    // Fetch restaurant name + segment for prompt context
    const restaurant = await Restaurant.findById(restaurantId).select('name segment').lean();
    const restaurantName = restaurant?.name || 'Restaurant';
    const segment = restaurant?.segment || 'restro';

    const data = {
      restaurant_id: restaurantId,
      question: req.body.question,
      restaurant_name: restaurantName,
      segment,
      session_id: req.body.session_id || `${restaurantId}_${Date.now()}`,
      conversation_history: req.body.conversation_history || null,
    };

    // brain.ask handles SSE streaming — sets headers and pipes response
    await brain.ask(data, req, res);
  } catch (err) {
    if (!res.headersSent) {
      next(err);
    }
  }
}

export async function confirmAction(req, res, next) {
  try {
    const restaurantId = assertOwnerAccess(req);

    const data = {
      restaurant_id: restaurantId,
      action_id: req.body.action_id,
      tool: req.body.tool,
      params: req.body.params,
      session_id: req.body.session_id || 'default',
    };

    const result = await brain.confirmAction(data);

    if (!result) {
      return res.status(502).json({ error: 'Brain service unavailable' });
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 3: Add `confirmAction` to brainClient.js**

In `server/src/services/brainClient.js`, add after line 101 (`ask` definition):

```javascript
  confirmAction: (data) => post('/brain/ask/confirm', data),
```

The brain object should now include:

```javascript
  ask: (data, req, res) => streamPost('/brain/ask', data, req, res),
  confirmAction: (data) => post('/brain/ask/confirm', data),
```

- [ ] **Step 4: Commit**

```bash
git add server/src/routes/brain.routes.js server/src/controllers/brain.controller.js server/src/services/brainClient.js
git commit -m "feat(server): add ask + confirm routes proxying to brain service"
```

---

### Task 8: Node.js Internal Write-Back Routes

**Files:**
- Create: `server/src/routes/brain.internal.routes.js`
- Create: `server/src/controllers/brain.internal.controller.js`
- Modify: `server/src/app.js` (mount internal routes)

- [ ] **Step 1: Create the internal controller**

```javascript
// server/src/controllers/brain.internal.controller.js
/**
 * Internal routes for brain write-backs. Called by FastAPI brain service
 * to execute writes with existing validation + socket emissions.
 * Authenticated by X-Brain-Secret header, NOT JWT.
 */

import MenuItem from '../models/MenuItem.js';

export async function updateItemAvailability(req, res, next) {
  try {
    const { restaurantId, itemId } = req.params;
    const { available } = req.body;

    const item = await MenuItem.findOneAndUpdate(
      { _id: itemId, restaurantId },
      { isAvailable: available },
      { new: true },
    );

    if (!item) {
      return res.status(404).json({ error: 'Menu item not found' });
    }

    // Socket emission for real-time update
    const io = req.app.get('io');
    if (io) {
      io.to(restaurantId).emit('menu:updated', { itemId, isAvailable: available });
    }

    res.json({ name: item.name, available: item.isAvailable });
  } catch (err) {
    next(err);
  }
}

export async function updateItemPrice(req, res, next) {
  try {
    const { restaurantId, itemId } = req.params;
    const { price } = req.body;

    const item = await MenuItem.findOne({ _id: itemId, restaurantId });
    if (!item) {
      return res.status(404).json({ error: 'Menu item not found' });
    }

    const oldPrice = item.price;
    item.price = price;
    await item.save();

    const io = req.app.get('io');
    if (io) {
      io.to(restaurantId).emit('menu:updated', { itemId, price });
    }

    res.json({ name: item.name, oldPrice, newPrice: price });
  } catch (err) {
    next(err);
  }
}

export async function createAnnouncement(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const { text, target } = req.body;

    const io = req.app.get('io');
    if (io) {
      const event = target === 'kitchen' ? 'kitchen:announcement' : 'announcement';
      io.to(restaurantId).emit(event, { text, target, timestamp: new Date() });
    }

    res.json({ id: `ann_${Date.now()}`, text, target });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Create the internal routes**

```javascript
// server/src/routes/brain.internal.routes.js
/**
 * Internal-only routes for brain write-backs.
 * Authenticated by X-Brain-Secret header — NOT exposed to the internet.
 */

import express from 'express';
import * as internalController from '../controllers/brain.internal.controller.js';

const router = express.Router();

// Shared secret auth middleware
function requireBrainSecret(req, res, next) {
  const secret = process.env.BRAIN_INTERNAL_SECRET;
  if (!secret) {
    return res.status(503).json({ error: 'Internal routes not configured' });
  }
  if (req.headers['x-brain-secret'] !== secret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

router.use(requireBrainSecret);

router.patch('/restaurants/:restaurantId/menu-items/:itemId/availability', internalController.updateItemAvailability);
router.patch('/restaurants/:restaurantId/menu-items/:itemId/price', internalController.updateItemPrice);
router.post('/restaurants/:restaurantId/announcements', internalController.createAnnouncement);

export default router;
```

- [ ] **Step 3: Mount in app.js**

In `server/src/app.js`, add the import and mount. Find the route mounting section (around lines 140-171) and add:

```javascript
import brainInternalRoutes from './routes/brain.internal.routes.js';
```

And in the route mounting section:

```javascript
app.use('/api/v1/internal', brainInternalRoutes);
```

- [ ] **Step 4: Add BRAIN_INTERNAL_SECRET to server/.env.example**

Add to the Brain section of `server/.env.example`:

```
# Brain internal write-back secret (must match NODE_INTERNAL_SECRET in sling-agentic-module/.env)
# BRAIN_INTERNAL_SECRET=
```

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/brain.internal.routes.js server/src/controllers/brain.internal.controller.js server/src/app.js server/.env.example
git commit -m "feat(server): add internal write-back routes for brain actions"
```

---

### Task 9: Plan Feature Gating — `brainAsk`

**Files:**
- Modify: `server/src/config/plans.js`
- Modify: `client/src/config/plans.js`

- [ ] **Step 1: Add `brainAsk` to server plans.js**

In `server/src/config/plans.js`, add `brainAsk: false` to the `ALL_FALSE` object (after `frequentItems: false` around line 52):

```javascript
  frequentItems: false,
  brainAsk: false,
```

In the `growth` tier object, add:

```javascript
  brainAsk: true,
```

In the `pro` tier object, add:

```javascript
  brainAsk: true,
```

In the `enterprise` tier object (if it exists), add:

```javascript
  brainAsk: true,
```

- [ ] **Step 2: Mirror in client plans.js**

In `client/src/config/plans.js`, add `brainAsk: false` to the `ALL_FALSE` object at the same position:

```javascript
  frequentItems: false,
  brainAsk: false,
```

- [ ] **Step 3: Commit**

```bash
git add server/src/config/plans.js client/src/config/plans.js
git commit -m "feat(plans): add brainAsk feature flag gating owner AI queries"
```

---

### Task 10: SSE Stream Hook (`useAskStream`)

**Files:**
- Create: `client/src/hooks/useAskStream.js`
- Reference: `client/src/api/axiosInstance.js` (for API base URL)

- [ ] **Step 1: Create the SSE hook**

```javascript
// client/src/hooks/useAskStream.js
/**
 * useAskStream — SSE connection hook for Ask Your Restaurant.
 * Manages EventSource lifecycle, parses SSE events, buffers tokens.
 */

import { useState, useCallback, useRef } from 'react';
import { useAuthStore } from '../store/authStore.js';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';

/**
 * @returns {{ ask, confirmAction, messages, isStreaming, error }}
 */
export default function useAskStream(restaurantId) {
  const [messages, setMessages] = useState([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState(null);
  const abortRef = useRef(null);
  const sessionIdRef = useRef(`${restaurantId}_${Date.now()}`);
  const token = useAuthStore((s) => s.token);

  const ask = useCallback(async (question) => {
    if (!question.trim() || isStreaming) return;

    setError(null);

    // Add user message
    const userMsg = { role: 'user', content: question, id: Date.now() };
    const brainMsg = { role: 'brain', content: '', statuses: [], actions: [], followUps: [], id: Date.now() + 1 };

    setMessages((prev) => [...prev, userMsg, brainMsg]);
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    // Build conversation history from existing messages
    const history = messages
      .filter((m) => m.role === 'user' || (m.role === 'brain' && m.content))
      .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.content }));

    try {
      const response = await fetch(`${API_BASE}/restaurants/${restaurantId}/brain/ask`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          question,
          session_id: sessionIdRef.current,
          conversation_history: history.length > 0 ? history : null,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || `HTTP ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        let currentEvent = null;

        for (const line of lines) {
          if (line.startsWith('event: ')) {
            currentEvent = line.slice(7).trim();
          } else if (line.startsWith('data: ') && currentEvent) {
            const dataStr = line.slice(6);
            try {
              const data = JSON.parse(dataStr);

              setMessages((prev) => {
                const updated = [...prev];
                const last = { ...updated[updated.length - 1] };

                if (currentEvent === 'status') {
                  last.statuses = [...(last.statuses || []), data];
                } else if (currentEvent === 'token') {
                  last.content = (last.content || '') + (data.text || '');
                } else if (currentEvent === 'action') {
                  last.actions = [...(last.actions || []), { ...data, status: 'pending' }];
                } else if (currentEvent === 'done') {
                  last.followUps = data.follow_ups || [];
                  last.toolsUsed = data.tools_used || [];
                  last.totalTokens = data.total_tokens || 0;
                }

                updated[updated.length - 1] = last;
                return updated;
              });
            } catch {
              // Ignore malformed JSON
            }
            currentEvent = null;
          } else if (line === '') {
            currentEvent = null;
          }
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        setError(err.message);
        // Update last brain message with error
        setMessages((prev) => {
          const updated = [...prev];
          if (updated.length > 0) {
            const last = { ...updated[updated.length - 1] };
            last.content = last.content || 'Sorry, I couldn\'t process that. Please try again.';
            last.error = true;
            updated[updated.length - 1] = last;
          }
          return updated;
        });
      }
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
    }
  }, [restaurantId, token, isStreaming, messages]);

  const confirmAction = useCallback(async (action) => {
    try {
      const res = await fetch(`${API_BASE}/restaurants/${restaurantId}/brain/ask/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action_id: action.id,
          tool: action.tool,
          params: action.params,
          session_id: sessionIdRef.current,
        }),
      });

      const data = await res.json();

      // Update the action status in messages
      setMessages((prev) =>
        prev.map((msg) => {
          if (!msg.actions) return msg;
          return {
            ...msg,
            actions: msg.actions.map((a) =>
              a.id === action.id ? { ...a, status: data.success ? 'done' : 'failed', result: data.result } : a
            ),
          };
        })
      );

      return data;
    } catch (err) {
      setError(err.message);
      return { success: false };
    }
  }, [restaurantId, token]);

  const clearMessages = useCallback(() => {
    setMessages([]);
    setError(null);
    sessionIdRef.current = `${restaurantId}_${Date.now()}`;
  }, [restaurantId]);

  const stopStreaming = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
  }, []);

  return { ask, confirmAction, clearMessages, stopStreaming, messages, isStreaming, error };
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/hooks/useAskStream.js
git commit -m "feat(client): add useAskStream SSE hook for Ask Your Restaurant"
```

---

### Task 11: AskMessage Component

**Files:**
- Create: `client/src/components/owner/AskMessage.jsx`

- [ ] **Step 1: Create the message renderer**

```jsx
// client/src/components/owner/AskMessage.jsx
/**
 * AskMessage — renders a single message in the Ask panel.
 * Handles: user questions, brain status pills, streamed text, action cards, follow-up pills.
 */

export default function AskMessage({ message, onConfirmAction, onDismissAction, onFollowUp }) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end mb-3">
        <div className="max-w-[80%] rounded-2xl rounded-br-md bg-orange-50 border border-orange-200 px-4 py-2.5 text-sm text-gray-900">
          {message.content}
        </div>
      </div>
    );
  }

  // Brain message
  return (
    <div className="mb-4">
      {/* Status pills */}
      {message.statuses?.map((s, i) => (
        <StatusPill key={i} status={s} />
      ))}

      {/* Streamed answer text */}
      {message.content && (
        <div className="mt-2 text-sm text-gray-800 leading-relaxed whitespace-pre-wrap">
          {formatAnswer(message.content)}
        </div>
      )}

      {/* Error state */}
      {message.error && !message.content && (
        <div className="mt-2 text-sm text-red-600">Something went wrong. Please try again.</div>
      )}

      {/* Action cards */}
      {message.actions?.map((action) => (
        <ActionCard
          key={action.id}
          action={action}
          onConfirm={() => onConfirmAction?.(action)}
          onDismiss={() => onDismissAction?.(action)}
        />
      ))}

      {/* Follow-up suggestions */}
      {message.followUps?.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {message.followUps.map((text, i) => (
            <button
              key={i}
              onClick={() => onFollowUp?.(text)}
              className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 hover:border-gray-300 transition-colors"
            >
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}


function StatusPill({ status }) {
  const icons = {
    thinking: '🧠',
    tool: '🔍',
    tool_result: '📊',
    escalate: '🔬',
  };

  const icon = icons[status.type] || '⏳';
  const isResult = status.type === 'tool_result';

  return (
    <div className={`flex items-center gap-1.5 text-xs mb-1.5 ${isResult ? 'text-gray-500' : 'text-gray-400'}`}>
      <span>{icon}</span>
      <span>{status.message}</span>
      {status.type === 'thinking' && <span className="animate-pulse">...</span>}
    </div>
  );
}


function ActionCard({ action, onConfirm, onDismiss }) {
  if (action.status === 'done') {
    return (
      <div className="mt-3 rounded-lg border border-green-200 bg-green-50 px-4 py-3">
        <div className="flex items-center gap-2 text-sm text-green-800">
          <span>✅</span>
          <span>Done — {action.label}</span>
        </div>
      </div>
    );
  }

  if (action.status === 'failed') {
    return (
      <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3">
        <div className="flex items-center gap-2 text-sm text-red-800">
          <span>❌</span>
          <span>Failed — {action.label}</span>
        </div>
      </div>
    );
  }

  if (action.status === 'dismissed') {
    return null;
  }

  return (
    <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
      <div className="flex items-center gap-2 text-sm text-gray-800 mb-2">
        <span>🔧</span>
        <span className="font-medium">{action.label}</span>
      </div>
      <div className="flex gap-2">
        <button
          onClick={onConfirm}
          className="rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-orange-700 transition-colors"
        >
          Confirm
        </button>
        <button
          onClick={onDismiss}
          className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-100 transition-colors"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}


function formatAnswer(text) {
  // Strip FOLLOW_UPS line if it leaked into the display
  return text.replace(/\nFOLLOW_UPS:\s*\[.*\]\s*$/s, '').trim();
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/components/owner/AskMessage.jsx
git commit -m "feat(client): add AskMessage component for brain answer rendering"
```

---

### Task 12: AskPanel (Slide-Over Chat Thread)

**Files:**
- Create: `client/src/components/owner/AskPanel.jsx`
- Reference: `client/src/hooks/useAskStream.js` (Task 10)
- Reference: `client/src/components/owner/AskMessage.jsx` (Task 11)

- [ ] **Step 1: Create the panel**

```jsx
// client/src/components/owner/AskPanel.jsx
/**
 * AskPanel — slide-over chat panel for Ask Your Restaurant.
 * Opens from the right side. Stays open across route changes.
 */

import { useEffect, useRef } from 'react';
import useAskStream from '../../hooks/useAskStream.js';
import AskMessage from './AskMessage.jsx';

export default function AskPanel({ restaurantId, isOpen, onClose, initialQuestion }) {
  const { ask, confirmAction, clearMessages, stopStreaming, messages, isStreaming, error } = useAskStream(restaurantId);
  const inputRef = useRef(null);
  const scrollRef = useRef(null);
  const sentInitialRef = useRef(false);

  // Send initial question when panel opens
  useEffect(() => {
    if (isOpen && initialQuestion && !sentInitialRef.current) {
      sentInitialRef.current = true;
      ask(initialQuestion);
    }
    if (!isOpen) {
      sentInitialRef.current = false;
    }
  }, [isOpen, initialQuestion, ask]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  // Focus input when panel opens
  useEffect(() => {
    if (isOpen && inputRef.current) {
      setTimeout(() => inputRef.current?.focus(), 300);
    }
  }, [isOpen]);

  function handleSubmit(e) {
    e.preventDefault();
    const val = inputRef.current?.value?.trim();
    if (!val) return;
    inputRef.current.value = '';
    ask(val);
  }

  function handleDismissAction(action) {
    // No-op — just removes the card visually. We don't need to call the API.
  }

  function handleFollowUp(text) {
    ask(text);
  }

  function handleClose() {
    stopStreaming();
    clearMessages();
    onClose();
  }

  return (
    <>
      {/* Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/20 z-40 lg:bg-transparent"
          onClick={handleClose}
        />
      )}

      {/* Panel */}
      <div
        className={`fixed top-0 right-0 h-full z-50 bg-white shadow-2xl border-l border-gray-200 flex flex-col transition-transform duration-300 ease-out ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        } w-full sm:w-[420px] lg:w-[400px]`}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <span className="text-lg">🧠</span>
            <h2 className="text-sm font-semibold text-gray-900">Ask Restaurant</h2>
          </div>
          <div className="flex items-center gap-2">
            {messages.length > 0 && (
              <button
                onClick={() => { clearMessages(); }}
                className="text-xs text-gray-400 hover:text-gray-600"
              >
                Clear
              </button>
            )}
            <button
              onClick={handleClose}
              className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Messages */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
          {messages.length === 0 && (
            <div className="flex flex-col items-center justify-center h-full text-center text-gray-400">
              <span className="text-4xl mb-3">🧠</span>
              <p className="text-sm">Ask anything about your restaurant</p>
              <p className="text-xs mt-1">Revenue, top sellers, reviews, trends...</p>
            </div>
          )}

          {messages.map((msg) => (
            <AskMessage
              key={msg.id}
              message={msg}
              onConfirmAction={confirmAction}
              onDismissAction={handleDismissAction}
              onFollowUp={handleFollowUp}
            />
          ))}

          {isStreaming && messages.length > 0 && !messages[messages.length - 1]?.content && !messages[messages.length - 1]?.statuses?.length && (
            <div className="flex items-center gap-1.5 text-xs text-gray-400">
              <span>🧠</span>
              <span className="animate-pulse">Thinking...</span>
            </div>
          )}
        </div>

        {/* Error */}
        {error && (
          <div className="px-4 py-2 text-xs text-red-600 bg-red-50 border-t border-red-100">
            {error}
          </div>
        )}

        {/* Input */}
        <form onSubmit={handleSubmit} className="border-t border-gray-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              placeholder={isStreaming ? 'Thinking...' : 'Ask a follow-up...'}
              disabled={isStreaming}
              className="flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:border-orange-300 focus:bg-white focus:outline-none focus:ring-1 focus:ring-orange-300 disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={isStreaming}
              className="rounded-lg bg-orange-600 px-3 py-2 text-sm font-medium text-white hover:bg-orange-700 disabled:opacity-50 transition-colors"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M13 7l5 5m0 0l-5 5m5-5H6" />
              </svg>
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/components/owner/AskPanel.jsx
git commit -m "feat(client): add AskPanel slide-over chat component"
```

---

### Task 13: AskSpotlight Bar + Mount in OwnerLayout

**Files:**
- Create: `client/src/components/owner/AskSpotlight.jsx`
- Modify: `client/src/layouts/OwnerLayout.jsx`

- [ ] **Step 1: Create the spotlight bar**

```jsx
// client/src/components/owner/AskSpotlight.jsx
/**
 * AskSpotlight — persistent search bar for Ask Your Restaurant.
 * Context-aware placeholder and suggestions based on current page.
 */

import { useState, useRef, useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const PAGE_CONTEXT = {
  '/dashboard': {
    placeholder: 'Ask your restaurant anything...',
    suggestions: ['How was today?', 'Top sellers this week', 'Revenue this month'],
  },
  '/menu': {
    placeholder: 'Ask about your menu...',
    suggestions: ['Which dish should I promote?', 'Underperforming items?', 'Category breakdown'],
  },
  '/orders': {
    placeholder: 'Ask about orders...',
    suggestions: ['Compare today to yesterday', 'Busiest hour?', 'Average order value'],
  },
  '/reviews': {
    placeholder: 'Ask about reviews...',
    suggestions: ['What are customers complaining about?', 'Average rating trend?', 'Best reviewed dish?'],
  },
  '/analytics': {
    placeholder: 'Dig deeper...',
    suggestions: ['Why did revenue drop?', 'Forecast next week', 'Top customers'],
  },
};

const DEFAULT_CONTEXT = {
  placeholder: 'Ask your restaurant anything...',
  suggestions: ['Top sellers this week', 'Revenue today', 'Any bad reviews?'],
};

export default function AskSpotlight({ onAsk }) {
  const [focused, setFocused] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const inputRef = useRef(null);
  const wrapperRef = useRef(null);
  const location = useLocation();

  // Find matching page context
  const pageKey = Object.keys(PAGE_CONTEXT).find((k) => location.pathname.startsWith(k));
  const ctx = PAGE_CONTEXT[pageKey] || DEFAULT_CONTEXT;

  // Close dropdown on outside click
  useEffect(() => {
    function handleClick(e) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setFocused(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  function handleSubmit(e) {
    e.preventDefault();
    if (!inputValue.trim()) return;
    onAsk(inputValue.trim());
    setInputValue('');
    setFocused(false);
  }

  function handleSuggestion(text) {
    onAsk(text);
    setInputValue('');
    setFocused(false);
  }

  // Filter suggestions by input
  const filtered = inputValue.trim()
    ? ctx.suggestions.filter((s) => s.toLowerCase().includes(inputValue.toLowerCase()))
    : ctx.suggestions;

  return (
    <div ref={wrapperRef} className="relative mx-4 mt-3 mb-1">
      <form onSubmit={handleSubmit}>
        <div className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2.5 shadow-sm focus-within:border-orange-300 focus-within:ring-1 focus-within:ring-orange-300 transition-all">
          <span className="text-base">🧠</span>
          <input
            ref={inputRef}
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onFocus={() => setFocused(true)}
            placeholder={ctx.placeholder}
            className="flex-1 bg-transparent text-sm text-gray-900 placeholder-gray-400 focus:outline-none"
          />
          {inputValue && (
            <button
              type="submit"
              className="rounded-lg bg-orange-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-orange-700 transition-colors"
            >
              Ask
            </button>
          )}
        </div>
      </form>

      {/* Suggestion dropdown */}
      {focused && filtered.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 rounded-xl border border-gray-200 bg-white py-1 shadow-lg">
          {filtered.map((text, i) => (
            <button
              key={i}
              onClick={() => handleSuggestion(text)}
              className="w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-orange-50 transition-colors"
            >
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Mount AskSpotlight + AskPanel in OwnerLayout**

In `client/src/layouts/OwnerLayout.jsx`, add imports at the top (after existing imports around line 13):

```javascript
import AskSpotlight from '../components/owner/AskSpotlight.jsx';
import AskPanel from '../components/owner/AskPanel.jsx';
import { hasPlanFeature } from '../config/plans.js';
```

Note: `hasPlanFeature` is already imported on line 12, so just add the two component imports.

Inside the `OwnerLayout` function (after `const [restaurant, setRestaurant] = useState(null);` on line 103), add state for the ask panel:

```javascript
  const [askOpen, setAskOpen] = useState(false);
  const [askInitialQuestion, setAskInitialQuestion] = useState('');
```

Add the ask handler function (after the `refetchRestaurant` callback):

```javascript
  const handleAsk = useCallback((question) => {
    setAskInitialQuestion(question);
    setAskOpen(true);
  }, []);
```

Inside the JSX, after `<PushNotificationPrompt />` (line 173), add the spotlight bar and panel:

```jsx
            {restaurant && hasPlanFeature(restaurant, 'brainAsk') && (
              <>
                <AskSpotlight onAsk={handleAsk} />
                <AskPanel
                  restaurantId={restaurant._id}
                  isOpen={askOpen}
                  onClose={() => { setAskOpen(false); setAskInitialQuestion(''); }}
                  initialQuestion={askInitialQuestion}
                />
              </>
            )}
```

- [ ] **Step 3: Commit**

```bash
git add client/src/components/owner/AskSpotlight.jsx client/src/layouts/OwnerLayout.jsx
git commit -m "feat(client): add AskSpotlight bar and mount Ask UI in OwnerLayout"
```

---

### Task 14: Smoke Test

**Files:** None created. This task verifies the full integration.

- [ ] **Step 1: Verify Python imports chain**

Run:
```bash
cd sling-agentic-module && python -c "
from src.prompts.ask_prompts import CLASSIFIER_BODY, build_classifier_system, SYNTHESIS_SYSTEM, SUPERVISOR_SYSTEM, CLARIFICATION_RESPONSE
from src.tools.owner_tools import OWNER_ALL_TOOLS
from src.orchestrator.ask_classifier import classify_question
from src.orchestrator.ask import ask_tier1, INTENT_PIPELINES
from src.agent.ask_graph import ask_tier2, ALL_LC_TOOLS
from src.routes.ask import router
_ = build_classifier_system(today_iso='2000-01-01', timezone='UTC')
print('Prompts: OK')
print(f'Tools: {len(OWNER_ALL_TOOLS)}')
print(f'Pipelines: {len(INTENT_PIPELINES)}')
print(f'LC Tools: {len(ALL_LC_TOOLS)}')
print(f'Route: /brain/ask')
print('All imports OK')
"
```
Expected:
```
Prompts: OK
Tools: 10
Pipelines: 7
LC Tools: 10
Route: /brain/ask
All imports OK
```

Tier 1 defines seven entries in `INTENT_PIPELINES`; intents outside that set (and not `unknown`) escalate to Tier 2. The classifier body is `CLASSIFIER_BODY` plus `build_classifier_system(...)`, not a single `CLASSIFIER_SYSTEM` template.

- [ ] **Step 2: Verify Node.js server starts**

Run:
```bash
cd server && node -e "
import('./src/routes/brain.routes.js').then(m => {
  console.log('brain.routes.js: OK');
});
import('./src/controllers/brain.controller.js').then(m => {
  console.log('brain.controller.js: OK');
  console.log('exports:', Object.keys(m).join(', '));
});
import('./src/routes/brain.internal.routes.js').then(m => {
  console.log('brain.internal.routes.js: OK');
});
import('./src/services/brainClient.js').then(m => {
  console.log('brainClient.js: OK');
  console.log('has confirmAction:', typeof m.brain.confirmAction === 'function');
});
"
```
Expected:
```
brain.routes.js: OK
brain.controller.js: OK
exports: askOwner, confirmAskAction, getPulse
brain.internal.routes.js: OK
brainClient.js: OK
has confirmAction: true
```

The HTTP handler is `confirmAskAction` in `brain.controller.js`; `brainClient.brain.confirmAction` is the proxy method to the Python service.

- [ ] **Step 3: Verify client build**

Run:
```bash
cd client && npx vite build 2>&1 | tail -5
```
Expected: Build completes without errors.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "chore: smoke test pass — Ask Your Restaurant integration verified"
```

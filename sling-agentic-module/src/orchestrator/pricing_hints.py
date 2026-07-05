"""Dynamic Pricing Hints — identifies slow periods and suggests pricing strategies."""
from datetime import datetime, timedelta

from src.orchestrator.tz_util import get_business_tz


async def generate_pricing_hints(restaurant_id: str, mongo_db, anthropic_client) -> list[dict]:
    orders_col = mongo_db["orders"]
    since = datetime.utcnow() - timedelta(days=30)
    tz = await get_business_tz(mongo_db, restaurant_id)

    hourly_pipeline = [
        {
            "$match": {
                "restaurantId": restaurant_id,
                "createdAt": {"$gte": since},
                "status": {"$in": ["served", "delivered"]},
                "internal.isInternal": {"$ne": True},
            }
        },
        {"$group": {"_id": {"$hour": {"date": "$createdAt", "timezone": tz}}, "count": {"$sum": 1}, "revenue": {"$sum": "$total"}}},
        {"$sort": {"_id": 1}},
    ]
    hourly = await orders_col.aggregate(hourly_pipeline).to_list(length=24)

    if not hourly:
        return []

    avg_count = sum(h["count"] for h in hourly) / len(hourly) if hourly else 0
    slow_hours = [h for h in hourly if h["count"] < avg_count * 0.5]

    top_items_pipeline = [
        {"$match": {"restaurantId": restaurant_id, "createdAt": {"$gte": since}, "internal.isInternal": {"$ne": True}}},
        {"$unwind": "$items"},
        {"$group": {"_id": "$items.name", "qty": {"$sum": "$items.quantity"}, "revenue": {"$sum": {"$multiply": ["$items.price", "$items.quantity"]}}}},
        {"$sort": {"qty": -1}},
        {"$limit": 5},
    ]
    top_items = await orders_col.aggregate(top_items_pipeline).to_list(length=5)

    prompt = (
        f"Slow hours: {slow_hours}\n"
        f"Top items: {top_items}\n"
        f'Suggest 2-3 dynamic pricing or happy hour ideas.\n'
        f'Return JSON: [{{"hint": "...", "rationale": "...", "suggestedAction": "..."}}]'
    )
    response = anthropic_client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=400,
        messages=[{"role": "user", "content": prompt}],
    )
    import json, re
    text = response.content[0].text
    match = re.search(r"\[.*\]", text, re.DOTALL)
    return json.loads(match.group(0)) if match else []

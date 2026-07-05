"""Peak Hour Prep Alerts — predicts peak periods and prep suggestions."""
from datetime import datetime, timedelta

from src.orchestrator.tz_util import get_business_tz


async def generate_peak_alerts(restaurant_id: str, mongo_db, anthropic_client) -> dict:
    orders_col = mongo_db["orders"]
    since = datetime.utcnow() - timedelta(days=14)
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
        {"$group": {"_id": {"$hour": {"date": "$createdAt", "timezone": tz}}, "count": {"$sum": 1}}},
        {"$sort": {"count": -1}},
    ]
    hourly = await orders_col.aggregate(hourly_pipeline).to_list(length=24)

    if not hourly:
        return {"peakHour": None, "prepSuggestions": []}

    peak = hourly[0]
    top_items_pipeline = [
        {"$match": {"restaurantId": restaurant_id, "createdAt": {"$gte": since}, "internal.isInternal": {"$ne": True}}},
        {"$unwind": "$items"},
        {"$group": {"_id": "$items.name", "qty": {"$sum": "$items.quantity"}}},
        {"$sort": {"qty": -1}},
        {"$limit": 5},
    ]
    top_items = await orders_col.aggregate(top_items_pipeline).to_list(length=5)
    item_names = [i["_id"] for i in top_items]

    prompt = (
        f"Peak hour is {peak['_id']}:00 with ~{peak['count']} orders over 14 days.\n"
        f"Top items: {', '.join(item_names)}\n"
        f'Give 3-4 prep suggestions. Return JSON: {{"peakHour": N, "expectedOrders": N, "prepSuggestions": ["..."]}}'
    )
    response = anthropic_client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=300,
        messages=[{"role": "user", "content": prompt}],
    )
    import json, re
    text = response.content[0].text
    match = re.search(r"\{.*\}", text, re.DOTALL)
    return json.loads(match.group(0)) if match else {"peakHour": peak["_id"], "expectedOrders": peak["count"], "prepSuggestions": []}

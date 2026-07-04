"""Menu Insights orchestrator — analyzes order data to generate actionable insight cards."""
from datetime import datetime, timedelta


async def generate_menu_insights(restaurant_id: str, mongo_db, anthropic_client) -> list[dict]:
    orders_col = mongo_db["orders"]
    since = datetime.utcnow() - timedelta(days=30)

    pipeline = [
        {
            "$match": {
                "restaurantId": restaurant_id,
                "createdAt": {"$gte": since},
                "status": {"$in": ["served", "delivered"]},
                "internal.isInternal": {"$ne": True},
            }
        },
        {"$unwind": "$items"},
        {"$group": {"_id": {"id": "$items.menuItemId", "name": "$items.name"}, "qty": {"$sum": "$items.quantity"}, "revenue": {"$sum": {"$multiply": ["$items.price", "$items.quantity"]}}}},
        {"$sort": {"qty": -1}},
        {"$limit": 15},
    ]
    item_stats = await orders_col.aggregate(pipeline).to_list(length=15)

    if not item_stats:
        return [{"title": "Not enough data", "body": "Need at least a week of orders for insights."}]

    prompt = (
        f"Analyze this QSR menu data and produce 3-5 actionable insight cards.\n"
        f"Top items: {item_stats}\n"
        f"Return JSON array: [{{\"title\": \"...\", \"body\": \"...\"}}]"
    )
    response = anthropic_client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=600,
        messages=[{"role": "user", "content": prompt}],
    )
    import json
    text = response.content[0].text
    return json.loads(text) if text.startswith("[") else []

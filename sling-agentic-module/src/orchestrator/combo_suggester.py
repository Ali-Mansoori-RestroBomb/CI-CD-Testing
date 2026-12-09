"""Combo Suggester — uses co-occurrence data to recommend combo meal ideas."""
from datetime import datetime, timedelta


async def suggest_combos(restaurant_id: str, mongo_db, anthropic_client) -> list[dict]:
    orders_col = mongo_db["orders"]
    since = datetime.utcnow() - timedelta(days=14)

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
        {"$group": {"_id": "$_id", "itemNames": {"$push": "$items.name"}}},
        {"$match": {"itemNames.1": {"$exists": True}}},
        {"$limit": 100},
    ]
    co_orders = await orders_col.aggregate(pipeline).to_list(length=100)

    if len(co_orders) < 5:
        return []

    pairs = [" + ".join(o["itemNames"]) for o in co_orders[:50]]
    prompt = (
        f"Based on frequently ordered-together items, suggest 2-3 combo meals.\n"
        f"Orders: {'; '.join(pairs)}\n"
        f'Return JSON: [{{"name": "...", "items": ["..."], "suggestedPrice": N, "rationale": "..."}}]'
    )
    response = anthropic_client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=500,
        messages=[{"role": "user", "content": prompt}],
    )
    import json, re
    text = response.content[0].text
    match = re.search(r"\[.*\]", text, re.DOTALL)
    return json.loads(match.group(0)) if match else []

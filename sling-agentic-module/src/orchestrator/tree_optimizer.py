"""Decision Tree Optimizer — analyzes tree analytics to suggest simplifications."""
from datetime import datetime, timedelta


async def analyze_tree(restaurant_id: str, mongo_db, anthropic_client) -> dict:
    events_col = mongo_db["treeanalyticsevents"]
    since = datetime.utcnow() - timedelta(days=30)

    stats_pipeline = [
        {"$match": {"restaurantId": restaurant_id, "timestamp": {"$gte": since}}},
        {"$group": {"_id": {"nodeId": "$nodeId", "optionLabel": "$optionLabel"}, "count": {"$sum": 1}}},
        {"$sort": {"count": -1}},
    ]
    node_stats = await events_col.aggregate(stats_pipeline).to_list(length=50)

    if len(node_stats) < 10:
        return {"nodeStats": node_stats, "suggestions": []}

    restaurants_col = mongo_db["restaurants"]
    restaurant = await restaurants_col.find_one({"_id": restaurant_id}, {"settings.orderingFlow": 1})
    tree = (restaurant or {}).get("settings", {}).get("orderingFlow", {}).get("decisionTree", [])

    prompt = (
        f"Decision tree analytics: {node_stats[:20]}\n"
        f"Tree structure: {[{'id': n.get('id'), 'question': n.get('question')} for n in tree]}\n"
        f'Identify dropout points and suggest simplifications.\n'
        f'Return JSON: [{{"suggestion": "...", "nodeId": "...", "impact": "..."}}]'
    )
    response = anthropic_client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=400,
        messages=[{"role": "user", "content": prompt}],
    )
    import json, re
    text = response.content[0].text
    match = re.search(r"\[.*\]", text, re.DOTALL)
    return {"nodeStats": node_stats, "suggestions": json.loads(match.group(0)) if match else []}

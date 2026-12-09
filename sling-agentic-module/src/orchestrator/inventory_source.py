"""Which inventory collections an outlet reads — legacy or v2 (Slice 8a S12).
Deleted with the legacy branch in Slice 8b."""
from src.orchestrator.tz_util import _rid

LEGACY = {"ingredients": "ingredients", "stocklogs": "stocklogs", "recipes": "recipes", "dailystocks": "dailystocks",
          "stock": "currentStock", "par": "minimumStock", "cost": "costPerUnit"}
V2 = {"ingredients": "ingredients_v2", "stocklogs": "stocklogs_v2", "recipes": "recipes_v2", "dailystocks": "dailystocks_v2",
      "stock": "stock", "par": "par", "cost": "cost"}


async def is_inventory_v2(db, restaurant_id) -> bool:
    r = await db["restaurants"].find_one({"_id": _rid(restaurant_id)}, {"flags.inventoryV2": 1})
    return bool(((r or {}).get("flags") or {}).get("inventoryV2") is True)


async def inventory_source(db, restaurant_id) -> dict:
    return V2 if await is_inventory_v2(db, restaurant_id) else LEGACY

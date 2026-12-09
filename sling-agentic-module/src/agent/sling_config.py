"""Owner-configurable Sling agent identity (name/gender) from restaurant settings."""

from bson import ObjectId

from src.config.database import get_mongo_client

DEFAULT_NAME = "Sling"
DEFAULT_GENDER = "female"


def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client is not None else None


async def get_assistant_config(restaurant_id: str) -> dict:
    """Owner-configurable agent identity from restaurants.settings.assistant."""
    name, gender = DEFAULT_NAME, DEFAULT_GENDER
    db = _get_db()
    if db is not None:
        try:
            doc = await db["restaurants"].find_one(
                {"_id": ObjectId(restaurant_id)}, {"settings.assistant": 1}
            )
            a = ((doc or {}).get("settings") or {}).get("assistant") or {}
            n = str(a.get("name") or "").strip()
            g = str(a.get("gender") or "").strip().lower()
            if n:
                name = n
            if g in ("male", "female"):
                gender = g
        except Exception:
            pass
    return {"name": name, "gender": gender}

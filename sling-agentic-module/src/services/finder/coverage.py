"""City coverage check + waitlist insert."""
from datetime import datetime
from motor.motor_asyncio import AsyncIOMotorClient

from src.services.finder.pii_crypto import encrypt_pii

# Mumbai Metropolitan Region bounding box (south, north, west, east).
# Covers Mumbai city + Thane + Vasai/Virar + Mira-Bhayander. Users in any
# of these geolocate as "mumbai" for v0; we can split into separate
# city facets later if regional dynamics start to matter.
MUMBAI_BBOX = (18.85, 19.55, 72.75, 73.15)
LIVE_CITIES = {"mumbai"}


def detect_city_from_geo(lat: float, lng: float) -> str:
    lat_min, lat_max, lng_min, lng_max = MUMBAI_BBOX
    if lat_min <= lat <= lat_max and lng_min <= lng <= lng_max:
        return "mumbai"
    return "unknown"


def normalise_city_hint(hint: str) -> str:
    return hint.strip().lower()


def coverage_response(city: str) -> dict:
    is_live = city in LIVE_CITIES
    if is_live:
        msg = "Restrobomb Finder is live in Mumbai. Let's eat."
    elif city == "unknown":
        msg = "Coming soon — we couldn't pin your city. We're live in Mumbai; request us elsewhere."
    else:
        msg = f"Coming soon to {city.title()} — request your invite."
    return {"city": city, "isLive": is_live, "message": msg}


_client_singleton: AsyncIOMotorClient | None = None


def _db():
    global _client_singleton
    if _client_singleton is None:
        from src.config.settings import settings

        kwargs = {"serverSelectionTimeoutMS": 5000}
        if getattr(settings, "mongodb_tls_skip_verify", False):
            kwargs["tlsAllowInvalidCertificates"] = True
        _client_singleton = AsyncIOMotorClient(settings.mongodb_uri, **kwargs)
    return _client_singleton.get_default_database()


async def _insert_waitlist(payload: dict) -> int:
    db = _db()
    await db.finderwaitlists.insert_one({**payload, "createdAt": datetime.utcnow()})
    count = await db.finderwaitlists.count_documents({"city": payload["city"]})
    return count


async def add_to_waitlist(
    city: str,
    device_id: str,
    phone: str | None,
    email: str | None,
    source_query: str | None,
) -> int:
    return await _insert_waitlist({
        "city": city.lower(),
        "deviceId": device_id,
        "phone": encrypt_pii(phone),
        "email": encrypt_pii(email),
        # sourceQuery left plaintext deliberately: it's intent text (lower
        # sensitivity), not directly identifying. deviceId is stored so a DPDP
        # erasure request can target this doc.
        "sourceQuery": source_query,
    })

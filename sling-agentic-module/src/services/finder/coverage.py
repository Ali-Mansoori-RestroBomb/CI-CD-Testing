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


async def add_to_waitlist(
    city: str | None,
    device_id: str,
    phone: str | None,
    email: str | None,
    source_query: str | None,
    lat: float | None = None,
    lng: float | None = None,
) -> int:
    """Upsert ONE waitlist row per device — a re-submit UPDATES the same row
    rather than inserting a duplicate (killed the '961…' x4 spam). Phone/email
    are validated upstream (WaitlistRequest) and encrypted at rest here.
    sourceQuery stays plaintext (intent text, lower sensitivity); deviceId is
    stored so a DPDP erasure can target this doc."""
    db = _db()
    now = datetime.utcnow()
    await db.finderwaitlists.update_one(
        {"deviceId": device_id},
        {
            "$set": {
                "city": ((city or "").lower() or None),
                "phone": encrypt_pii(phone),
                "email": encrypt_pii(email),
                "sourceQuery": source_query,
                "lat": lat,
                "lng": lng,
                "updatedAt": now,
            },
            "$setOnInsert": {"deviceId": device_id, "createdAt": now},
        },
        upsert=True,
    )
    # cosmetic position — total distinct signups (one row per device now).
    return await db.finderwaitlists.count_documents({})

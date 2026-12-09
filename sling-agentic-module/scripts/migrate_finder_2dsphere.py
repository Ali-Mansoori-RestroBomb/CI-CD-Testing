"""One-time: ensure a 2dsphere index on finderrestaurants.geo so $near gives
true nearest-first retrieval. Idempotent — safe to run repeatedly."""
import asyncio

async def ensure_geo_index(db) -> None:
    # geo is GeoJSON {type:'Point', coordinates:[lng,lat]} -> 2dsphere
    await db.finderrestaurants.create_index([("geo", "2dsphere")], name="geo_2dsphere", background=True)

async def _main():
    from src.services.finder.coverage import _db
    await ensure_geo_index(_db())
    print("geo_2dsphere ensured")

if __name__ == "__main__":
    asyncio.run(_main())

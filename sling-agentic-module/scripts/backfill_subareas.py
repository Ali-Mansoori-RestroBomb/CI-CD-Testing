"""Backfill `subArea` from a locality gazetteer (geo radius + name match).

The schema, the area filter (matches area OR subArea), and resolve_location's
known_areas vocabulary all support sub-areas — but ingestion never populated
the field, so neighbourhood-level queries ("dessert in mahavir nagar") hit
no_match even when the catalog is full of those places. This walks the
gazetteer and stamps subArea on docs that (a) sit inside the locality's
geo radius AND belong to the parent area, or (b) carry the locality in their
name. No-clobber: docs with an existing subArea are never touched.

Usage:
  python -m scripts.backfill_subareas --dry-run     # counts only
  python -m scripts.backfill_subareas --apply
Add localities to GAZETTEER as new areas get scraped; re-runs are idempotent.
The brain caches known_areas per-process — restart it after applying.
"""
import argparse
import asyncio
import os
import re

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

# subArea → (lat, lng, radius_m, parent-area regex). Radii sized to the locality
# (these are walkable pockets, not whole suburbs).
GAZETTEER = {
    # Kandivali
    "Mahavir Nagar":  (19.2105, 72.8425, 700,  r"kandivali"),
    "Thakur Village": (19.2092, 72.8743, 900,  r"kandivali"),
    "Charkop":        (19.2152, 72.8270, 1000, r"kandivali"),
    # Borivali — localities currently buried under "Borivali West"
    "IC Colony":      (19.2463, 72.8512, 700,  r"borivali"),
    "Eksar":          (19.2330, 72.8425, 700,  r"borivali"),
    "Shimpoli":       (19.2240, 72.8492, 700,  r"borivali"),
    "LIC Colony":     (19.2419, 72.8513, 600,  r"borivali|lic colony"),
}

EARTH_RADIUS_M = 6_378_137.0


async def run(apply: bool):
    uri = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")
    if not uri:
        print("ERROR MONGODB_URI not set")
        return
    db = AsyncIOMotorClient(uri, tlsCAFile=certifi.where()).get_default_database()

    for sub, (lat, lng, radius_m, parent_rx) in GAZETTEER.items():
        base = {
            "status": "active",
            "area": {"$regex": parent_rx, "$options": "i"},
            # no-clobber: only fill missing/empty subArea
            "$or": [{"subArea": None}, {"subArea": ""}, {"subArea": {"$exists": False}}],
        }
        geo_q = {**base, "geo": {"$geoWithin": {
            "$centerSphere": [[lng, lat], radius_m / EARTH_RADIUS_M]}}}
        name_q = {**base, "name": {"$regex": re.escape(sub), "$options": "i"}}

        n_geo = await db.finderrestaurants.count_documents(geo_q)
        n_name = await db.finderrestaurants.count_documents(name_q)
        print(f"{sub}: geo-radius matches={n_geo}  name matches={n_name}")

        if apply:
            r1 = await db.finderrestaurants.update_many(geo_q, {"$set": {"subArea": sub}})
            r2 = await db.finderrestaurants.update_many(name_q, {"$set": {"subArea": sub}})
            print(f"  → set subArea on {r1.modified_count + r2.modified_count} docs")

    if not apply:
        print("\n(dry run — re-run with --apply to write; restart the brain after)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--apply", action="store_true")
    g.add_argument("--dry-run", action="store_true", default=True)
    args = ap.parse_args()
    asyncio.run(run(apply=args.apply))

"""Batch runner for the cost-free tagging pass. Reads active finderrestaurants,
derives tags, and writes ONLY attributes.derived (never the v7 LLM fields).
Dry-run by default; --apply to write. Idempotent + resumable (re-deriving is
cheap and deterministic). No LLM, no scrape."""
import argparse, asyncio, os, sys
from datetime import datetime, timezone

sys.path.insert(0, os.getcwd())
from src.ingest.derive_tags import derive_tags  # noqa: E402


def build_derived_update(doc: dict, now_iso: str) -> dict:
    """Pure: the no-clobber Mongo update for one doc. Sets ONLY
    attributes.derived (a dotted key, so sibling attributes.* are untouched)."""
    derived = derive_tags(doc)
    derived["at"] = now_iso
    return {"$set": {"attributes.derived": derived}}


async def run(apply: bool, area_regex: str | None, limit: int):
    import motor.motor_asyncio as mm
    uri = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")
    if not uri:
        print("ERROR MONGODB_URI not set"); return
    db = mm.AsyncIOMotorClient(uri).get_default_database()
    C = db.finderrestaurants
    q = {"status": "active", "sources.google": {"$exists": True}}
    if area_regex:
        q["area"] = {"$regex": area_regex, "$options": "i"}
    now_iso = datetime.now(timezone.utc).isoformat()
    n = applied = with_dish = with_diet = 0
    cursor = C.find(q, {"name": 1, "cuisines": 1, "sources.google.reviews": 1,
                        "sources.google.attributes": 1, "attributes": 1})
    if limit:
        cursor = cursor.limit(limit)
    async for doc in cursor:
        n += 1
        upd = build_derived_update(doc, now_iso)
        d = upd["$set"]["attributes.derived"]
        if d["must_try_dish"]:
            with_dish += 1
        if d["dietary_nuance"]:
            with_diet += 1
        if apply:
            await C.update_one({"_id": doc["_id"]}, upd, upsert=False)
            applied += 1
    print(f"{'APPLIED' if apply else 'DRY-RUN'}: scanned={n} with_must_try={with_dish} "
          f"with_dietary={with_diet} written={applied}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="write (default: dry-run)")
    ap.add_argument("--area-regex", default=None)
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    asyncio.run(run(a.apply, a.area_regex, a.limit))


if __name__ == "__main__":
    main()

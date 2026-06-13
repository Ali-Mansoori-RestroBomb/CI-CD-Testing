"""Targeted vibe-gap filler. Re-enriches ONLY docs that are actually missing
ambience AND have enough review signal — the precise 'wherever needed' set,
not the 20k schema-redo (which over-burns cost). Reuses enrich_pending's
process_one (rules-vs-LLM gating + attach), so it's idempotent and safe.

  # dry-run 10 in the belts:
  ENRICH_PROVIDER=openai python -m scripts.enrich_fill_vibe --area-regex 'Bandra|Andheri' --min-reviews 4 --limit 10 --dry-run
  # real run, launch belts:
  ENRICH_PROVIDER=openai python -m scripts.enrich_fill_vibe --area-regex '<belts>' --min-reviews 4 --limit 5000 --concurrency 8
  # citywide:
  ENRICH_PROVIDER=openai python -m scripts.enrich_fill_vibe --min-reviews 15 --limit 12000 --concurrency 8
"""
import argparse
import asyncio
import logging

from dotenv import load_dotenv

load_dotenv(".env")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("enrich_fill_vibe")


async def run(args):
    from src.services.finder.locations import _db
    from scripts.enrich_pending import process_one

    db = _db()
    await db.command("ping")

    # Target: docs missing ambience that have NOT yet been attempted by the
    # current high-quality provider (gpt-4o-mini). Querying on ambience alone
    # loops forever — ~60% of enriched docs legitimately have no ambience
    # (food-only reviews), so they'd re-match endlessly. Gating on
    # "source != gpt-4o-mini" means each doc is attempted by gpt at most ONCE;
    # the attach bumps source to gpt-4o-mini-v1 so it drains and never re-charges.
    query: dict = {
        "status": "active",
        "city": "mumbai",
        "sources.google.reviewCount": {"$gte": args.min_reviews},
        "$and": [
            {"$or": [
                {"attributes.ambience": {"$exists": False}},
                {"attributes.ambience": []},
            ]},
            {"$or": [
                {"attributes.enrichment.source": {"$exists": False}},
                {"attributes.enrichment.source": {"$not": {"$regex": "gpt-4o-mini", "$options": "i"}}},
            ]},
        ],
    }
    if args.area_regex:
        query["area"] = {"$regex": args.area_regex, "$options": "i"}

    pending = await db.finderrestaurants.count_documents(query)
    log.info("missing-ambience docs matching query: %d (processing up to %d)",
             pending, args.limit)
    if pending == 0:
        log.info("nothing to do")
        return

    docs = await db.finderrestaurants.find(query).limit(args.limit).to_list(length=None)
    sem = asyncio.Semaphore(max(1, args.concurrency))
    done = {"ok": 0, "fail": 0}

    async def _wrap(doc):
        async with sem:
            try:
                ok = await process_one(db, doc, args.dry_run)
                done["ok" if ok else "fail"] += 1
            except Exception as e:
                done["fail"] += 1
                log.warning("fail %s: %s", doc.get("finderSlug"), str(e)[:120])
            n = done["ok"] + done["fail"]
            if n % 50 == 0:
                log.info("progress %d/%d (ok=%d fail=%d)", n, len(docs), done["ok"], done["fail"])

    await asyncio.gather(*[_wrap(d) for d in docs])
    log.info("DONE: %d processed (ok=%d fail=%d)%s",
             len(docs), done["ok"], done["fail"], " [DRY-RUN, no writes]" if args.dry_run else "")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--area-regex", default=None)
    p.add_argument("--min-reviews", type=int, default=4)
    p.add_argument("--limit", type=int, default=5000)
    p.add_argument("--concurrency", type=int, default=8)
    p.add_argument("--dry-run", action="store_true")
    args = p.parse_args()
    asyncio.run(run(args))


if __name__ == "__main__":
    main()

"""Derive a per-head rupee estimate (perHeadInr) for every FinderRestaurant.

The catalog has only a 3-bucket priceBand and NO perHeadInr, so budget filtering is a
no-op (every doc passes the 'perHeadInr <= X OR null' clause). This fills perHeadInr from
the best available signal:
  1. Google priceRange ('₹200–400' -> 300 midpoint; '₹2,000+' -> 2000; '₹₹₹' -> band) — precise-ish
  2. else the existing priceBand bucket (value/mid/premium) — a coarse estimate
…and writes `perHeadInrSource` so the engine/UI knows the confidence. priceBand is
recomputed from the number so the two stay consistent. Deterministic, no API.

Usage:
  python -m scripts.derive_price            # DRY RUN — prints the distribution, writes nothing
  python -m scripts.derive_price --apply    # write perHeadInr / priceBand / perHeadInrSource
"""
import argparse
import asyncio
import re
import sys

_BAND_TO_PER = {"value": 250, "mid": 600, "premium": 1200}
_SYM_TO_PER = {1: 250, 2: 600, 3: 1200, 4: 2000}


def _band_for(per: int) -> str:
    return "value" if per < 400 else ("premium" if per > 1000 else "mid")


def derive(doc) -> tuple[int, str, str]:
    """(perHeadInr, priceBand, source) for one doc."""
    g = (doc.get("sources") or {}).get("google") or {}
    pr = (g.get("priceRange") or "").strip()
    per, src = None, None
    if pr:
        nums = [int(x.replace(",", "")) for x in re.findall(r"[\d,]+", pr)
                if x.replace(",", "").isdigit()]
        if len(nums) >= 2:
            per, src = (nums[0] + nums[1]) // 2, "google_range"
        elif len(nums) == 1:
            per, src = nums[0], "google_single"
        else:                                   # symbol-only '₹₹₹'
            per, src = _SYM_TO_PER.get(pr.count("₹"), 600), "google_symbol"
    if per is None:
        per, src = _BAND_TO_PER.get(doc.get("priceBand"), 600), "band_estimate"
    per = max(50, min(per, 5000))               # sanity clamp
    return per, _band_for(per), src


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="write changes (default: dry run)")
    ap.add_argument("--batch", type=int, default=1000)
    args = ap.parse_args()

    from src.services.finder.coverage import _db
    c = _db().finderrestaurants
    total = await c.count_documents({})
    by_src, band_flips, ops, done = {}, 0, [], 0
    from pymongo import UpdateOne

    async for d in c.find({}, {"sources.google.priceRange": 1, "priceBand": 1}):
        per, band, src = derive(d)
        by_src[src] = by_src.get(src, 0) + 1
        if band != d.get("priceBand"):
            band_flips += 1
        if args.apply:
            ops.append(UpdateOne({"_id": d["_id"]},
                                 {"$set": {"perHeadInr": per, "priceBand": band,
                                           "perHeadInrSource": src}}))
            if len(ops) >= args.batch:
                await c.bulk_write(ops, ordered=False); done += len(ops); ops = []
                print(f"  …{done:,} written", file=sys.stderr)
    if args.apply and ops:
        await c.bulk_write(ops, ordered=False); done += len(ops)

    print(f"TOTAL {total:,}  | {'APPLIED' if args.apply else 'DRY RUN'}")
    for s, n in sorted(by_src.items(), key=lambda x: -x[1]):
        print(f"  perHeadInr from {s:16} {n:,} ({100*n/total:.0f}%)")
    precise = total - by_src.get("band_estimate", 0)
    print(f"  -> precise (Google): {precise:,} ({100*precise/total:.0f}%)  "
          f"| estimated (band): {by_src.get('band_estimate', 0):,}")
    print(f"  priceBand recomputed/changed on {band_flips:,} docs")
    if args.apply:
        print(f"  WROTE {done:,} docs")


if __name__ == "__main__":
    asyncio.run(main())

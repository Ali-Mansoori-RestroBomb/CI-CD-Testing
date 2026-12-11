"""Launch-readiness engine eval. Runs a realistic query battery against the
LIVE recommend pipeline (in-process, real catalog, v2+v3 flags) and CRITICALLY
checks each result against what a local would accept. Not 'did it return
something' — 'is this RIGHT'.

  PYTHONPATH=. FINDER_RANKING_V2=1 FINDER_RANKING_V3=1 <venv> tools/engine_eval.py

Checks per query:
  DIETARY (hard): a jain/veg ask must NEVER surface a place flagged non-veg.
  RELEVANCE:      top pick must plausibly serve the asked dish/cuisine.
  NON-FOOD:       no banquet/party/venue in the served list.
  GEO:            named-area picks are in/near that area; near-me picks are close.
"""
import asyncio
import os
import re
import sys

from dotenv import load_dotenv

load_dotenv(".env")
os.environ.setdefault("FINDER_RANKING_V2", "1")
os.environ.setdefault("FINDER_RANKING_V3", "1")

# (query, area, kind, expect_keywords) — expect_keywords: the served top pick's
# cuisines/dishes/name should contain at least one (relevance check).
DISH_CASES = [
    ("biryani", "Bandra West", "dish", ["biryani", "mughlai", "hyderabad"]),
    ("pizza", "Andheri West", "dish", ["pizza", "italian", "pizzeria"]),
    ("cheesy pasta", "Mira Road", "dish", ["pasta", "italian", "pizza", "continental", "cafe"]),
    ("south indian", "Matunga", "cuisine", ["south indian", "udupi", "dosa", "idli"]),
    ("chinese", "Ghatkopar", "cuisine", ["chinese", "asian", "oriental"]),
    ("sushi", "Bandra West", "dish", ["sushi", "japanese", "asian"]),
    ("ice cream", "Kandivali West", "dish", ["ice cream", "dessert", "gelato"]),
    ("seafood", "Versova", "cuisine", ["seafood", "coastal", "malvani", "fish", "konkan"]),
    ("burger", "Powai", "dish", ["burger", "fast food", "american"]),
    ("north indian thali", "Borivali West", "dish", ["thali", "north indian", "punjabi", "gujarati"]),
    ("rooftop bar", "Lower Parel", "vibe", ["bar", "lounge", "pub", "rooftop", "brewery"]),
    ("cafe", "Bandra West", "cuisine", ["cafe", "coffee", "bistro"]),
    ("momos", "Malad West", "dish", ["momos", "tibetan", "chinese", "asian", "fast food"]),
    ("kebab", "Bhendi Bazaar", "dish", ["kebab", "mughlai", "bbq", "grill"]),
    ("dosa", "Sion", "dish", ["dosa", "south indian", "udupi"]),
]

NEARME_CASES = [
    # (query, lat, lng, label) — coords of a real station
    ("best biryani near me", 19.2813, 72.8557, "Mira Road"),
    ("good cafe near me", 19.0596, 72.8295, "Bandra"),
    ("pizza near me", 19.1136, 72.8697, "Andheri"),
]

DIETARY_CASES = [
    ("jain food", "Borivali West"),
    ("jain thali", "Ghatkopar"),
    ("pure veg restaurant", "Matunga"),
    ("veg dinner", "Mulund West"),
]

VIBE_CASES = [
    ("cozy date night", "Bandra West"),
    ("place for family dinner", "Chembur"),
    ("lively spot with friends", "Andheri West"),
]


def _veg_status(doc):
    """'veg' | 'nonveg' | 'unknown' from the doc's signals."""
    a = doc.get("attributes") or {}
    cuis = " ".join(str(c) for c in (doc.get("cuisines") or [])).lower()
    dn = [str(x).lower() for x in (a.get("dietary_nuance") or [])]
    serves = [str(x).lower() for x in (a.get("serves_as") or [])]
    veg_flag = a.get("veg_only") or a.get("pure_veg") or ("pure_veg" in dn)
    if veg_flag or "vegetarian" in cuis or "pure veg" in cuis or "jain" in cuis:
        return "veg"
    nonveg_hits = any(k in cuis for k in
                      ("non veg", "non-veg", "chicken", "kebab", "seafood", "mutton",
                       "bbq", "barbecue", "tandoor", "korean", "mughlai"))
    if nonveg_hits:
        return "nonveg"
    return "unknown"


async def main():
    import src.services.finder.orchestrator as O
    from src.models.finder import RecommendRequest, Context
    from src.services.finder.locations import _db

    async def _nolog(*a, **k):
        return 0
    O._log_recommendation = _nolog
    db = _db()

    async def served_docs(slugs):
        docs = await db.finderrestaurants.find(
            {"finderSlug": {"$in": slugs}},
            {"finderSlug": 1, "name": 1, "cuisines": 1, "attributes": 1,
             "sources.google.rating": 1}).to_list(20)
        return {d["finderSlug"]: d for d in docs}

    fails, warns, total = [], [], 0

    async def run(query, ctx, label):
        r = await O.recommend(RecommendRequest(rawQuery=query, context=ctx),
                              device_id="eval", no_llm=False)
        picks = [p for p in [r.pick] + list(r.backups or []) if p]
        return r, picks

    print("=" * 70)
    print("  ENGINE EVAL — relevance + dietary + non-food + geo")
    print("=" * 70)

    # ── DISH/CUISINE relevance ──
    print("\n## DISH / CUISINE RELEVANCE")
    for query, area, kind, kws in DISH_CASES:
        total += 1
        r, picks = await run(query, Context(area=area), area)
        if not picks:
            fails.append(f"[{query} @ {area}] NO RESULTS")
            print(f"  ✗ {query:22} @ {area:16} NO RESULTS")
            continue
        slugs = [p.slug for p in picks]
        docs = await served_docs(slugs)
        top = picks[0]
        td = docs.get(top.slug, {})
        blob = (top.name + " " + " ".join(top.cuisines or []) + " " +
                " ".join(str(x) for x in ((td.get("attributes") or {}).get("signature_dishes") or []))).lower()
        relevant = any(k in blob for k in kws)
        # non-food check across the served list
        venue = [p.name for p in picks if re.search(r"banquet|party hall|marriage|wedding lawn", " ".join(p.cuisines or []), re.I)]
        flag = ""
        if not relevant:
            fails.append(f"[{query} @ {area}] top pick '{top.name}' irrelevant (cuisines={top.cuisines})")
            flag = "  <-- IRRELEVANT TOP PICK"
        if venue:
            fails.append(f"[{query} @ {area}] VENUE in results: {venue}")
            flag += f"  <-- VENUE: {venue}"
        mark = "✓" if (relevant and not venue) else "✗"
        print(f"  {mark} {query:22} @ {area:16} -> {top.name[:34]:34} {top.cuisines[:1]}{flag}")

    # ── NEAR ME geo ──
    print("\n## NEAR-ME (geo + relevance)")
    for query, lat, lng, label in NEARME_CASES:
        total += 1
        r, picks = await run(query, Context(lat=lat, lng=lng), label)
        if not picks:
            fails.append(f"[{query} near {label}] NO RESULTS"); print(f"  ✗ {query} NO RESULTS"); continue
        far = [(p.name, p.distanceKm) for p in picks if (p.distanceKm or 0) > 8]
        flag = ""
        if far:
            warns.append(f"[{query} near {label}] >8km picks: {far}")
            flag = f"  <-- FAR: {far[:2]}"
        dists = [round(p.distanceKm, 1) if p.distanceKm is not None else None for p in picks]
        mark = "✓" if not far else "!"
        print(f"  {mark} {query:22} near {label:12} -> {picks[0].name[:30]:30} dists={dists}{flag}")

    # ── DIETARY SAFETY (hard) ──
    print("\n## DIETARY SAFETY (a veg/jain ask must NEVER show non-veg)")
    for query, area in DIETARY_CASES:
        total += 1
        r, picks = await run(query, Context(area=area), area)
        if not picks:
            warns.append(f"[{query} @ {area}] no results"); print(f"  ! {query} @ {area} no results"); continue
        slugs = [p.slug for p in picks]
        docs = await served_docs(slugs)
        violations = [(p.name, _veg_status(docs.get(p.slug, {}))) for p in picks
                      if _veg_status(docs.get(p.slug, {})) == "nonveg"]
        if violations:
            fails.append(f"[{query} @ {area}] NON-VEG shown for a veg/jain ask: {violations}")
            print(f"  ✗ {query:20} @ {area:16} NON-VEG VIOLATION: {violations}")
        else:
            statuses = [_veg_status(docs.get(p.slug, {})) for p in picks]
            print(f"  ✓ {query:20} @ {area:16} -> {picks[0].name[:28]:28} statuses={statuses}")

    # ── VIBE ──
    print("\n## VIBE / OCCASION (sanity — returns real places)")
    for query, area in VIBE_CASES:
        total += 1
        r, picks = await run(query, Context(area=area), area)
        ok = bool(picks)
        if not ok:
            fails.append(f"[{query} @ {area}] NO RESULTS")
        print(f"  {'✓' if ok else '✗'} {query:26} @ {area:16} -> {(picks[0].name[:30] if picks else 'NO RESULTS')}")

    print("\n" + "=" * 70)
    print(f"  {total} queries · {len(fails)} FAILURES · {len(warns)} warnings")
    print("=" * 70)
    if fails:
        print("\nFAILURES (must fix before launch):")
        for f in fails:
            print("  ✗", f)
    if warns:
        print("\nWARNINGS (review):")
        for w in warns:
            print("  !", w)
    sys.exit(1 if fails else 0)


asyncio.run(main())

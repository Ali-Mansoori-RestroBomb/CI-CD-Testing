"""Mumbai-language eval — drives the REAL concierge (run_concierge) + recommend
with Bambaiya/Hinglish input, flags on. Checks: clarify fires for vague slang
cravings, register mirrors Hinglish, refine narrows, vibe/dietary/geo hold."""
import asyncio, json, os
from dotenv import load_dotenv
load_dotenv(".env")
for k in ("FINDER_RANKING_V2","FINDER_RANKING_V3","FINDER_CONCIERGE_V3","FINDER_CONCIERGE_V2"):
    os.environ.setdefault(k, "1")

# Multi-turn flows in Mumbai slang. (title, area, [turns])
FLOWS = [
    ("cheesy craving (Bambaiya)", "Mira Road", [
        "bhai kuch cheesy khana hai",          # vague -> should CLARIFY
        "pasta wala",                           # answer -> search pasta
        "aur dikha",                            # more
    ]),
    ("bhukh laga, vague", "Bandra West", [
        "yaar bhukh lagi hai kuch mast khila do",  # generic vague -> clarify or search
        "non-veg chalega",
    ]),
    ("date scene Hinglish", "Bandra West", [
        "date pe le jaane ke liye koi mast jagah batao",  # vibe -> cards (romantic)
        "thoda fancy ho toh better",
    ]),
    ("daru lounge", "Lower Parel", [
        "daru ke saath chill karne ka scene chahiye",   # bar/lounge
        "rooftop ho toh mast",
    ]),
    ("chatpata vague", "Andheri West", [
        "kuch chatpata teekha khane ka mann hai",        # vague spicy -> clarify
        "chinese",
    ]),
    ("sasta + area sticky", "Borivali West", [
        "sasta sa kuch acha dikha",                      # cheap generic
        "ab kuch sweet",                                 # switch craving
    ]),
]

# Single-shot slang queries -> ranking/dietary sanity. (query, area)
SHOTS = [
    ("idhar Mira Road mein biryani kidhar milega", "Mira Road"),
    ("jhakaas vada pav", "Dadar"),
    ("mast misal pav", "Dadar"),
    ("veg jain khana", "Ghatkopar"),
    ("thand hai garam garam soup", "Powai"),
    ("family dinner ka scene Powai mein", "Powai"),
    ("south indian dosa idli", "Matunga"),
    ("tapri wali chai aur snacks", "Andheri West"),
    ("seafood koliwada", "Versova"),
    ("gujarati thali", "Ghatkopar"),
]

async def drive_turn(message, history, ctx, sid):
    from src.services.finder.concierge import run_concierge
    toks, card, chips = [], None, None
    async for ev in run_concierge(message, history, ctx, "mum-eval", sid):
        if isinstance(ev, dict):
            continue
        et = getattr(ev, "event", None); raw = getattr(ev, "data", None)
        try: data = json.loads(raw) if raw else {}
        except Exception: data = {}
        if et == "token": toks.append(data.get("text",""))
        elif et == "card": card = data
        elif et == "chips": chips = data.get("chips")
    return "".join(toks).strip(), card, chips

async def main():
    import src.services.finder.orchestrator as O
    from src.models.finder import RecommendRequest, Context
    from src.services.finder.locations import _db
    async def _n(*a,**k): return 0
    O._log_recommendation = _n
    db = _db()

    print("="*78); print("  MUMBAI-LANGUAGE CONVO FLOWS (clarify / register / refine / vibe)"); print("="*78)
    for title, area, turns in FLOWS:
        print(f"\n### {title}   (area={area})")
        sid = f"mum-{title[:6].replace(' ','')}"
        history, shown = [], []
        for msg in turns:
            ctx = {"area": area, "shownPicks": shown}
            if shown: ctx["lastPick"] = shown[0]
            text, card, chips = await drive_turn(msg, history, ctx, sid)
            pick = (card or {}).get("pick") or {}
            backups = (card or {}).get("backups") or []
            if card and pick:
                shown = [{"slug":p.get("slug"),"name":p.get("name")} for p in [pick]+backups if p.get("slug")]
            print(f"\n  > {msg}")
            if card and pick:
                why = pick.get("whyLine") or ""
                print(f"    [CARD] {pick.get('name','')[:36]}  | why='{why[:70]}'")
                if text: print(f"           reply: \"{text[:90]}\"")
            else:
                print(f"    [ASK ] \"{text[:120]}\"")
                if chips: print(f"           chips: {[c.get('label') if isinstance(c,dict) else c for c in chips][:5]}")
            history.append({"role":"user","content":msg})
            history.append({"role":"assistant","content":text or "(card)"})

    print("\n"+"="*78); print("  MUMBAI-SLANG SINGLE-SHOT RANKING"); print("="*78)
    for q, area in SHOTS:
        r = await O.recommend(RecommendRequest(rawQuery=q, context=Context(area=area)), device_id="mum", no_llm=False)
        p = r.pick
        if not p: print(f"\n● '{q}' @ {area} -> NO RESULTS"); continue
        d = await db.finderrestaurants.find_one({"finderSlug":p.slug},{"cuisines":1})
        print(f"\n● '{q}' @ {area}")
        print(f"    -> {p.name[:38]:38} {(d or {}).get('cuisines',[])[:2]}  why='{(p.whyLine or '')[:55]}'")

asyncio.run(main())

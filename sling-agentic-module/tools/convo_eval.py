"""Multi-turn conversation eval — drives run_concierge in-process with the REAL
LLM, threading sessionId + shownPicks across turns exactly like the PWA. Prints
each turn's act (card vs text) + the pick, so we can judge whether the chat
actually refines, carries context, and grounds answers.

  PYTHONPATH=. FINDER_RANKING_V2=1 FINDER_RANKING_V3=1 FINDER_CONCIERGE_V3=1 \
    <venv> tools/convo_eval.py
"""
import asyncio
import json
import os

from dotenv import load_dotenv

print('1')

load_dotenv(".env")
for k in ("FINDER_RANKING_V2", "FINDER_RANKING_V3", "FINDER_CONCIERGE_V3", "FINDER_CONCIERGE_V2"):
    os.environ.setdefault(k, "1")

# Each flow is a list of user turns; the harness threads context between them.
FLOWS = [
    ("refine chain (English)", "Bandra West", [
        "biryani in bandra",
        "something cheaper",
        "a different one",
        "what's good at the 1st place?",
    ]),
    ("craving switch (the screenshot bug)", "Mira Road", [
        "I want something cheesy",
        "no I want pasta instead",
        "show me more options",
    ]),
    ("Hinglish chain", "Borivali West", [
        "sasta khana dikha",
        "aur options dikhao",
        "2nd wala kaisa hai?",
    ]),
    ("pick Q&A grounding", "Andheri West", [
        "best pizza in andheri",
        "is it good for a family?",
        "why this one?",
    ]),
    ("area sticky (no re-ask)", "Powai", [
        "good cafe in powai",
        "actually something for date night",
    ]),
]


async def drive_turn(message, history, ctx, session_id):
    from src.services.finder.concierge import run_concierge
    tokens, card = [], None
    async for ev in run_concierge(message, history, ctx, "convo-eval", session_id):
        if isinstance(ev, dict):
            continue  # internal sentinels (__v3_done__ etc.)
        et = getattr(ev, "event", None)
        raw = getattr(ev, "data", None)
        try:
            data = json.loads(raw) if raw else {}
        except (ValueError, TypeError):
            data = {}
        if et == "token":
            tokens.append(data.get("text", ""))
        elif et == "card":
            card = data
    return "".join(tokens).strip(), card


async def main():
    import src.services.finder.orchestrator as O

    async def _nl(*a, **k):
        return 0
    O._log_recommendation = _nl

    for title, area, turns in FLOWS:
        print("\n" + "=" * 70)
        print(f"  FLOW: {title}   (area={area})")
        print("=" * 70)
        sid = f"convo-{title[:6].replace(' ', '')}"
        history = []
        shown = []
        for msg in turns:
            ctx = {"area": area, "shownPicks": shown}
            if shown:
                ctx["lastPick"] = shown[0]
            text, card = await drive_turn(msg, history, ctx, sid)
            pick = (card or {}).get("pick") or {}
            backups = (card or {}).get("backups") or []
            if card and pick:
                shown = [{"slug": p.get("slug"), "name": p.get("name")}
                         for p in [pick] + backups if p.get("slug")]
            kind = "CARD" if (card and pick) else "TEXT"
            print(f"\n  > {msg}")
            if kind == "CARD":
                names = [p.get("name", "")[:24] for p in [pick] + backups][:4]
                print(f"    [{kind}] pick={pick.get('name','')[:34]}  rail={names}")
                if text:
                    print(f"           \"{text[:120]}\"")
            else:
                print(f"    [{kind}] \"{text[:160]}\"")
            history.append({"role": "user", "content": msg})
            history.append({"role": "assistant", "content": text or "(card shown)"})


asyncio.run(main())

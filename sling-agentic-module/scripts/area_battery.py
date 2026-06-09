"""Track A area-correctness battery — chosen area must be HELD on every card,
across bare-area entry, band-walk, and the concierge flow. Brain on :8099."""
import json, urllib.request

REC = "http://127.0.0.1:8099/finder/recommend"
CON = "http://127.0.0.1:8099/finder/concierge"


def rec(q, ctx=None):
    body = json.dumps({"rawQuery": q, "context": ctx or {}}).encode()
    r = urllib.request.Request(REC, data=body, method="POST",
        headers={"Content-Type": "application/json", "x-finder-device-id": "ab"})
    with urllib.request.urlopen(r, timeout=60) as resp:
        d = json.loads(resp.read())
    p = d.get("pick") or {}
    return p.get("name"), (p.get("area") or "")


def con(message, history, ctx, sid):
    body = json.dumps({"message": message, "history": history, "context": ctx, "sessionId": sid}).encode()
    r = urllib.request.Request(CON, data=body, method="POST",
        headers={"Content-Type": "application/json", "x-finder-device-id": "ab"})
    toks, pick, area, tl, ev = [], None, None, None, None
    with urllib.request.urlopen(r, timeout=90) as resp:
        for raw in resp:
            line = raw.decode("utf-8", "ignore").rstrip("\n")
            if line.startswith("event:"): ev = line[6:].strip()
            elif line.startswith("data:"):
                try: o = json.loads(line[5:].strip())
                except: o = None
                if ev == "token" and o and o.get("text"): toks.append(o["text"])
                if ev == "card" and o:
                    p = o.get("pick") or {}; pick = p.get("name"); area = p.get("area"); tl = o.get("tierLabel")
    return " ".join(toks), pick, area, tl


AREAS = ["marine lines", "chembur", "bandra", "andheri", "colaba", "lower parel",
         "matunga", "ghatkopar", "powai", "khar", "juhu", "fort"]
print("=" * 80)
print("1) BARE AREA via /recommend — pick MUST be in that area")
ok = 0
for a in AREAS:
    name, area = rec(a)                       # bare area only, no dish/'in'
    hit = a.split()[0].lower() in (area or "").lower()
    ok += hit
    print(f"   {a:14} -> {str(name)[:26]:26} @{str(area)[:16]:16} {'✓' if hit else '⛔ WRONG AREA'}")
print(f"   bare-area correctness: {ok}/{len(AREAS)}")

print("\n2) AREA HELD across band-walk (area X, then 'more' x2 — area must NOT drift)")
for a in ["chembur", "marine lines"]:
    sid = "ab_bw_" + a[:4]
    _, p0, ar0, _ = con(f"cafe in {a}", [], {}, sid)
    H = [{"role": "user", "content": f"cafe in {a}"}, {"role": "assistant", "content": "x"}]
    _, p1, ar1, tl1 = con("show me more options", H, {}, sid)
    _, p2, ar2, tl2 = con("show me more options", H, {}, sid)
    held = all(a.split()[0].lower() in (x or "").lower() for x in [ar0, ar1, ar2])
    print(f"   {a:14}: {str(ar0)[:12]:12} -> {str(ar1)[:12]:12} -> {str(ar2)[:12]:12}  {'✓ held' if held else '⛔ DRIFTED'}")

print("\n3) CONCIERGE area-chip flow (bare 'Bandra' answer must set the area)")
sid = "ab_chip"
t1, _, _, _ = con("where should I eat?", [], {}, sid)
H = [{"role": "user", "content": "where should I eat?"}, {"role": "assistant", "content": t1}]
t2, _, _, _ = con("Marine Lines", H, {}, sid)               # tap a bare area
H += [{"role": "user", "content": "Marine Lines"}, {"role": "assistant", "content": t2}]
t3, p3, ar3, _ = con("quick bite", H, {}, sid)               # vibe answer (was looping)
print(f"   after 'Marine Lines' bot asked: {t2[:60]!r}")
print(f"   'quick bite' -> pick={p3!r} @{ar3!r}  ({'✓ Marine Lines + no loop' if (ar3 and 'marine' in ar3.lower()) else '⚠ '+str(ar3)})")

print("\n4) BROAD-CITY + coords -> proximity (Mira Rd 19.28,72.87 + 'in mumbai')")
n, a = rec("good food in mumbai", {"lat": 19.28, "lng": 72.87})
print(f"   'good food in mumbai' + Mira coords -> {str(n)[:26]:26} @{a}  ({'✓ near' if ('mira' in a.lower() or 'bhayandar' in a.lower() or 'dahisar' in a.lower() or 'borivali' in a.lower()) else '⚠ '+a})")

print("\n5) quick-bite no-loop (surprise->vibe->answer should NOT re-ask vibe)")
sid = "ab_qb"
t1, _, _, _ = con("surprise me with a great spot in mumbai", [], {"lat": 19.28, "lng": 72.87}, sid)
H = [{"role": "user", "content": "surprise me"}, {"role": "assistant", "content": t1}]
t2, p2, a2, _ = con("quick bite", H, {"lat": 19.28, "lng": 72.87}, sid)
re_asked = "vibe" in t2.lower() or "craving" in t2.lower()
print(f"   turn2 'quick bite' -> {'⛔ RE-ASKED vibe' if re_asked and not p2 else ('✓ answered: '+str(p2)+' @'+str(a2))}")
print("=" * 80)

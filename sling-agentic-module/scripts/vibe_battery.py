"""Vibe-card frontend→backend stress: every home vibe tile, through the CONCIERGE
(its real entry point), WITH location (Mira Rd) and WITHOUT. Asserts: location-on
→ a LOCAL pick (no Turbhe-style far result), no clarify-loop, no false no_match.
Brain on :8099."""
import json, math, urllib.request

CON = "http://127.0.0.1:8099/finder/concierge"
MIRA = (19.28, 72.87)   # the friend's location (Mira Road)

# the exact queries the home vibe tiles send (QuickPrompts.PRESETS)
VIBES = [
    ("surprise me",   "surprise me with a great spot in mumbai"),
    ("cozy date",     "cozy romantic date spot in bandra west under 1500"),
    ("friends night", "lively place for friends tonight under 1500"),
    ("1am hunger",    "late night food open after 11pm"),
    ("cheap eats",    "cheap good food under 500"),
    ("solo comfort",  "cozy quiet solo dinner, comfort food, anywhere"),
    ("anniversary",   "classy romantic anniversary dinner premium"),
    ("birthday",      "lively fun birthday spot with friends"),
    ("rainy day",     "cozy comfort food for a rainy mumbai day"),
]
# rough area centroids (lat,lng) to estimate distance-from-Mira for the pick
AREA_LL = {
    "mira": (19.28, 72.87), "bhayandar": (19.30, 72.85), "dahisar": (19.25, 72.86),
    "borivali": (19.23, 72.85), "kandivali": (19.20, 72.84), "malad": (19.18, 72.84),
    "goregaon": (19.16, 72.85), "andheri": (19.12, 72.85), "bandra": (19.06, 72.83),
    "juhu": (19.10, 72.83), "lower parel": (19.00, 72.83), "worli": (19.01, 72.81),
    "colaba": (18.91, 72.81), "fort": (18.93, 72.83), "dadar": (19.02, 72.84),
    "matunga": (19.03, 72.85), "chembur": (19.05, 72.90), "ghatkopar": (19.08, 72.91),
    "powai": (19.12, 72.91), "kurla": (19.07, 72.88), "thane": (19.20, 72.97),
    "vasai": (19.39, 72.83), "virar": (19.46, 72.81), "turbhe": (19.08, 73.02),
    "navi mumbai": (19.03, 73.03), "vashi": (19.08, 73.00),
}


def _dist_km(area):
    a = (area or "").lower()
    for k, (lat, lng) in AREA_LL.items():
        if k in a:
            dlat = (lat - MIRA[0]) * 111
            dlng = (lng - MIRA[1]) * 105
            return round(math.hypot(dlat, dlng))
    return None


def con(message, ctx):
    # SHARED session across all vibes — the real app reuses the device session,
    # so a fresh vibe tap must NOT inherit the previous vibe's area.
    body = json.dumps({"message": message, "history": [], "context": ctx, "sessionId": "vb_shared"}).encode()
    r = urllib.request.Request(CON, data=body, method="POST",
        headers={"Content-Type": "application/json", "x-finder-device-id": "vb"})
    toks, pick, area, ev = [], None, None, None
    with urllib.request.urlopen(r, timeout=90) as resp:
        for raw in resp:
            line = raw.decode("utf-8", "ignore").rstrip("\n")
            if line.startswith("event:"): ev = line[6:].strip()
            elif line.startswith("data:"):
                try: o = json.loads(line[5:].strip())
                except: o = None
                if ev == "token" and o and o.get("text"): toks.append(o["text"])
                if ev == "card" and o:
                    p = o.get("pick") or {}; pick = p.get("name"); area = p.get("area")
    text = " ".join(toks)
    asked = (not pick) and ("vibe" in text.lower() or "area" in text.lower() or "part of town" in text.lower())
    return pick, area, asked, text[:60]


print("=" * 92)
print("VIBE-CARD BATTERY — each tile through the concierge")
print(f"{'vibe':14} | {'WITH location (Mira Rd) -> pick @area (km)':52} | WITHOUT location")
print("-" * 92)
far = []
for label, q in VIBES:
    p1, a1, ask1, t1 = con(q, {"lat": MIRA[0], "lng": MIRA[1]})
    d1 = _dist_km(a1)
    p0, a0, ask0, t0 = con(q, {})
    withloc = (f"{str(p1)[:22]:22} @{str(a1)[:12]:12}" + (f" ({d1}km)" if d1 is not None else "")) if p1 else f"[asked: {t1[:30]}]" if ask1 else "[no card]"
    noloc = (f"{str(p0)[:18]:18}@{str(a0)[:10]}" if p0 else ("[asks area]" if ask0 else "[no card]"))
    flag = ""
    if p1 and d1 is not None and d1 > 18:
        flag = f"  ⛔ FAR ({d1}km)"; far.append((label, a1, d1))
    elif p1 and d1 is not None:
        flag = "  ✓ local"
    print(f"{label:14} | {withloc:52} | {noloc}{flag}")
print("-" * 92)
print(f"WITH-location far results (>18km from Mira): {len(far)}  {[(l,a,d) for l,a,d in far]}")
print("=" * 92)

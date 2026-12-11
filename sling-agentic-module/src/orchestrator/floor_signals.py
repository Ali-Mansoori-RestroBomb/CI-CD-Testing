# src/orchestrator/floor_signals.py
"""Floor-signals engine — the brain behind the floor bubble.

Builds the top-N role-gated real-time signals a floor person should see now, from the awareness
engine's live state + profile. Deterministic, Hinglish, restraint-capped. This module holds the
self-contained ambient signals (forgotten_tab / pace / slow_hour); the 4-factor upsell, external
context (rush_prep), and cart-contextual signals arrive in follow-on plans.
"""

from datetime import datetime, timedelta, timezone

import structlog

from src.awareness.live_state import compute_live_state, day_pace
from src.awareness.profile import get_profile
from src.orchestrator.menu_doctor import _get_recipe_costs
from src.orchestrator.upsell_learning import get_coach_metrics, get_upsell_stats
from src.services.external_context import get_external_context
from src.tools.owner_tools import _get_db, _parse_rid

log = structlog.get_logger()

CAP = 3

# Manager is a superset of floor: managers see floor-tagged signals too, but floor
# staff never see manager-only signals. Kept as an explicit map (rather than
# baking hierarchy into callers) so signal builders only ever tag the narrowest
# audience that should own a signal.
_ROLE_VISIBILITY = {
    "manager": {"manager", "floor"},
}


def _pick(variants, seed):
    """Deterministic pick — varied phrasing, but stable per entity (so TTS stays cache-friendly)."""
    h = 0
    for ch in str(seed):
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return variants[h % len(variants)]


def _dur(m):
    """Soft, human time reference instead of a robotic minute count."""
    if m >= 100:
        return "kaafi time se"
    if m >= 60:
        return "ghante bhar se"
    return "kaafi der se"


def _rank_and_cap(signals: list[dict], role: str, cap: int = CAP) -> list[dict]:
    visible_roles = _ROLE_VISIBILITY.get(role, {role})
    keep = [s for s in signals if visible_roles & set(s.get("roles", []))]
    keep.sort(key=lambda s: s.get("urgency", 0), reverse=True)
    out = []
    for s in keep[:cap]:
        s = dict(s)
        s.pop("roles", None)
        out.append(s)
    return out


def _forgotten_tab_signals(live: dict) -> list[dict]:
    out = []
    for a in live.get("alerts", []):
        mins = a.get("minutes", 0)
        kind = a.get("kind", "forgotten_tab")
        # forgotten_tab = a slot venue's abandoned order-slot; stale_session = a seat venue's unclosed table
        sub = "slot venue · open spot" if kind == "forgotten_tab" else "table · possibly unclosed"
        out.append({
            "id": f"forgotten:{kind}:{mins}",
            "type": kind,
            "severity": "warn",
            "roles": ["floor", "manager"],
            "urgency": min(1.0, 0.5 + mins / 60.0),   # older → more urgent
            "message": a.get("message", ""),
            "sub": sub,
            "action": None,
        })
    return out


_PACE = [
    lambda s: f"Arre peak chal raha hai boss — {s} table active! Ek aur haath counter pe laga do, flow banaye rakho.",
    lambda s: f"Bheed aa gayi yaar — {s} spot chalu. Thodi speed pakdo, sab khush rahenge!",
    lambda s: f"Full rush hai abhi — {s} table busy. Tez chalo, momentum mat todo!",
]


def _pace_signals(live: dict) -> list[dict]:
    mode = live.get("mode")
    if mode == "busy":
        spots = live.get("openSpots", 0)
        return [{
            "id": "pace:busy",
            "type": "pace",
            "severity": "momentum",
            "roles": ["manager", "floor"],
            "urgency": 0.6,
            "message": _pick(_PACE, spots)(spots),
            "sub": "ek aur haath counter pe rakho",
            "action": None,
        }]
    return []


_SLOW_HOUR = [
    "Abhi thodi shaanti hai — mauka hai, ek quick offer bhej ke dead time bhar lo!",
    "Arre lull chal raha yaar — ek dead-hour deal nikaalo, tables bhar denge!",
    "Sust chal raha abhi — chalo ek chhota offer chalu karo, thodi hulchul laayein!",
]


def _slow_hour_signals(live: dict) -> list[dict]:
    if live.get("mode") == "slow":
        return [{
            "id": "slow_hour",
            "type": "slow_hour",
            "severity": "warn",
            "roles": ["manager"],
            "urgency": 0.4,
            "message": _pick(_SLOW_HOUR, live.get("hourOrders", 0)),
            "sub": "pace baseline se neeche",
            "action": None,
        }]
    return []


_REENGAGE = [
    lambda who, m: f"Arre {who} {_dur(m)} baithi hai — ek baar jaake pyaar se pooch, meetha ya thanda chalega kya? 🍽️",
    lambda who, m: f"Boss, {who} ko time ho gaya baithe — muskura ke pooch le, kuch aur mangwana hai?",
    lambda who, m: f"{who} pe log aaram se hain {_dur(m)} — mast mauka hai ek dessert ya round offer karne ka!",
    lambda who, m: f"Yaar {who} dekh — {_dur(m)} baithe hain, thodi mehmaan-nawazi karo, kuch aur poochho na!",
]
_REENGAGE_MANY = [
    lambda n, lst: f"Arre {n} table kaafi der se baithi hain (Table {lst}) — ek-ek ko jaake pooch, dessert ya ek aur round offer karo!",
    lambda n, lst: f"Boss, {n} table ko time ho gaya (Table {lst}) — sabko pyaar se check karo, kuch aur mangwana hai kya?",
    lambda n, lst: f"{n} table der se baithi hain (Table {lst}) — thodi mehmaan-nawazi, sabse poochho — meetha ya thanda? 🍽️",
]


def _reengage_signals(live: dict) -> list[dict]:
    """
    Tables sitting a while → a floor upsell moment. ONE card covering ALL such tables (not one
    repetitive card each): names them so the captain can work through the whole floor.
    """
    tables = live.get("reengage", [])
    if not tables:
        return []
    nums = [str(t.get("number")) for t in tables if t.get("number") not in (None, "")]
    oldest = max((t.get("minutes", 0) for t in tables), default=0)
    if len(tables) == 1:
        who = f"Table {nums[0]}" if nums else "Ek table"
        message = _pick(_REENGAGE, nums[0] if nums else oldest)(who, tables[0].get("minutes", 0))
        sub = "service · upsell moment"
    else:
        lst = ", ".join(nums[:6])
        message = _pick(_REENGAGE_MANY, len(tables))(len(tables), lst)
        sub = f"{len(tables)} tables · ek-ek check karo"
    return [{
        "id": f"reengage:{'-'.join(nums) or oldest}",
        "type": "reengage",
        "severity": "warn",
        "roles": ["floor", "manager"],
        "urgency": min(0.92, 0.5 + oldest / 200.0),
        "message": message,
        "sub": sub,
        "action": None,
    }]


_SLOW_DAY = [
    lambda t, p: f"Aaj thoda shaant hai boss — abhi tak {t} order, normal se {p}% kam. Chalo ek offer bhejte hain, jaan daalein!",
    lambda t, p: f"Arre aaj billing dheeli chal rahi — sirf {t} order. Regulars ko ek pyaara sa WhatsApp maar, wapas bula lein!",
    lambda t, p: f"Boss aaj crowd kam hai ({t} order, {p}% neeche) — dead time bharo, ek quick deal nikaalo!",
]


def _slow_day_signals(day: dict | None) -> list[dict]:
    """Aaj ka billing baseline se neeche → nudge to fill the day (offer / regulars)."""
    if not day or not day.get("low"):
        return []
    t, p = day.get("today", 0), day.get("pct", 0)
    return [{
        "id": "slow_day",
        "type": "slow_day",
        "severity": "warn",
        "roles": ["manager"],
        "urgency": 0.5,
        "message": _pick(_SLOW_DAY, t)(t, p),
        "sub": "aaj ka pace neeche",
        "action": None,
    }]


def _rush_prep_signals(external: dict) -> list[dict]:
    fests = (external or {}).get("festival") or []
    weather = (external or {}).get("weather")
    msg = sub = None
    if fests:
        f = fests[0]
        when = "aaj" if f.get("days_away") == 0 else ("kal" if f.get("days_away") == 1 else f"{f.get('days_away')} din mein")
        msg = f"{f['name']} {when} — demand up. {f.get('food', 'festive items')} prep karo."
        sub = "festival · advance prep"
    elif weather and weather.get("condition") == "rain":
        msg = "Baarish aa rahi — chai / coffee / pakora demand badhega. Prep + delivery ready."
        sub = "weather · rain"
    elif weather and weather.get("condition") == "hot":
        msg = "Garmi hai — cold drinks, ice, coffee ready rakho."
        sub = "weather · hot"
    if not msg:
        return []
    return [{
        "id": "rush_prep",
        "type": "rush_prep",
        "severity": "good",
        "roles": ["manager", "floor"],
        "urgency": 0.55,
        "message": msg,
        "sub": sub,
        "action": None,
    }]


async def compute_floor_signals(restaurant_id: str, role: str) -> dict:
    try:
        live = await compute_live_state(restaurant_id)
    except Exception as e:
        log.warning("floor_live_failed", error=str(e))
        return {"signals": []}
    external = {}
    try:
        external = await get_external_context(restaurant_id)
    except Exception as e:
        log.warning("floor_external_failed", error=str(e))
    signals: list[dict] = []
    for builder in (_forgotten_tab_signals, _reengage_signals, _pace_signals, _slow_hour_signals):
        try:
            signals.extend(builder(live))
        except Exception as e:
            log.warning("floor_builder_failed", builder=builder.__name__, error=str(e))
    try:
        day = await day_pace(restaurant_id)
        signals.extend(_slow_day_signals(day))
    except Exception as e:
        log.warning("floor_slow_day_failed", error=str(e))
    try:
        signals.extend(_rush_prep_signals(external))
    except Exception as e:
        log.warning("floor_rush_prep_failed", error=str(e))
    try:
        signals.extend(await _upsell_signals(restaurant_id))
    except Exception as e:
        log.warning("floor_upsell_failed", error=str(e))
    try:
        metrics = await get_coach_metrics(restaurant_id)
        signals.extend(_coach_signals(metrics))
    except Exception as e:
        log.warning("floor_coach_failed", error=str(e))
    return {"signals": _rank_and_cap(signals, role)}


def _score_upsell(candidates: list[dict], stats: dict) -> dict | None:
    if not candidates:
        return None
    max_m = max((c.get("margin", 0) for c in candidates), default=0) or 1
    max_v = max((c.get("velocity", 0) for c in candidates), default=0) or 1
    best, best_score, best_reason = None, -1.0, ""
    for c in candidates:
        margin_n = max(0.0, c.get("margin", 0)) / max_m           # high margin → high
        slow_n = 1 - (c.get("velocity", 0) / max_v)               # low velocity → high (slow-mover)
        rate = stats.get(c.get("id"), {}).get("rate", 0.5)        # converts here (unknown = neutral)
        score = 0.4 * margin_n + 0.35 * slow_n + 0.25 * rate
        if score > best_score:
            reason = ("slow item · margin high" if slow_n > 0.5 and margin_n > 0.5
                      else "high margin" if margin_n > 0.6
                      else "slow mover · move it" if slow_n > 0.6
                      else "yahan chalta hai")
            best, best_score, best_reason = c, score, reason
    return {**best, "score": round(best_score, 3), "reason": best_reason}


async def _upsell_candidates(restaurant_id: str) -> list[dict]:
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    items = await db["menuitems"].find(
        {"restaurantId": rid, "isAvailable": {"$ne": False}}, {"name": 1, "price": 1}).to_list(length=2000)
    try:
        cost_map = await _get_recipe_costs(restaurant_id)
    except Exception:
        cost_map = {}
    since = datetime.now(timezone.utc) - timedelta(days=14)
    vel_rows = await db["orders"].aggregate([
        {"$match": {"restaurantId": rid, "createdAt": {"$gte": since}}},
        {"$unwind": "$items"},
        {"$group": {"_id": "$items.menuItemId", "n": {"$sum": 1}}},
    ]).to_list(length=5000)
    vel = {str(r["_id"]): r["n"] for r in vel_rows if r.get("_id") is not None}
    out = []
    for it in items:
        iid = str(it["_id"])
        price = it.get("price", 0) or 0
        cost = cost_map.get(iid, 0) or 0
        out.append({"id": iid, "name": it.get("name", "?"), "price": price,
                    "margin": max(0.0, price - cost), "velocity": vel.get(iid, 0)})
    return out


async def _upsell_signals(restaurant_id: str) -> list[dict]:
    cands = await _upsell_candidates(restaurant_id)
    if not cands:
        return []
    stats = await get_upsell_stats(restaurant_id)
    best = _score_upsell(cands, stats)
    if not best:
        return []
    return [{
        "id": f"upsell:{best['id']}",
        "type": "upsell",
        "severity": "momentum",
        "roles": ["floor"],
        "urgency": 0.65,
        "message": _pick(_UPSELL_SAY, best["id"])(best["name"], best["reason"]),
        "sub": f"₹{round(best['price'])} · aaj push karo",
        "action": {"label": f"Suggest {best['name']}", "tool": None, "params": {"item_id": best["id"]}},
    }]


_UPSELL_SAY = [
    lambda n, r: f"Arre aaj {n} pe zor laga — {r}. Bik jayega, dekhna! 💰",
    lambda n, r: f"Boss, {n} bech de — {r}. Margin bhi acha milega!",
    lambda n, r: f"{n} zaroor try karwa aaj — {r}. Customer ko bol ke toh dekh!",
]


STREAK_MIN = 5          # celebrate at/above this many upsells today
MISSED_ORDERS_MIN = 5   # this many orders in the last hour with zero upsells = a nudge


_STREAK = [
    lambda h: f"Waah! Aaj {h} upsell ho gaye — kya baat hai team, aise hi chalo! 🔥",
    lambda h: f"Shabaash boss — {h} upsell aaj. Aag laga di, isi tarah! 💪",
    lambda h: f"Zabardast, {h} upsell nikal diye aaj — mast form mein ho!",
]
_MISSED = [
    lambda o: f"Arre yaar, pichhle ghante {o} order gaye aur ek bhi upsell nahi — chalo, agle pe zaroor bolna!",
    lambda o: f"Boss, {o} order ho gaye bina kisi suggestion ke — thoda dhyan do, har order pe ek line bol do!",
    lambda o: f"{o} order nikal gaye ghante mein, upsell zero — koi na, ab se har guest ko ek cheez suggest karo!",
]


def _coach_signals(metrics: dict) -> list[dict]:
    out = []
    hits = metrics.get("hits_today", 0)
    orders_hr = metrics.get("orders_last_hour", 0)
    sugg_hr = metrics.get("suggestions_last_hour", 0)
    if hits >= STREAK_MIN:
        out.append({
            "id": "staff_streak", "type": "staff_streak", "severity": "good", "roles": ["floor"],
            "urgency": 0.3, "message": _pick(_STREAK, hits)(hits),
            "sub": "kal se tez chal rahe ho", "action": None,
        })
    if orders_hr >= MISSED_ORDERS_MIN and sugg_hr == 0:
        out.append({
            "id": "missed_upsell", "type": "missed_upsell", "severity": "warn", "roles": ["floor"],
            "urgency": 0.35, "message": _pick(_MISSED, orders_hr)(orders_hr),
            "sub": "har order pe ek suggestion", "action": None,
        })
    return out

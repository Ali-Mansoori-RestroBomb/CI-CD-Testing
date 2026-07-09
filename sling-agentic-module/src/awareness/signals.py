# src/awareness/signals.py
"""Pure signal computations over fetched Mongo docs (no DB access here — testable in isolation)."""

import statistics
from collections import Counter

# A "session" longer than this is almost certainly one that was never properly closed
# (auto-expired hours/days later), not a real dwell — clip it so the median stays sane.
MAX_DWELL_MIN = 240


def spot_signals(sessions: list[dict], days: int) -> dict:
    dwells = []
    per_table_closed: dict = {}
    for s in sessions:
        started, ended = s.get("startedAt"), s.get("endedAt")
        if started and ended:
            dwells.append(min((ended - started).total_seconds() / 60.0, MAX_DWELL_MIN))
            per_table_closed[s.get("tableId")] = per_table_closed.get(s.get("tableId"), 0) + 1
    median_dwell = round(statistics.median(dwells), 1) if dwells else None
    # recycle rate = avg closed sessions per active table per day
    if per_table_closed and days > 0:
        recycle = round(sum(per_table_closed.values()) / len(per_table_closed) / days, 2)
    else:
        recycle = None
    # concurrency peak = max simultaneously-open sessions (interval sweep over CLOSED sessions)
    events = []
    for s in sessions:
        st, en = s.get("startedAt"), s.get("endedAt")
        if not st or not en:
            continue   # only closed sessions define a bounded concurrency interval
        events.append((st, 1))
        events.append((en, -1))
    events.sort(key=lambda e: (e[0], e[1]))
    cur = peak = 0
    for _, delta in events:
        cur += delta
        peak = max(peak, cur)
    return {"median_dwell_min": median_dwell, "recycle_rate_per_day": recycle,
            "concurrency_peak": peak}


def _order_ts(o: dict):
    return o.get("placedAt") or o.get("createdAt")


def order_signals(orders: list[dict]) -> dict:
    n = len(orders) or 1
    ch = Counter()
    container = Counter()
    hours = [0.0] * 24
    days = set()
    session_counts = Counter()      # orders per session (rounds)
    paid_total = 0                  # orders with a recorded paidAt
    paid_at_order = 0               # of those, paid within 3 min of ordering
    for o in orders:
        src = o.get("source")
        otype = o.get("orderType")
        if src in ("swiggy", "zomato"):
            ch["aggregator"] += 1
        elif otype == "delivery":
            ch["delivery"] += 1
        elif otype == "counter":
            ch["counter"] += 1
        else:
            ch["dine_in"] += 1
        container["table" if o.get("tableId") else "direct"] += 1
        ts = _order_ts(o)
        if ts:
            hours[ts.hour] += 1
            days.add(ts.date())
        sid = o.get("sessionId")
        if sid:
            session_counts[str(sid)] += 1
        paid_at = (o.get("payment") or {}).get("paidAt")
        if paid_at and ts:
            paid_total += 1
            if abs((paid_at - ts).total_seconds()) <= 180:
                paid_at_order += 1
    channelMix = {k: round(ch.get(k, 0) / n, 2) for k in ("dine_in", "counter", "delivery", "aggregator")}
    containerMix = {k: round(container.get(k, 0) / n, 2) for k in ("table", "direct")}
    serviceStyle = {
        "dineIn": channelMix["dine_in"],
        "takeaway": round(channelMix["counter"], 2),
        "delivery": round(channelMix["delivery"] + channelMix["aggregator"], 2),
    }
    ndays = max(1, len(days))
    # busiest first — the top window leads (do NOT re-sort chronologically)
    peak_hours = sorted(range(24), key=lambda h: hours[h], reverse=True)[:2] if any(hours) else []
    peakWindows = [{"start": f"{h:02d}:00", "end": f"{(h+1)%24:02d}:00",
                    "share": round(hours[h] / n, 2)} for h in peak_hours if hours[h] > 0]
    rhythm = {
        "peakWindows": peakWindows,
        "ordersPerDayAvg": round(len(orders) / ndays, 1),
        "hourlyBaseline": [round(h / ndays, 2) for h in hours],
    }
    orders_per_session = (round(sum(session_counts.values()) / len(session_counts), 2)
                          if session_counts else None)
    pay_at_order_ratio = round(paid_at_order / paid_total, 2) if paid_total else None
    return {"channelMix": channelMix, "container": containerMix,
            "serviceStyle": serviceStyle, "rhythm": rhythm,
            "orders_per_session": orders_per_session, "pay_at_order_ratio": pay_at_order_ratio}


def seating_signals(tables: list[dict]) -> dict:
    spot_count = len(tables)
    seating = sum((t.get("capacity") or 4) for t in tables)
    seats_per_spot = round(seating / spot_count, 2) if spot_count else None
    return {"seating_capacity": seating, "spot_count": spot_count, "seats_per_spot": seats_per_spot}

# src/awareness/signals.py
"""Pure signal computations over fetched Mongo docs (no DB access here — testable in isolation)."""

import statistics


def spot_signals(sessions: list[dict], days: int) -> dict:
    dwells = []
    per_table_closed: dict = {}
    for s in sessions:
        started, ended = s.get("startedAt"), s.get("endedAt")
        if started and ended:
            dwells.append((ended - started).total_seconds() / 60.0)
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

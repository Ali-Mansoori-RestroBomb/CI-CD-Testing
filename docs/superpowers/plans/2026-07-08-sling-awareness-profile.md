# Sling Awareness Engine — Plan 1: Operating Profile + Seat-vs-Slot Inference

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A nightly per-restaurant **operating profile** — Sling learns *how each place runs* (seat vs slot, channel mix, service style, rhythm) from its own order data, persisted for every later surface to read.

**Architecture:** Pure computation over fetched Mongo docs (unit-testable, no live DB in tests) + a thin fetch layer. A `POST /brain/awareness/profile/generate` route (nightly Node cron, mirroring the Pulse rail) computes + persists to a Mongo `operating_profiles` collection; `GET /brain/awareness/profile/{rid}` reads it. Deterministic, no LLM, Hinglish summary.

**Tech Stack:** Python 3 / FastAPI (brain) · MongoDB · Node/Express (cron + proxy) · `pytest`, `node --test`.

**Spec:** `docs/superpowers/specs/2026-07-08-sling-awareness-engine-design.md` (this is Plan 1 of the §12 decomposition; `live_state` and the learning loop are Plans 2–3).

## Global Constraints (verbatim from spec + extraction)

- **Deterministic + cheap:** Mongo reads + numpy/plain-Python stats only. **No LLM.** Summary is a Hinglish template.
- **Learning window: 21 days** (`windowDays: 21`).
- **Seat-vs-slot is the flagship** and must be a **pure function** — same features → same class. K-Town & Kebabji must classify `slot`, Sip & Kush `seat`.
- **Stay humble:** insufficient/ambiguous data → `kind: "mixed"`, low confidence. Never guess.
- **Honest gaps (from extraction):** (a) no PWA-vs-staff origin field → profile uses **`channelMix`** (dine_in/counter/delivery/aggregator), not pwa-vs-pos; (b) no seating field on Restaurant → **sum `Table.capacity` (default 4)**; (c) `segment` may be `null` → handle gracefully.
- **No live knowledge graph:** `TenantKnowledgeGraph` is dead scaffold (empty `_build_snapshot`, zero callers). Persist the profile to its own **`operating_profiles`** Mongo collection — that is the single source of truth for now. Do **not** wire into `knowledge_graph.py`.
- **Deferred to a follow-on (not Plan 1):** `daypartModes` (per-daypart seat/slot flip). Note it; don't build it.
- **Collections (confirmed):** `orders`, `tablesessions`, `tables`, `restaurants`.
- **Mirror the Pulse rail:** nightly Node `cron.schedule('0 5 * * *', ...)` → `brain.generateProfile({restaurant_id})` → `POST /brain/awareness/profile/generate`, gated `plan.isActive` + `hasPlanFeature(r,'digest')`.
- **Reuse:** `_get_db`, `_parse_rid` from `src.tools.owner_tools`; the route/register pattern from `routes/pulse.py`; the store pattern from `services/report_cache.py`.

## File Structure
- Create `sling-agentic-module/src/awareness/__init__.py`
- Create `sling-agentic-module/src/awareness/classify.py` — seat-vs-slot classifier (pure).
- Create `sling-agentic-module/src/awareness/signals.py` — pure signal computations over doc lists.
- Create `sling-agentic-module/src/awareness/profile.py` — fetch + `compute_profile` + `save_profile`/`get_profile` (store).
- Create `sling-agentic-module/src/routes/awareness.py` — generate + read routes.
- Modify `sling-agentic-module/src/app.py` — register router.
- Modify `server/src/services/brainClient.js` — `generateProfile` + `awarenessProfile`.
- Modify `server/src/services/cron.service.js` — nightly profile cron.
- Tests: `sling-agentic-module/tests/test_awareness_classify.py`, `test_awareness_signals.py`, `test_awareness_profile.py`, `test_awareness_route.py`.

Test runner (reuse the existing venv): `cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <file> -q`

---

### Task 1: Seat-vs-slot classifier (pure, the flagship)

**Files:** Create `sling-agentic-module/src/awareness/__init__.py` (empty) + `sling-agentic-module/src/awareness/classify.py`; Test `tests/test_awareness_classify.py`.

**Interfaces — Produces:** `classify_spot_semantics(features: dict) -> dict` → `{"kind": "seat"|"slot"|"mixed", "confidence": float, "basis": str}`. Features (any may be `None` → that signal abstains): `median_dwell_min`, `recycle_rate_per_day`, `seats_per_spot`, `takeaway_ratio`, `orders_per_session` (rounds — many → seat), `pay_at_order_ratio` (paid at order time → slot), `concurrency_vs_seating` (open tabs ÷ seats; **>1 = near-proof of slot, weighted ×2**). Signed-contribution vote; multiple signals make it robust to any one being misleading (e.g. default `capacity:4` faking a "seat").

- [ ] **Step 1: Write the failing test**
```python
# tests/test_awareness_classify.py
from src.awareness.classify import classify_spot_semantics

def test_ktown_kebabji_style_is_slot():
    # short dwell, fast recycle, few seats/spot, lots of takeaway, one-and-done, pay now, tabs≈seats
    out = classify_spot_semantics({"median_dwell_min": 9, "recycle_rate_per_day": 6,
                                    "seats_per_spot": 0.6, "takeaway_ratio": 0.7,
                                    "orders_per_session": 1.0, "pay_at_order_ratio": 0.8,
                                    "concurrency_vs_seating": 1.3})
    assert out["kind"] == "slot" and out["confidence"] > 0.5

def test_sipkush_style_is_seat():
    out = classify_spot_semantics({"median_dwell_min": 48, "recycle_rate_per_day": 1.5,
                                    "seats_per_spot": 4.0, "takeaway_ratio": 0.1,
                                    "orders_per_session": 3.2, "pay_at_order_ratio": 0.1,
                                    "concurrency_vs_seating": 0.3})
    assert out["kind"] == "seat" and out["confidence"] > 0.5

def test_concurrency_exceeding_seats_forces_slot():
    # more open tabs than physical seats is near-proof of slot, even with neutral other signals
    out = classify_spot_semantics({"median_dwell_min": 26, "recycle_rate_per_day": 3,
                                    "seats_per_spot": 2.0, "takeaway_ratio": 0.25,
                                    "concurrency_vs_seating": 1.5})
    assert out["kind"] == "slot"

def test_many_rounds_per_session_leans_seat():
    out = classify_spot_semantics({"orders_per_session": 4.0, "median_dwell_min": 40})
    assert out["kind"] in ("seat", "mixed")

def test_ambiguous_is_mixed():
    out = classify_spot_semantics({"median_dwell_min": 26, "recycle_rate_per_day": 3,
                                    "seats_per_spot": 2.0, "takeaway_ratio": 0.25})
    assert out["kind"] == "mixed"

def test_missing_signals_abstain_not_crash():
    out = classify_spot_semantics({"takeaway_ratio": 0.7})   # only one signal present
    assert out["kind"] in ("slot", "mixed") and 0.0 <= out["confidence"] <= 1.0
```

- [ ] **Step 2: Run to verify fail** → FAIL (module missing).

- [ ] **Step 3: Implement**
```python
# src/awareness/classify.py
"""Seat-vs-slot inference — does a 'table/spot' mean a SEAT (diner) or a SLOT (order tab)?

Pure, deterministic weighted vote over behavioural features. +1 = slot signal, -1 = seat signal,
0 = neutral, signal absent (None) = abstain. This is the flagship of the awareness engine.
"""


def _vote(value, slot_if_below, seat_if_above):
    if value is None:
        return None
    if value <= slot_if_below:
        return 1
    if value >= seat_if_above:
        return -1
    return 0


def classify_spot_semantics(features: dict) -> dict:
    dwell = features.get("median_dwell_min")
    recycle = features.get("recycle_rate_per_day")
    sps = features.get("seats_per_spot")
    tr = features.get("takeaway_ratio")
    ops = features.get("orders_per_session")        # rounds per session
    pay = features.get("pay_at_order_ratio")        # paid at order time
    cvs = features.get("concurrency_vs_seating")    # open tabs vs physical seats

    # signed contributions: + = slot, - = seat, 0 = neutral, None = abstain
    c = [
        _vote(dwell, 18, 35),                                                              # short dwell → slot
        None if recycle is None else (1 if recycle >= 4 else -1 if recycle <= 2 else 0),   # high recycle → slot
        None if sps is None else (1 if sps < 1.5 else -1 if sps >= 3 else 0),              # few seats/spot → slot
        None if tr is None else (1 if tr >= 0.4 else -1 if tr <= 0.15 else 0),             # high takeaway → slot
        None if ops is None else (-1 if ops >= 2 else 1 if ops <= 1.2 else 0),             # many rounds → seat
        None if pay is None else (1 if pay >= 0.6 else -1 if pay <= 0.3 else 0),           # pay at order → slot
        # concurrency > seating is near-proof of slot → weight 2; low concurrency is only a weak seat hint
        None if cvs is None else (2 if cvs >= 1.0 else -1 if cvs <= 0.5 else 0),
    ]
    active = [v for v in c if v is not None]
    score = sum(active)
    if score >= 2:
        kind = "slot"
    elif score <= -2:
        kind = "seat"
    else:
        kind = "mixed"
    confidence = round(min(1.0, abs(score) / max(1, len(active))), 2)
    basis = (f"score={score}/{len(active)} — dwell={dwell}m recycle={recycle}/d "
             f"seats/spot={sps} takeaway={tr} rounds={ops} pay@order={pay} tabs/seats={cvs}")
    return {"kind": kind, "confidence": confidence, "basis": basis}
```

- [ ] **Step 4: Run to verify pass** → 4 passed.

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add sling-agentic-module/src/awareness/__init__.py sling-agentic-module/src/awareness/classify.py sling-agentic-module/tests/test_awareness_classify.py
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(awareness): seat-vs-slot classifier (pure, flagship inference)"
```

---

### Task 2: Spot signals from table sessions (pure)

**Files:** Create `sling-agentic-module/src/awareness/signals.py`; Test `tests/test_awareness_signals.py`.

**Interfaces — Produces:** `spot_signals(sessions: list[dict], days: int) -> dict` → `{"median_dwell_min": float|None, "recycle_rate_per_day": float|None, "concurrency_peak": int}`. Each session dict has `startedAt`, `endedAt` (datetime or None), `tableId`.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_awareness_signals.py
from datetime import datetime, timedelta
from src.awareness.signals import spot_signals

def _s(table, start_min, dur_min, day=0):
    base = datetime(2026, 7, 1) + timedelta(days=day)
    st = base + timedelta(minutes=start_min)
    return {"tableId": table, "startedAt": st,
            "endedAt": st + timedelta(minutes=dur_min) if dur_min is not None else None}

def test_spot_signals_dwell_and_recycle():
    # table A reused 3x in one day, ~10 min each → slot-ish
    sessions = [_s("A", 0, 10), _s("A", 20, 10), _s("A", 40, 10), _s("B", 0, 12)]
    out = spot_signals(sessions, days=1)
    assert 9 <= out["median_dwell_min"] <= 12
    assert out["recycle_rate_per_day"] >= 1.5      # A alone did 3/day

def test_open_sessions_ignored_for_dwell():
    sessions = [_s("A", 0, 10), _s("A", 30, None)]   # one still open
    out = spot_signals(sessions, days=1)
    assert out["median_dwell_min"] == 10             # open one excluded

def test_concurrency_peak_counts_overlap():
    # 3 sessions overlapping in the same window
    sessions = [_s("A", 0, 30), _s("B", 5, 30), _s("C", 10, 30), _s("D", 100, 5)]
    out = spot_signals(sessions, days=1)
    assert out["concurrency_peak"] == 3

def test_empty_sessions_none():
    out = spot_signals([], days=21)
    assert out["median_dwell_min"] is None and out["recycle_rate_per_day"] is None
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — in `signals.py`:
```python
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
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(awareness): spot signals — dwell, recycle rate, concurrency (pure)`)

---

### Task 3: Order + table signals (pure)

**Files:** Modify `sling-agentic-module/src/awareness/signals.py`; extend `tests/test_awareness_signals.py`.

**Interfaces — Produces:**
- `order_signals(orders: list[dict]) -> dict` → `{"channelMix": {...}, "container": {...}, "serviceStyle": {...}, "rhythm": {...}, "orders_per_session": float|None, "pay_at_order_ratio": float|None}`. Each order has `orderType`, `tableType`, `source`, `tableId`, `sessionId` (opt), `payment` (opt, with `paidAt`), `createdAt`, `placedAt` (opt), `total`.
- `seating_signals(tables: list[dict]) -> dict` → `{"seating_capacity": int, "spot_count": int, "seats_per_spot": float|None}` (capacity defaults 4 per table).

- [ ] **Step 1: Write the failing test**
```python
# tests/test_awareness_signals.py — append
from src.awareness.signals import order_signals, seating_signals
from datetime import datetime, timedelta

def _o(otype, source="direct", table=True, hour=20, total=200, session=None, paid_gap_min=None):
    o = {"orderType": otype, "source": source, "tableType": "dine_in",
         "tableId": "T1" if table else None, "total": total,
         "createdAt": datetime(2026, 7, 1, hour, 0), "placedAt": None, "sessionId": session}
    if paid_gap_min is not None:
        o["payment"] = {"paidAt": datetime(2026, 7, 1, hour, 0) + timedelta(minutes=paid_gap_min)}
    return o

def test_order_signals_channel_and_service():
    orders = [_o("counter", table=False), _o("counter", table=False),
              _o("dine_in"), _o("delivery", table=False),
              _o("dine_in", source="swiggy", table=False)]
    out = order_signals(orders)
    assert out["channelMix"]["counter"] == 0.4
    assert out["channelMix"]["aggregator"] == 0.2          # swiggy/zomato
    assert 0 < out["serviceStyle"]["dineIn"] <= 1
    assert out["container"]["table"] + out["container"]["direct"] == 1.0

def test_rhythm_peak_and_baseline():
    orders = [_o("dine_in", hour=20) for _ in range(8)] + [_o("dine_in", hour=15) for _ in range(2)]
    out = order_signals(orders)
    assert out["rhythm"]["ordersPerDayAvg"] >= 1
    assert len(out["rhythm"]["hourlyBaseline"]) == 24
    assert out["rhythm"]["peakWindows"] and out["rhythm"]["peakWindows"][0]["start"] == "20:00"

def test_seating_signals():
    tables = [{"capacity": 4}, {"capacity": 2}, {"capacity": None}]   # None → default 4
    out = seating_signals(tables)
    assert out["spot_count"] == 3 and out["seating_capacity"] == 10
    assert round(out["seats_per_spot"], 2) == 3.33

def test_seating_no_tables():
    out = seating_signals([])
    assert out["spot_count"] == 0 and out["seats_per_spot"] is None

def test_orders_per_session():
    orders = [_o("dine_in", session="S1"), _o("dine_in", session="S1"), _o("dine_in", session="S1"),
              _o("dine_in", session="S2"), _o("counter", table=False, session=None)]  # counter: no session
    assert order_signals(orders)["orders_per_session"] == 2.0   # (3 + 1) / 2 sessions

def test_orders_per_session_none_when_no_sessions():
    assert order_signals([_o("counter", table=False, session=None)])["orders_per_session"] is None

def test_pay_at_order_ratio():
    orders = [_o("counter", table=False, paid_gap_min=0),   # paid at order → slot
              _o("counter", table=False, paid_gap_min=1),   # paid at order
              _o("dine_in", paid_gap_min=55)]                # paid 55 min later → seat
    assert order_signals(orders)["pay_at_order_ratio"] == round(2 / 3, 2)

def test_pay_at_order_ratio_none_when_no_payment():
    assert order_signals([_o("dine_in")])["pay_at_order_ratio"] is None
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — append to `signals.py`:
```python
from collections import Counter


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
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(awareness): order + table signals — channel mix, container, service style, rhythm, seating (pure)`)

---

### Task 4: `compute_profile` + store (fetch, assemble, persist)

**Files:** Create `sling-agentic-module/src/awareness/profile.py`; Test `tests/test_awareness_profile.py`.

**Interfaces — Consumes:** `classify_spot_semantics` (T1), `spot_signals`/`order_signals`/`seating_signals` (T2–3). **Produces:**
- `async def compute_profile(restaurant_id: str) -> dict` — fetches 21 d of orders + sessions + tables + the restaurant, runs the pure computes, assembles the profile document (spec §5.1 shape, with `channelMix`), stamps a Hinglish `summary`.
- `async def save_profile(restaurant_id, profile) -> None` / `async def get_profile(restaurant_id) -> dict | None` — Mongo `operating_profiles`, upsert on `restaurantId`.
- Profile shape: `{restaurantId, computedAt, windowDays, segment, channelMix, container, spotSemantics{kind,confidence,medianDwellMinutes,recycleRatePerDay,seatingCapacity,spotCount,seatsPerSpot,basis}, serviceStyle, rhythm, summary}`.

- [ ] **Step 1: Write the failing test** (patch the fetch to inject synthetic docs; assert K-Town→slot, Sip&Kush→seat, and store round-trip)
```python
# tests/test_awareness_profile.py
import asyncio
from datetime import datetime, timedelta
from unittest.mock import patch, AsyncMock, MagicMock
from src.awareness import profile as P

def _sessions(table_count, per_day, dwell, days=21):
    out = []
    for d in range(days):
        base = datetime(2026, 7, 1) + timedelta(days=d)
        for t in range(table_count):
            for k in range(per_day):
                st = base + timedelta(hours=19, minutes=t * 3 + k * dwell)
                out.append({"tableId": f"T{t}", "startedAt": st,
                            "endedAt": st + timedelta(minutes=dwell)})
    return out

def _orders(n, otype, hour=20):
    return [{"orderType": otype, "source": "direct", "tableType": "dine_in",
             "tableId": None if otype == "counter" else "T0", "total": 150,
             "createdAt": datetime(2026, 7, 1) + timedelta(days=i % 21, hours=hour),
             "placedAt": None} for i in range(n)]

def _run(fetch):
    with patch.object(P, "_fetch", new=AsyncMock(return_value=fetch)):
        return asyncio.run(P.compute_profile("69a9a9afd8c7faa0e4f76bf3"))

def test_ktown_profile_classifies_slot():
    fetch = {"orders": _orders(200, "counter"),
             "sessions": _sessions(20, 6, 9),      # 20 spots, 6/day, 9-min → slot
             "tables": [{"capacity": 1}] * 20,     # few seats vs spots
             "restaurant": {"segment": "qsr"}}
    prof = _run(fetch)
    assert prof["spotSemantics"]["kind"] == "slot"
    assert prof["channelMix"]["counter"] == 1.0
    assert prof["windowDays"] == 21 and prof["segment"] == "qsr"
    assert isinstance(prof["summary"], str) and prof["summary"]

def test_sipkush_profile_classifies_seat():
    fetch = {"orders": _orders(120, "dine_in"),
             "sessions": _sessions(12, 1, 48),     # 12 tables, 1/day, 48-min → seat
             "tables": [{"capacity": 4}] * 12,
             "restaurant": {"segment": "cafe"}}
    prof = _run(fetch)
    assert prof["spotSemantics"]["kind"] == "seat"

def test_save_and_get_roundtrip():
    coll = MagicMock()
    coll.update_one = AsyncMock()
    coll.find_one = AsyncMock(return_value={"restaurantId": "r1", "spotSemantics": {"kind": "slot"}})
    with patch.object(P, "_coll", return_value=coll):
        asyncio.run(P.save_profile("r1", {"spotSemantics": {"kind": "slot"}}))
        got = asyncio.run(P.get_profile("r1"))
    coll.update_one.assert_awaited_once()
    assert got["spotSemantics"]["kind"] == "slot"

def test_no_db_degrades():
    with patch.object(P, "_coll", return_value=None):
        assert asyncio.run(P.get_profile("r1")) is None
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement**
```python
# src/awareness/profile.py
"""Operating profile — fetch 21d of data, compute the fingerprint, persist to `operating_profiles`."""

from datetime import datetime, timedelta, timezone

import structlog

from src.awareness.classify import classify_spot_semantics
from src.awareness.signals import order_signals, seating_signals, spot_signals
from src.tools.owner_tools import _get_db, _parse_rid

log = structlog.get_logger()

WINDOW_DAYS = 21


def _coll():
    db = _get_db()
    return None if db is None else db["operating_profiles"]


async def _fetch(restaurant_id: str) -> dict:
    db = _get_db()
    if db is None:
        return {"orders": [], "sessions": [], "tables": [], "restaurant": {}}
    rid = _parse_rid(restaurant_id)
    since = datetime.now(timezone.utc) - timedelta(days=WINDOW_DAYS)
    orders = await db["orders"].find(
        {"restaurantId": rid, "createdAt": {"$gte": since}},
        {"orderType": 1, "tableType": 1, "source": 1, "tableId": 1, "total": 1,
         "createdAt": 1, "placedAt": 1, "sessionId": 1, "payment.paidAt": 1}).to_list(length=20000)
    sessions = await db["tablesessions"].find(
        {"restaurantId": rid, "createdAt": {"$gte": since}},
        {"tableId": 1, "startedAt": 1, "endedAt": 1}).to_list(length=20000)
    tables = await db["tables"].find(
        {"restaurantId": rid, "isActive": {"$ne": False}}, {"capacity": 1}).to_list(length=2000)
    restaurant = await db["restaurants"].find_one({"_id": rid}, {"segment": 1}) or {}
    return {"orders": orders, "sessions": sessions, "tables": tables, "restaurant": restaurant}


def _summary(prof: dict) -> str:
    ss = prof["spotSemantics"]
    kind_hi = {"seat": "asli table (baithne wali jagah)", "slot": "order-slot (counter style)",
               "mixed": "mixed"}[ss["kind"]]
    peak = prof["rhythm"]["peakWindows"]
    peak_s = f", peak {peak[0]['start']}" if peak else ""
    return (f"{prof.get('segment') or 'restaurant'} — spots {kind_hi} tarah use ho rahe "
            f"(dwell ~{ss['medianDwellMinutes']}m){peak_s}. "
            f"{int(prof['serviceStyle']['takeaway']*100)}% takeaway.")


async def compute_profile(restaurant_id: str) -> dict:
    data = await _fetch(restaurant_id)
    spot = spot_signals(data["sessions"], WINDOW_DAYS)
    orders = order_signals(data["orders"])
    seats = seating_signals(data["tables"])
    seating = seats["seating_capacity"]
    cvs = round(spot["concurrency_peak"] / seating, 2) if seating else None
    semantics = classify_spot_semantics({
        "median_dwell_min": spot["median_dwell_min"],
        "recycle_rate_per_day": spot["recycle_rate_per_day"],
        "seats_per_spot": seats["seats_per_spot"],
        "takeaway_ratio": orders["serviceStyle"]["takeaway"],
        "orders_per_session": orders["orders_per_session"],
        "pay_at_order_ratio": orders["pay_at_order_ratio"],
        "concurrency_vs_seating": cvs,
    })
    prof = {
        "restaurantId": restaurant_id,
        "computedAt": None,   # stamped by save_profile (Date.now unavailable to pure code)
        "windowDays": WINDOW_DAYS,
        "segment": data["restaurant"].get("segment"),
        "channelMix": orders["channelMix"],
        "container": orders["container"],
        "spotSemantics": {
            "kind": semantics["kind"], "confidence": semantics["confidence"],
            "medianDwellMinutes": spot["median_dwell_min"],
            "recycleRatePerDay": spot["recycle_rate_per_day"],
            "seatingCapacity": seats["seating_capacity"], "spotCount": seats["spot_count"],
            "seatsPerSpot": seats["seats_per_spot"],
            "ordersPerSession": orders["orders_per_session"],
            "payAtOrderRatio": orders["pay_at_order_ratio"],
            "concurrencyVsSeating": cvs,
            "basis": semantics["basis"],
        },
        "serviceStyle": orders["serviceStyle"],
        "rhythm": {**orders["rhythm"], "concurrencyPeak": spot["concurrency_peak"]},
    }
    prof["summary"] = _summary(prof)
    return prof


async def save_profile(restaurant_id: str, profile: dict) -> None:
    coll = _coll()
    if coll is None:
        return
    try:
        doc = {**profile, "computedAt": datetime.now(timezone.utc)}
        await coll.update_one({"restaurantId": restaurant_id}, {"$set": doc}, upsert=True)
    except Exception as e:
        log.warning("save_profile_failed", error=str(e)[:120])


async def get_profile(restaurant_id: str) -> dict | None:
    coll = _coll()
    if coll is None:
        return None
    try:
        return await coll.find_one({"restaurantId": restaurant_id}, {"_id": 0})
    except Exception as e:
        log.warning("get_profile_failed", error=str(e)[:120])
        return None
```

- [ ] **Step 4: Run to verify pass** → passed (K-Town→slot, Sip&Kush→seat, roundtrip).

- [ ] **Step 5: Commit** (`feat(awareness): compute_profile + operating_profiles store (fetch, assemble, persist)`)

---

### Task 5: Brain routes — generate + read

**Files:** Create `sling-agentic-module/src/routes/awareness.py`; Modify `sling-agentic-module/src/app.py`; Test `tests/test_awareness_route.py`.

**Interfaces — Consumes:** `compute_profile`, `save_profile`, `get_profile` (T4). Produces: `POST /brain/awareness/profile/generate` (`{restaurant_id}` → compute + save + return) and `GET /brain/awareness/profile/{restaurant_id}` (read; 404-ish `{profile: null}` if none).

- [ ] **Step 1: Write the failing test**
```python
# tests/test_awareness_route.py
from unittest.mock import patch, AsyncMock

def test_generate_route_computes_and_saves(client):
    prof = {"restaurantId": "r1", "spotSemantics": {"kind": "slot"}}
    with patch("src.routes.awareness.compute_profile", new=AsyncMock(return_value=prof)), \
         patch("src.routes.awareness.save_profile", new=AsyncMock()) as save:
        resp = client.post("/brain/awareness/profile/generate", json={"restaurant_id": "r1"})
    assert resp.status_code == 200
    assert resp.json()["spotSemantics"]["kind"] == "slot"
    save.assert_awaited_once()

def test_get_route_reads(client):
    with patch("src.routes.awareness.get_profile", new=AsyncMock(return_value={"spotSemantics": {"kind": "seat"}})):
        resp = client.get("/brain/awareness/profile/r1")
    assert resp.status_code == 200 and resp.json()["spotSemantics"]["kind"] == "seat"

def test_get_route_missing_returns_null(client):
    with patch("src.routes.awareness.get_profile", new=AsyncMock(return_value=None)):
        resp = client.get("/brain/awareness/profile/r1")
    assert resp.status_code == 200 and resp.json()["profile"] is None
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement**
```python
# src/routes/awareness.py
from typing import Any
from fastapi import APIRouter
from pydantic import BaseModel, Field
from src.awareness.profile import compute_profile, save_profile, get_profile

router = APIRouter()


class GenerateProfileRequest(BaseModel):
    restaurant_id: str = Field(...)


@router.post("/brain/awareness/profile/generate")
async def generate_profile_route(req: GenerateProfileRequest) -> dict[str, Any]:
    profile = await compute_profile(req.restaurant_id)
    await save_profile(req.restaurant_id, profile)
    return profile


@router.get("/brain/awareness/profile/{restaurant_id}")
async def get_profile_route(restaurant_id: str) -> dict[str, Any]:
    profile = await get_profile(restaurant_id)
    return profile if profile else {"profile": None}
```
In `src/app.py`, near the other brain routers: `from src.routes.awareness import router as awareness_router` and `app.include_router(awareness_router, tags=["brain"])`.

- [ ] **Step 4: Run to verify pass** → passed. Also run the full awareness suite.

- [ ] **Step 5: Commit** (`feat(awareness): brain routes — generate + read operating profile`)

---

### Task 6: Node nightly cron + proxy

**Files:** Modify `server/src/services/brainClient.js`, `server/src/services/cron.service.js`.

**Interfaces — Produces:** `brain.generateProfile({restaurant_id})` + `brain.awarenessProfile(rid)`; a nightly `0 5 * * *` cron computing profiles for active restaurants.

- [ ] **Step 1: Read the Pulse cron block** — in `cron.service.js`, `startDailyPulseCron` (`'0 6 * * *'`) loops `Restaurant.find({ isSuspended: {$ne:true}, 'plan.isActive': true }).select('_id plan')`, skips `!hasPlanFeature(r,'digest')`, calls `brain.generatePulse(...)`. Note the exact export + how it's started (grep where `startDailyPulseCron` is called and mirror it).

- [ ] **Step 2: Implement**
- `brainClient.js` (near `generatePulse`): add
```js
generateProfile: (body) => post('/brain/awareness/profile/generate', body, BRAIN_PULSE_GENERATE_TIMEOUT_MS),
awarenessProfile: (restaurantId) => get(`/brain/awareness/profile/${restaurantId}`),
```
- `cron.service.js`: add and export a `startAwarenessProfileCron()` mirroring `startDailyPulseCron`, scheduled `'0 5 * * *'` (before the 6 AM pulse), `{ timezone: 'Asia/Kolkata' }`:
```js
export function startAwarenessProfileCron() {
  cron.schedule('0 5 * * *', async () => {
    try {
      const restaurants = await Restaurant.find({ isSuspended: { $ne: true }, 'plan.isActive': true })
        .select('_id plan').lean();
      for (const r of restaurants) {
        if (!hasPlanFeature(r, 'digest')) continue;
        try {
          await brain.generateProfile({ restaurant_id: r._id.toString() });
        } catch (e) {
          console.error('[cron] profile failed for', r._id?.toString?.(), e?.message);
        }
      }
    } catch (e) {
      console.error('[cron] awareness profile cron error', e?.message);
    }
  }, { timezone: 'Asia/Kolkata' });
}
```
Call `startAwarenessProfileCron()` wherever `startDailyPulseCron()` is invoked (mirror it exactly).

- [ ] **Step 3: Verify** — `node --check server/src/services/cron.service.js` + `node --check server/src/services/brainClient.js` pass. (Cron is scheduled wiring; not unit-tested.)

- [ ] **Step 4: Commit** (`feat(server): nightly awareness-profile cron + brain proxy (mirrors Pulse rail)`)

---

## Final verification
```bash
cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_awareness_classify.py tests/test_awareness_signals.py tests/test_awareness_profile.py tests/test_awareness_route.py -q
cd ../server && node --check src/services/cron.service.js && node --check src/services/brainClient.js
```
**Manual (stack running):** `POST /brain/awareness/profile/generate {restaurant_id}` for **K-Town, Kebabji, Sip & Kush** → K-Town/Kebabji return `spotSemantics.kind: "slot"`, Sip & Kush `"seat"` — visibly different profiles from real data. That is the proof the awareness engine works.

## Notes / deferred (not Plan 1)
- **`daypartModes`** (per-daypart seat↔slot flip) — a follow-on; needs per-daypart dwell buckets.
- **`entryChannel` stamp** (true PWA-vs-staff origin) — a Node-side Order change; until then `channelMix` is the honest proxy.
- **Live state (Plan 2)** reads this profile from Redis; **learning loop (Plan 3)** feeds outcomes back.
- **KG integration** — deferred until `TenantKnowledgeGraph` is made real; `operating_profiles` is the source of truth now.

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

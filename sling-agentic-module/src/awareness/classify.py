"""Seat-vs-slot inference — does a 'table/spot' mean a SEAT (diner) or a SLOT (order tab)?

Pure, deterministic signed-contribution vote over behavioural features. + = slot, - = seat,
0 = neutral, signal absent (None) = abstain. This is the flagship of the awareness engine.

Thresholds calibrated against real venues (2026-07): Sip & Kush / 9 Teas / Mystery Eatery = seat;
K-Town / Kebabji = slot. Two lessons baked in:
  * DWELL is the reliable discriminator (slots ≤10m, seats ≥33m) → weighted x2, primary.
  * Signals confounded by *unconfigured* data are made DIRECTIONAL-ONLY, not two-sided:
      - high seats-per-spot is usually just the default table capacity (4), not real seating,
        so a high value is inconclusive → seats-per-spot only ever votes SLOT (few seats/spot).
      - low concurrency is not proof of seating (modest volume looks "low" everywhere), so
        concurrency-vs-seating only ever votes SLOT (more tabs than seats = near-proof).
  * recycle is volume-biased at real Indian-cafe scale → wide neutral band, only extremes vote.
"""


def classify_spot_semantics(features: dict) -> dict:
    dwell = features.get("median_dwell_min")
    recycle = features.get("recycle_rate_per_day")
    sps = features.get("seats_per_spot")
    tr = features.get("takeaway_ratio")
    ops = features.get("orders_per_session")        # rounds per session
    pay = features.get("pay_at_order_ratio")        # paid at order time
    cvs = features.get("concurrency_vs_seating")    # open tabs vs physical seats

    c = [
        # dwell (DOMINANT, weight 3): the one empirically-clean discriminator (slots ≤10m, seats ≥33m).
        # Weighted to outvote a single confounded signal, since slot venues that run through the
        # dine-in flow look like quick diners on every other axis.
        None if dwell is None else (3 if dwell <= 15 else -3 if dwell >= 25 else 0),
        # recycle: only extreme values vote (volume-robust)
        None if recycle is None else (1 if recycle >= 4 else -1 if recycle <= 0.3 else 0),
        # seats-per-spot: SLOT-only (high value is often the unconfigured default → inconclusive)
        None if sps is None else (1 if sps < 2 else 0),
        # takeaway: SLOT-only (low takeaway doesn't prove seat — slot venues punch dine-in orders)
        None if tr is None else (1 if tr >= 0.4 else 0),
        # rounds per session: many → seat, one-and-done → slot
        None if ops is None else (-1 if ops >= 2 else 1 if ops <= 1.2 else 0),
        # pay at order → slot
        None if pay is None else (1 if pay >= 0.6 else -1 if pay <= 0.3 else 0),
        # concurrency vs seating: SLOT-only, weighted (more tabs than seats = near-proof of slot)
        None if cvs is None else (2 if cvs >= 1.0 else 0),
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

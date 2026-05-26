"""Confidence label calculator.

v0: every restaurant gets 'public-only' unless we explicitly degrade
to 'low-match' (set upstream by loosen_and_retry).

Phase 1+: returns 'community-light' when w > 0 but < threshold,
'verified' when w >= threshold.
"""


def label_from_w(w: float) -> str:
    if w >= 0.6:
        return "verified"
    if w > 0:
        return "community-light"
    return "public-only"


def confidence_weight(stats: dict | None, occasion: str | None) -> float:
    """v0 stub: returns 0 always. Phase 1 reads finder_restaurant_stats."""
    return 0.0

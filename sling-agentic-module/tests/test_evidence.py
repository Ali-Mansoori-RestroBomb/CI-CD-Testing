"""Tests for evidence-honest quality math (spec §3.4).

Real doc field shapes (from catalog):
  - rating lives at sources.google.rating
  - review count lives at sources.google.reviewCount
  - cohort_mean therefore accepts docs and reads those exact paths.
  - negative_signals is list[str] (names only, no per-signal counts).
    The enrichment LLM already applies the ≥3-mentions gate before emitting
    a name; a listed name therefore counts as fired.
  - Gap check: docs carry sample_implied_rating (float) + no raw array —
    summary-stats adapter uses conservative assumed sample size + std.
"""
from src.services.finder.evidence import (
    cohort_mean,
    earned_gap_discount,
    earned_gap_discount_from_summary,
    negative_signal_factor,
    negative_signal_factor_from_doc,
    shrunk_rating,
)


# ── Task 2 — shrunk_rating / cohort_mean ──────────────────────────────────────


def test_thin_evidence_shrinks_to_cohort_not_below():
    """2 reviews → shrunk toward cohort; still above cohort (star is 5)."""
    q = shrunk_rating(5.0, 2, cohort=4.0)
    assert 4.0 < q < 4.2


def test_strong_evidence_keeps_headline():
    """801 reviews → shrunk-rating almost equals the headline 4.5."""
    assert shrunk_rating(4.5, 801, cohort=4.0) > 4.47


def test_missing_data_equals_cohort_never_below():
    """No rating OR no reviews → exactly the cohort prior, never below."""
    assert shrunk_rating(None, 0, cohort=4.1) == 4.1
    assert shrunk_rating(0, None, cohort=4.1) == 4.1


def test_zero_reviews_returns_cohort():
    assert shrunk_rating(4.8, 0, cohort=4.0) == 4.0


def test_cohort_mean_ignores_unrated_and_has_floor():
    """cohort_mean reads sources.google.rating + reviewCount (real field names)."""
    docs = [
        {"sources": {"google": {"rating": 4.4, "reviewCount": 50}}},
        {"sources": {"google": {"rating": None}}},          # unrated — ignored
        {"sources": {"google": {"rating": 4.0, "reviewCount": 10}}},
    ]
    result = cohort_mean(docs)
    assert abs(result - 4.2) < 0.01


def test_cohort_mean_empty_returns_floor():
    assert cohort_mean([]) == 4.0


def test_cohort_mean_all_unrated_returns_floor():
    docs = [{"sources": {}}, {"sources": {"google": {}}}]
    assert cohort_mean(docs) == 4.0


def test_cohort_mean_requires_nonzero_reviews():
    """A doc with rating but reviewCount=0 is excluded (same as unrated)."""
    docs = [
        {"sources": {"google": {"rating": 4.8, "reviewCount": 0}}},
        {"sources": {"google": {"rating": 4.2, "reviewCount": 100}}},
    ]
    # Only the second doc counts → mean = 4.2
    assert abs(cohort_mean(docs) - 4.2) < 0.01


# ── Task 3 — earned_gap_discount (raw array) + summary-stats adapter ──────────


def test_small_sample_cannot_accuse():
    """< 25 reviews → no discount regardless of gap."""
    assert earned_gap_discount(4.5, [2.0, 2.5, 2.0, 1.5, 3.0, 2.0, 2.0]) == 1.0


def test_large_consistent_gap_discounts():
    """30 reviews with mean ~2.2 vs headline 4.5 — highly significant gap."""
    sample = [2.0, 2.5, 2.0, 1.5, 3.0] * 6
    d = earned_gap_discount(4.5, sample)
    assert 0.6 <= d < 1.0


def test_large_sample_agreeing_no_discount():
    """30 reviews with mean ~4.3 vs headline 4.3 — no gap → no discount."""
    sample = [4.5, 4.0, 5.0, 4.5, 4.0] * 6
    assert earned_gap_discount(4.3, sample) == 1.0


def test_earned_gap_discount_floor():
    """Discount is floored at DISCOUNT_FLOOR (0.6), never below."""
    big_gap_sample = [1.0] * 30  # mean=1.0 vs headline=5.0
    d = earned_gap_discount(5.0, big_gap_sample)
    assert d >= 0.6


def test_earned_gap_discount_none_headline():
    assert earned_gap_discount(None, [2.0] * 30) == 1.0


def test_earned_gap_discount_empty_sample():
    assert earned_gap_discount(4.5, []) == 1.0


# ── earned_gap_discount_from_summary ──────────────────────────────────────────


def test_summary_small_n_no_discount():
    """sample_n < 25 → no discount. This is the UK14 fix: 7-review sample,
    gap 4.5→2.1 was previously firing because v2 had no sample-size guard."""
    assert earned_gap_discount_from_summary(4.5, 2.0, sample_n=7) == 1.0
    # UK14 exact values: 4.5★ headline, 2.1 sample_implied, 7 reviews sampled
    assert earned_gap_discount_from_summary(4.5, 2.1, sample_n=7) == 1.0


def test_summary_large_gap_discounts():
    """sample_n ≥ 25, mean 2.1 vs headline 4.5 — large gap → discount."""
    d = earned_gap_discount_from_summary(4.5, 2.1, sample_n=25)
    assert 0.6 <= d < 1.0


def test_summary_agreeing_no_discount():
    """sample agrees with headline → z ≤ z_crit → no discount."""
    d = earned_gap_discount_from_summary(4.3, 4.2, sample_n=25)
    assert d == 1.0


def test_summary_no_headline_no_discount():
    assert earned_gap_discount_from_summary(None, 2.0, sample_n=25) == 1.0


# ── negative_signal_factor (raw dict of counts) ───────────────────────────────


def test_negative_signals_need_three_mentions():
    """< 3 mentions → no penalty; ≥ 3 → penalty fires."""
    assert negative_signal_factor({"slow_service": 2}) == 1.0
    assert negative_signal_factor({"slow_service": 3}) < 1.0
    assert negative_signal_factor({}) == 1.0


def test_negative_signal_factor_floor():
    """Multiple fired signals → floor at 0.75."""
    counts = {s: 5 for s in ["slow_service", "rude_staff", "hygiene_concerns",
                              "no_parking", "too_loud_for_conversation",
                              "inconsistent_quality"]}
    assert negative_signal_factor(counts) == 0.75


def test_negative_signal_factor_one_signal():
    result = negative_signal_factor({"slow_service": 4})
    assert result == 0.95  # 1.0 - 0.05 * 1


# ── negative_signal_factor_from_doc ───────────────────────────────────────────
# The enrichment stores negative_signals as list[str] with the ≥3-mentions
# threshold already applied by the LLM prompt. A listed signal name = fired.


def test_negative_signal_factor_from_doc_empty():
    doc = {"attributes": {"negative_signals": []}}
    assert negative_signal_factor_from_doc(doc) == 1.0


def test_negative_signal_factor_from_doc_one_signal():
    doc = {"attributes": {"negative_signals": ["slow_service"]}}
    result = negative_signal_factor_from_doc(doc)
    assert result == 0.95


def test_negative_signal_factor_from_doc_three_signals():
    doc = {"attributes": {"negative_signals": [
        "slow_service", "rude_staff", "hygiene_concerns"
    ]}}
    result = negative_signal_factor_from_doc(doc)
    assert result == 0.85  # 1.0 - 0.05 * 3


def test_negative_signal_factor_from_doc_capped_at_floor():
    doc = {"attributes": {"negative_signals": [
        "slow_service", "rude_staff", "hygiene_concerns",
        "no_parking", "too_loud_for_conversation",
        "inconsistent_quality"
    ]}}
    assert negative_signal_factor_from_doc(doc) == 0.75


def test_negative_signal_factor_from_doc_no_attrs():
    doc = {}
    assert negative_signal_factor_from_doc(doc) == 1.0

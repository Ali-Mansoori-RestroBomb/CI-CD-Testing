"""Evidence-honest quality math (spec §3.4).

Thin evidence shrinks a quality score toward the cohort average — it NEVER
subtracts. Missing rating/reviews == the cohort prior.

Real catalog field shapes
--------------------------
  rating      → doc["sources"]["google"]["rating"]       (float or None)
  review count → doc["sources"]["google"]["reviewCount"]  (int or None)
  sample_implied_rating → doc["attributes"]["sample_implied_rating"] (float or None)
  negative_signals → doc["attributes"]["negative_signals"] (list[str], names only)

Negative-signal enrichment note
--------------------------------
The enrichment LLM prompt (enrich_vibe.py, the negative_signals instruction)
already applies the ≥3-mentions threshold before emitting a signal name:
"ONLY tag a signal if MULTIPLE INDEPENDENT REVIEWS mention the SAME issue."
Therefore a name present in the list counts as already earned — each listed
signal name IS one fired signal (count ≥ 3 by construction). The
negative_signal_factor_from_doc adapter uses this interpretation: each listed
name = one fired penalty.

Gap-discount summary-stats adapter
------------------------------------
Docs carry sample_implied_rating (a scalar float estimated by the LLM from its
review sample) but NOT a raw rating array nor an explicit sample_n or sample_std.
The earned_gap_discount_from_summary adapter reconstructs the z-test from summary
statistics:
  • sample_n: caller supplies (use ASSUMED_SAMPLE_N = 12 as the conservative
    default — the enrichment pipeline feeds 7-15 reviews to the LLM; 12 is the
    typical mid-range, biased toward under-estimation so we require a bigger
    gap before firing).
  • sample_std: caller can supply; defaults to ASSUMED_SAMPLE_STD = 1.2 stars
    (conservative, full-range variation; documented here so it can be tightened
    once per-review ratings are available in the catalog).
"""

DEFAULT_COHORT = 4.0
PRIOR_WEIGHT = 25.0   # m — shrink-strength; 25 reviews worth of prior pull

# ── gap-discount assumptions (summary-stats path) ─────────────────────────────
# When we only have the LLM's scalar sample_implied_rating (no raw array):
# ASSUMED_SAMPLE_N is the conservative assumed review-sample size.  The actual
# range is 7-15; we pick 12 as a midpoint, biased toward under-estimation of n
# so we need a bigger raw gap before the z-test fires.
ASSUMED_SAMPLE_N: int = 12
# ASSUMED_SAMPLE_STD: conservative assumed std dev of individual review ratings.
# 1.2 covers typical mixed-sentiment samples (range ≈ 4 stars, std ≈ σ_range/3.2).
ASSUMED_SAMPLE_STD: float = 1.2

MIN_SAMPLE = 25       # raw-array path: minimum n before accusations fire
Z_CRIT = 2.576        # 99% one-sided (conservative)
DISCOUNT_FLOOR = 0.6  # never discount past 40 %

NEG_MIN_MENTIONS = 3   # raw-count path: per-signal mention threshold
NEG_PER_SIGNAL = 0.05  # each earned signal costs 5 %
NEG_FLOOR = 0.75       # minimum quality multiplier from negative signals


# ── Bayesian shrinkage ────────────────────────────────────────────────────────


def shrunk_rating(
    headline_rating,
    review_count,
    cohort: float,
    m: float = PRIOR_WEIGHT,
) -> float:
    """Return the Bayesian-shrunk headline rating toward the cohort mean.

    Thin evidence (low review_count) → pulled strongly toward cohort.
    Strong evidence → near-headline.
    Missing rating OR zero reviews → returns cohort exactly (never below).

    Args:
        headline_rating: The star rating displayed (e.g. 4.5). None = missing.
        review_count:    Number of reviews backing the headline. None / 0 = missing.
        cohort:          The pool average computed by cohort_mean().
        m:               Prior weight (default PRIOR_WEIGHT = 25).
    """
    v = float(review_count or 0)
    if v <= 0 or not headline_rating:
        return cohort
    return (v * float(headline_rating) + m * cohort) / (v + m)


def cohort_mean(
    candidate_docs: list,
    floor: float = DEFAULT_COHORT,
) -> float:
    """Unweighted mean of the headline ratings across the candidate pool.

    Reads sources.google.rating + sources.google.reviewCount (real catalog
    field names). Docs without a rating or with zero reviews are excluded.
    Returns floor when no rated doc exists.

    Known property: this is an UNWEIGHTED mean of headline ratings — each
    rated doc contributes equally regardless of its review count.  This means
    a thin-evidence outlier (e.g. 5★ / 2 reviews) slightly inflates the pool
    prior just as much as a high-confidence 5★ / 2000-review anchor.  This is
    an accepted design choice: the spec calls this value the "pool average" and
    the Bayesian shrinkage step (shrunk_rating) already discounts thin-evidence
    docs individually, so the slight inflation at the pool level is intentional
    and bounded.
    """
    rated = []
    for d in candidate_docs:
        g = (d.get("sources") or {}).get("google") or {}
        r = g.get("rating")
        rc = g.get("reviewCount")
        if r and float(r or 0) > 0 and int(rc or 0) > 0:
            rated.append(float(r))
    return (sum(rated) / len(rated)) if rated else floor


# ── Earned gap discount (raw-array path) ──────────────────────────────────────


def earned_gap_discount(
    headline_rating,
    sample_ratings: list,
    min_n: int = MIN_SAMPLE,
    z_crit: float = Z_CRIT,
) -> float:
    """Gap discount computed from a raw ratings array (hand-rolled z-test).

    Returns a multiplier in [DISCOUNT_FLOOR, 1.0].
    1.0 = no discount.  Values < 1.0 = fraud signal earned.

    Fires ONLY when:
      len(sample_ratings) >= min_n  (default 25)
      AND the gap is statistically non-chance at z_crit (default 99% CI).

    This path is NOT used by current catalog docs (which store only
    sample_implied_rating as a scalar). It is kept for future use when
    per-review rating arrays become available. Use earned_gap_discount_from_summary
    for the catalog's summary-stats path.
    """
    k = len(sample_ratings or [])
    if not headline_rating or k < min_n:
        return 1.0
    mean = sum(sample_ratings) / k
    var = sum((x - mean) ** 2 for x in sample_ratings) / max(1, k - 1)
    se = max(1e-4, (var / k) ** 0.5)
    z = (float(headline_rating) - mean) / se
    if z <= z_crit:
        return 1.0
    return max(DISCOUNT_FLOOR, 1.0 - 0.1 * min(4.0, z - z_crit))


# ── Earned gap discount (summary-stats path — what catalog docs actually carry) ─


def earned_gap_discount_from_summary(
    headline_rating,
    sample_implied_mean: float,
    sample_n: int = ASSUMED_SAMPLE_N,
    sample_std: float = ASSUMED_SAMPLE_STD,
    min_n: int = MIN_SAMPLE,
    z_crit: float = Z_CRIT,
) -> float:
    """Gap discount from the LLM's scalar sample_implied_rating + assumed sample size.

    This is the catalog-compatible adapter: docs carry sample_implied_rating
    (a float) but no raw rating array, no explicit sample_n, no sample_std.

    Conservative defaults (ASSUMED_SAMPLE_N = 12, ASSUMED_SAMPLE_STD = 1.2)
    mean we require a larger raw gap before the z-test fires — this is
    intentional: we'd rather miss a genuine fraud than penalise a good place
    off a few critical reviews.

    min_n default is still 25 — with ASSUMED_SAMPLE_N = 12 this means the
    summary path NEVER fires (12 < 25) unless the caller passes sample_n ≥ 25.
    This is correct: without a real count we cannot make a statistically earned
    accusation. The caller (scoring.py v3 path) passes the Google reviewCount
    as sample_n when available, so places with many reviews can still earn a
    discount; new/thin places are always 1.0.

    Args:
        headline_rating:      Headline star rating (e.g. 4.5). None → 1.0.
        sample_implied_mean:  The LLM's sample-implied scalar rating.
        sample_n:             Assumed / known sample size (default ASSUMED_SAMPLE_N).
        sample_std:           Assumed std dev of sample (default ASSUMED_SAMPLE_STD).
        min_n:                Minimum n before accusations fire (default 25).
        z_crit:               z-threshold (default 2.576 = 99% CI).
    """
    if not headline_rating:
        return 1.0
    if sample_n < min_n:
        return 1.0
    se = max(1e-4, sample_std / max(1, sample_n) ** 0.5)
    z = (float(headline_rating) - float(sample_implied_mean)) / se
    if z <= z_crit:
        return 1.0
    return max(DISCOUNT_FLOOR, 1.0 - 0.1 * min(4.0, z - z_crit))


# ── Negative signal factor (raw-count path) ───────────────────────────────────


def negative_signal_factor(signal_counts: dict) -> float:
    """{signal_name: mention_count} → quality multiplier in [NEG_FLOOR, 1.0].

    Each signal with mention_count >= NEG_MIN_MENTIONS (default 3) costs
    NEG_PER_SIGNAL (5%), floor NEG_FLOOR (0.75).

    The 12-month half-life decay applies upstream when per-mention dates are
    available. This function is count-only; date weighting is the caller's job.
    """
    fired = sum(
        1 for c in (signal_counts or {}).values() if (c or 0) >= NEG_MIN_MENTIONS
    )
    return max(NEG_FLOOR, 1.0 - NEG_PER_SIGNAL * fired)


# ── Negative signal factor (catalog-doc path) ─────────────────────────────────


def negative_signal_factor_from_doc(doc: dict) -> float:
    """Read doc["attributes"]["negative_signals"] (list[str]) → multiplier.

    The enrichment LLM prompt already applies the ≥3-mentions gate before
    adding a signal name to the list ("ONLY tag a signal if MULTIPLE
    INDEPENDENT REVIEWS mention the SAME issue"). Therefore each name present
    in the list IS an earned signal — count = (name in list ? fired : not fired).

    Each fired signal costs NEG_PER_SIGNAL (5%), floor NEG_FLOOR (0.75).
    """
    attrs = doc.get("attributes") or {}
    neg = attrs.get("negative_signals") or []
    fired = len(neg)
    return max(NEG_FLOOR, 1.0 - NEG_PER_SIGNAL * fired)

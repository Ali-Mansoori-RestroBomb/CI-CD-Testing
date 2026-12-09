"""quality_modifier(doc) → bounded multiplier in [0.6, 1.4].

A normalized quality score (genuine_love · bayes · cross-source · recency, with
fraud guards pulling down) mapped linearly to [0.6, 1.4]. BOUNDED so quality can
reorder similar-relevance places but never manufacture relevance (spec §7.2).
Reuses the proven helpers in scoring.py — single source of truth for the math."""
from src.services.finder.scoring import (
    _bayes_rating, _volume_confidence, _recency_factor,
    _count_sources_with_data, _distribution_penalty, _gap_discount,
)

Q_MIN, Q_MAX = 0.6, 1.4


def quality_norm(doc: dict) -> float:
    """Composite public-quality in [0,1]."""
    a = doc.get("attributes") or {}
    sources = doc.get("sources") or {}
    g = sources.get("google") or {}
    count = g.get("reviewCount") or 0

    love = float(a.get("genuine_love") or 0.0) * _volume_confidence(count)   # 0..1
    bayes = _bayes_rating(g.get("rating"), count)                            # 0..1
    cross = min(_count_sources_with_data(sources), 3) / 3.0                  # 0..1
    rec = (_recency_factor(sources) - 0.5) / 0.5                             # 0..1

    score = 0.45 * love + 0.30 * bayes + 0.15 * cross + 0.10 * rec
    score -= 0.30 * _distribution_penalty(doc) + 0.20 * _gap_discount(a, sources)
    return max(0.0, min(1.0, score))


def quality_modifier(doc: dict) -> float:
    return Q_MIN + (Q_MAX - Q_MIN) * quality_norm(doc)

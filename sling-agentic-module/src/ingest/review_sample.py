"""Diverse review down-sampling.

gosom (-extra-reviews) returns up to ~1000 reviews in Google's order but offers
no sort. We pick a representative sample that DELIBERATELY includes the lowest-
rated reviews (where red flags + truth hide — nobody pays for 1-star reviews about
themselves) plus a spread of ratings and the most recent, capped to `k`.
"""


def normalise_review(rv: dict) -> dict:
    """gosom extended reviews use Capitalised keys (Name/Rating/Description/When);
    the basic path uses lowercase (name/rating/text/time). Normalise both."""
    return {
        "author": rv.get("Name") or rv.get("name") or rv.get("author"),
        "rating": rv.get("Rating") if rv.get("Rating") is not None else rv.get("rating"),
        "text": rv.get("Description") or rv.get("text") or rv.get("review") or "",
        "when": rv.get("When") or rv.get("time") or rv.get("when"),
    }


def diverse_review_sample(pool: list[dict], k: int = 60) -> list[dict]:
    """Return up to k normalised reviews, biased to include the critical ones.

    Strategy: take ALL low-rated (1-2 star) reviews first (capped at k//3 so they
    can't swamp), then fill the rest from the front of the pool (Google's "most
    relevant", which skews positive/recent) — giving a sample that has both the
    praise AND the complaints. De-dups by (author, text)."""
    if not pool:
        return []
    norm = [normalise_review(r) for r in pool]
    seen = set()
    deduped = []
    for r in norm:
        key = (r["author"], (r["text"] or "")[:80])
        if key in seen:
            continue
        seen.add(key)
        deduped.append(r)

    def _rating(r):
        try:
            return float(r["rating"]) if r["rating"] is not None else None
        except (TypeError, ValueError):
            return None

    critical = [r for r in deduped if (_rating(r) is not None and _rating(r) <= 2)]
    rest = [r for r in deduped if r not in critical]

    crit_cap = max(1, k // 3)
    chosen = critical[:crit_cap]
    for r in rest:
        if len(chosen) >= k:
            break
        chosen.append(r)
    return chosen[:k]

"""Cost-free rules derivation of dish / dietary / category tags from data we
already have (reviews + Google about-panel + name + cuisines). Pure functions —
no DB, no LLM, no network. Output goes under attributes.derived.* and NEVER
overwrites the v7 LLM enrichment (see scripts/derive_tags.py)."""
from collections import Counter

DERIVED_VERSION = 1


def derive_dishes(reviews: list[dict], dish_vocab, min_mentions: int = 2) -> dict:
    """Count how many reviews mention each dish (case-insensitive substring).
    must_try_dish = the single most-mentioned dish; signature_dishes = dishes
    mentioned in >= min_mentions reviews (most-mentioned first). Substring match
    is fine here — the vocab is curated, mostly-distinctive dish names."""
    vocab = [d.lower() for d in dish_vocab if d]
    counts: Counter = Counter()
    reviews_with_a_dish = 0
    for r in (reviews or []):
        text = (r.get("text") or "").lower()
        if not text:
            continue
        named = {d for d in vocab if d in text}
        if named:
            reviews_with_a_dish += 1
            counts.update(named)
    if not counts:
        return {"signature_dishes": [], "must_try_dish": None, "review_dish_count": 0}
    ordered = [d for d, _ in counts.most_common()]
    signature = [d for d in ordered if counts[d] >= min_mentions]
    return {
        "signature_dishes": signature,
        "must_try_dish": ordered[0],
        "review_dish_count": reviews_with_a_dish,
    }

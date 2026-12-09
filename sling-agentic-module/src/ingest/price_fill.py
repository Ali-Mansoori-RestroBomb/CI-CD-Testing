"""Deterministic price fill + precedence for enrichment runners.

Precedence: Zomato cost-for-two (top-level perHeadInr) > LLM estimate > Google priceRange midpoint.
"""
import re

_DIGITS = re.compile(r"\d[\d,]*")

# Tier cuts on per-head ₹ (4-tier, matches the enrichment price_tier vocab).
# Cuts: <400 value, <1000 mid, <3500 premium, >=3500 luxury.
# These yield: 300→value, 1500→premium, 3000→premium, 3500→luxury.
def _tier_from_per_head(per: int | None) -> str | None:
    if per is None:
        return None
    if per < 400:
        return "value"
    if per < 1000:
        return "mid"
    if per < 3500:
        return "premium"
    return "luxury"


def google_midpoint_inr(price_range: str | None) -> int | None:
    """Per-head ₹ estimate from Google's priceRange string midpoint, or None.

    Google ranges are typically per-person bands, so use the midpoint directly.
    Examples:
        "₹2,000–4,000" → 3000
        "₹1,000"       → 1000
        None           → None
        "no digits"    → None
    """
    if not price_range:
        return None
    nums = [int(x.replace(",", "")) for x in _DIGITS.findall(price_range)]
    if not nums:
        return None
    return (min(nums) + max(nums)) // 2 if len(nums) >= 2 else nums[0]


def fill_price(
    doc: dict,
    llm_per: int | float | None,
    llm_tier: str | None,
) -> tuple[int | None, str | None]:
    """Return (price_per_head_inr, price_tier) applying the precedence rules.

    Precedence:
      1. Zomato top-level perHeadInr  (deterministic, most reliable)
      2. LLM estimate                 (llm_per / llm_tier)
      3. Google priceRange midpoint   (deterministic fallback)

    Tier derivation:
      - Zomato number: tier recomputed from the number.
      - LLM number present: use llm_tier if given, else recompute from number.
      - Google midpoint: tier recomputed from the midpoint.
      - Nothing numeric but llm_tier present: return (None, llm_tier).
      - All absent: return (None, None).
    """
    # 1. Zomato top-level perHeadInr wins
    zomato = doc.get("perHeadInr")
    if isinstance(zomato, (int, float)) and zomato > 0:
        per = int(zomato)
        return per, _tier_from_per_head(per)

    # 2. LLM estimate
    if isinstance(llm_per, (int, float)) and llm_per > 0:
        per = int(llm_per)
        return per, (llm_tier or _tier_from_per_head(per))

    # 3. Google priceRange midpoint
    g = (doc.get("sources") or {}).get("google") or {}
    gm = google_midpoint_inr(g.get("priceRange"))
    if gm is not None:
        return gm, _tier_from_per_head(gm)

    # Nothing numeric — keep any LLM tier (tier without a number), else None
    return None, llm_tier

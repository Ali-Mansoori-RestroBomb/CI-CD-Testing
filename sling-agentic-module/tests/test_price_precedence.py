from src.ingest.price_fill import google_midpoint_inr, fill_price


def test_google_midpoint():
    assert google_midpoint_inr("₹2,000–4,000") == 3000
    assert google_midpoint_inr("₹1,000") == 1000
    assert google_midpoint_inr(None) is None
    assert google_midpoint_inr("no digits") is None


def test_precedence_zomato_wins():
    # Zomato top-level perHeadInr beats LLM + google
    doc = {"perHeadInr": 3000, "sources": {"google": {"priceRange": "₹1,000–1,500"}}}
    per, tier = fill_price(doc, llm_per=1500, llm_tier="mid")
    assert per == 3000 and tier == "premium"   # 3000 -> premium by tier cut


def test_precedence_llm_when_no_zomato():
    doc = {"sources": {"google": {"priceRange": "₹1,000–1,500"}}}
    per, tier = fill_price(doc, llm_per=1500, llm_tier="premium")
    assert per == 1500 and tier == "premium"   # LLM kept


def test_precedence_google_fallback_when_llm_silent():
    doc = {"sources": {"google": {"priceRange": "₹2,000–4,000"}}}
    per, tier = fill_price(doc, llm_per=None, llm_tier=None)
    assert per == 3000 and tier == "premium"   # google midpoint fills both


def test_all_silent_returns_none():
    doc = {"sources": {"google": {}}}
    per, tier = fill_price(doc, llm_per=None, llm_tier=None)
    assert per is None and tier is None

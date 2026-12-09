"""Mumbai Hinglish/Hindi understanding — the words must map to real intent
(rules-only path, no LLM)."""
from src.services.finder.query_understanding import understand, _hinglish_normalize


def test_normalize_core_terms():
    assert _hinglish_normalize("sasta bata kch") == "cheap bata kch"
    assert "spicy" in _hinglish_normalize("kuch tadakta fadakta dikha")
    assert "expensive" in _hinglish_normalize("ye toh bhot mhenga hai")
    assert "nearby" in _hinglish_normalize("bandra ke aas paas")
    assert "sweet" in _hinglish_normalize("kuch meetha chahiye")
    assert "drinks" in _hinglish_normalize("daru peena hai")


def test_sasta_sets_price_intent_cheap():
    # The reported refinement bug: "sasta bata" must drive a cheaper search.
    q = understand("lekin ye toh bhot mhenga dikh raha hai sasta bata kch", no_llm=True)
    assert q.price_intent == "cheap"


def test_mhenga_premium_sets_premium():
    q = understand("kuch mhenga sa premium spot", no_llm=True)
    assert q.price_intent == "premium"


def test_spicy_hinglish_reaches_q_raw_for_scoring():
    # scoring's _SPICY_QUERY_RE reads q.raw → the Hinglish must be normalised there.
    q = understand("bacchi mujhe kch tadakta fadakta dikha bandra ke aas pass", no_llm=True)
    assert "spicy" in q.raw
    assert "bandra" in q.raw  # area survives the normalisation


def test_plain_english_unchanged():
    assert _hinglish_normalize("cheap spicy biryani near bandra") == "cheap spicy biryani near bandra"


def test_hinglish_routes_to_smart_model():
    from src.services.finder.concierge_llm import pick_model, CHEAP, SMART
    assert pick_model("bacchi mujhe kch tadakta fadakta dikha bandra ke aas pass") == SMART
    assert pick_model("lekin ye toh bhot mhenga dikh raha hai sasta bata kch") == SMART
    # a clean English dish+area ask stays on the cheap model
    assert pick_model("biryani in bandra") == CHEAP

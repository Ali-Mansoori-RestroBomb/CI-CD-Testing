import json
from pathlib import Path
from src.models.finder import StructuredQuery
from src.services.finder.ranking.score_v2 import score_one_v2, score_candidates_v2

CAT = json.loads((Path(__file__).resolve().parent / "fixtures" / "ranking_catalog.json").read_text())
BY = {d["finderSlug"]: d for d in CAT}


def test_score_one_shape():
    q = StructuredQuery(raw="biryani in bandra", area="bandra", signature_dish_tokens=["biryani"])
    s = score_one_v2(BY["biryani-specialist-bandra"], q)
    assert {"score", "match_strength", "quality_modifier", "situational"} <= set(s["_v2"].keys())


def test_biryani_winner_is_the_specialist_not_the_bar():
    q = StructuredQuery(raw="best biryani in bandra", area="bandra", signature_dish_tokens=["biryani"])
    ranked = score_candidates_v2(CAT, q)
    assert ranked[0]["finderSlug"] == "biryani-specialist-bandra"


def test_south_indian_no_regression():
    q = StructuredQuery(raw="south indian in bandra", area="bandra", cuisine_tokens=["south indian"])
    ranked = score_candidates_v2(CAT, q)
    assert ranked[0]["finderSlug"] == "mysore-thatte-bandra"


def test_vague_lets_quality_decide():
    q = StructuredQuery(raw="good place in bandra", area="bandra")
    ranked = score_candidates_v2(CAT, q)
    # all match_strength == 1.0 → highest quality_modifier wins (Hitchki: 9k reviews)
    assert ranked[0]["finderSlug"] == "hitchki-bkc"

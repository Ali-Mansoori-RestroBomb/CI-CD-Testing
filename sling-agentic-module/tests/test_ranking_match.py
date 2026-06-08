import json
from pathlib import Path
from src.models.finder import StructuredQuery
from src.services.finder.ranking.match import dish_centrality, match_strength, cuisine_fit

CAT = {d["finderSlug"]: d for d in json.loads(
    (Path(__file__).resolve().parent / "fixtures" / "ranking_catalog.json").read_text())}


def test_dish_centrality_must_try_is_one():
    assert dish_centrality(CAT["biryani-specialist-bandra"], {"biryani"}) == 1.0


def test_dish_centrality_signature_is_point_eight():
    assert dish_centrality(CAT["hitchki-bkc"], {"pizza"}) == 0.8


def test_dish_centrality_miss_is_zero():
    assert dish_centrality(CAT["hitchki-bkc"], {"biryani"}) == 0.0


def test_match_strength_specialist_beats_bar_on_biryani():
    q = StructuredQuery(raw="biryani in bandra", area="bandra", signature_dish_tokens=["biryani"])
    assert match_strength(CAT["biryani-specialist-bandra"], q) >= 0.9
    assert match_strength(CAT["hitchki-bkc"], q) <= 0.2


def test_match_strength_vague_is_one_for_all():
    q = StructuredQuery(raw="good place in bandra", area="bandra")
    assert match_strength(CAT["hitchki-bkc"], q) == 1.0
    assert match_strength(CAT["biryani-specialist-bandra"], q) == 1.0


def test_match_strength_reads_raw_when_parser_missed_the_dish():
    q = StructuredQuery(raw="best biryani in bandra", area="bandra")
    assert match_strength(CAT["biryani-specialist-bandra"], q) >= 0.9
    assert match_strength(CAT["hitchki-bkc"], q) <= 0.2


def test_cuisine_fit_full_token_does_not_leak_fragment():
    # 'south indian' must match the South-Indian place, NOT a North-Indian
    # (biryani) place via the fragment 'indian'.
    q = StructuredQuery(raw="x", cuisine_tokens=["south indian"])
    assert cuisine_fit(CAT["mysore-thatte-bandra"], q) == 1.0
    assert cuisine_fit(CAT["biryani-specialist-bandra"], q) == 0.0


def test_match_strength_south_indian_lands_the_south_indian_place():
    q = StructuredQuery(raw="south indian in bandra", area="bandra", cuisine_tokens=["south indian"])
    assert match_strength(CAT["mysore-thatte-bandra"], q) >= 0.9
    assert match_strength(CAT["biryani-specialist-bandra"], q) <= 0.65

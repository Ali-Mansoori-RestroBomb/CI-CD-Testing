import json
from pathlib import Path
from src.models.finder import StructuredQuery
from src.services.finder.ranking.situational import situational

CAT = {d["finderSlug"]: d for d in json.loads(
    (Path(__file__).resolve().parent / "fixtures" / "ranking_catalog.json").read_text())}


def test_no_location_is_zero():
    q = StructuredQuery(raw="biryani in bandra", area="bandra")
    assert situational(CAT["biryani-specialist-bandra"], q, None, None) == 0.0


def test_within_1km_gets_near_boost_when_area_less():
    q = StructuredQuery(raw="biryani near me")  # area-less → distance applies
    val = situational(CAT["biryani-specialist-bandra"], q, 19.0596, 72.8295)
    assert val >= 1.0


def test_area_named_query_has_no_distance_penalty():
    q = StructuredQuery(raw="biryani in bandra", area="bandra")
    val = situational(CAT["biryani-specialist-bandra"], q, 19.30, 72.85)
    assert val >= 0.0

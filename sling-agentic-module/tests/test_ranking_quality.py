import json
from pathlib import Path
from src.services.finder.ranking.quality import quality_modifier

CAT = {d["finderSlug"]: d for d in json.loads(
    (Path(__file__).resolve().parent / "fixtures" / "ranking_catalog.json").read_text())}


def test_modifier_is_bounded():
    for d in CAT.values():
        m = quality_modifier(d)
        assert 0.6 <= m <= 1.4


def test_high_volume_loved_place_is_high():
    # Hitchki (9349 reviews, love .78) sits above neutral AND above a smaller place.
    assert quality_modifier(CAT["hitchki-bkc"]) >= 1.0
    assert quality_modifier(CAT["hitchki-bkc"]) > quality_modifier(CAT["mysore-thatte-bandra"])


def test_modifier_cannot_make_a_bar_beat_a_specialist_on_relevance():
    # Even Hitchki's quality can't rescue match 0.15: 0.15*q_bar < 1.0*q_specialist
    assert 0.15 * quality_modifier(CAT["hitchki-bkc"]) < 1.0 * quality_modifier(CAT["biryani-specialist-bandra"])

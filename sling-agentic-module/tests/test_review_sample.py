from src.ingest.review_sample import diverse_review_sample, normalise_review


def _rv(rating, text, when="a month ago", name="X"):
    return {"Name": name, "Rating": rating, "Description": text, "When": when}


def test_normalise_review_maps_fields():
    n = normalise_review(_rv(5, "loved the kulfi", "2 weeks ago", "Asha"))
    assert n == {"author": "Asha", "rating": 5, "text": "loved the kulfi", "when": "2 weeks ago"}
    n2 = normalise_review({"name": "B", "rating": 3, "text": "ok", "time": "x"})
    assert n2["author"] == "B" and n2["rating"] == 3 and n2["text"] == "ok"


def test_diverse_sample_includes_critical_and_caps():
    pool = ([_rv(5, f"great {i}") for i in range(80)]
            + [_rv(1, "stale and overpriced"), _rv(2, "rude staff, went downhill")]
            + [_rv(3, "average, nothing special")])
    out = diverse_review_sample(pool, k=20)
    assert len(out) <= 20
    ratings = [r["rating"] for r in out]
    assert 1 in ratings and 2 in ratings      # critical reviews survive
    assert 5 in ratings                        # positives kept too


def test_diverse_sample_handles_small_and_empty_pools():
    assert diverse_review_sample([], k=20) == []
    small = [_rv(5, "good"), _rv(4, "nice")]
    assert len(diverse_review_sample(small, k=20)) == 2

from src.models.finder import RecommendRequest, RecommendResponse, RestaurantOut, StructuredQuery


def test_request_band_and_seed_default_zero():
    r = RecommendRequest(rawQuery="x")
    assert r.resultBand == 0 and r.rotateSeed == 0


def test_request_accepts_band_and_seed():
    r = RecommendRequest(rawQuery="x", resultBand=2, rotateSeed=3)
    assert r.resultBand == 2 and r.rotateSeed == 3


def test_response_has_tier_label_and_card_rank():
    out = RestaurantOut(slug="s", name="n", area="a", cuisines=[], priceBand="mid", rank=12)
    resp = RecommendResponse(
        pick=out,
        backups=[],
        confidence="verified",
        query_struct=StructuredQuery(raw="x"),
        recId=1,
        tierLabel="our top 5",
    )
    assert resp.tierLabel == "our top 5" and resp.pick.rank == 12

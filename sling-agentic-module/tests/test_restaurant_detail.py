from src.services.finder.restaurant_detail import public_detail


def _doc(**over):
    d = {"finderSlug": "bastian-bandra", "name": "Bastian", "area": "Bandra West",
         "attributes": {}, "sources": {"google": {"rating": 4.5, "reviewCount": 1200}}}
    d.update(over)
    return d


def test_review_synthesis_exposed_camelcase_when_present():
    doc = _doc(attributes={"review_synthesis": {
        "what_people_say": "Loved for the butter garlic crabs; service slow on weekends.",
        "what_to_order": [{"dish": "Butter Garlic Crab", "why": "praised in 40+ reviews"}],
        "heads_up": ["Reserve on weekends"], "based_on_review_count": 240}})
    out = public_detail(doc, None)
    rs = out["reviewSynthesis"]
    assert rs["whatPeopleSay"].startswith("Loved")
    assert rs["whatToOrder"][0]["dish"] == "Butter Garlic Crab"
    assert rs["headsUp"] == ["Reserve on weekends"]
    assert rs["basedOnReviewCount"] == 240


def test_review_synthesis_null_when_absent():
    out = public_detail(_doc(), None)
    assert out["reviewSynthesis"] is None          # graceful — page hides the sections


def test_google_reviews_url_built():
    out = public_detail(_doc(sources={"google": {"rating": 4.5, "reviewCount": 1200, "url": "https://maps.google.com/?cid=123"}}), None)
    assert out["googleReviewsUrl"] == "https://maps.google.com/?cid=123"


def test_google_reviews_url_fallback_to_name_area():
    out = public_detail(_doc(), None)               # no stored url
    assert "google.com/maps/search" in out["googleReviewsUrl"]
    assert "Bastian" in out["googleReviewsUrl"]


def test_raw_reviews_still_stripped():
    doc = _doc(sources={"google": {"rating": 4.5, "reviews": [{"text": "x", "author": "Jane"}]}})
    out = public_detail(doc, None)
    assert "reviews" not in out.get("google", {})   # no regression to the EXPOSURE whitelist

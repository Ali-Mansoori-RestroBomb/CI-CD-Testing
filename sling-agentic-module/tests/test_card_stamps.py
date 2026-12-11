from src.services.finder.card_enrich import card_stamps


def _doc(gem=0.0, reviews=100, must=None, love=0.0, rating=4.2):
    return {
        "finderSlug": "s", "name": "n",
        "attributes": {"gem_signal": gem, "must_try_dish": must, "genuine_love": love},
        "sources": {"google": {"rating": rating, "reviewCount": reviews}},
    }


def test_no_stamps_for_plain_doc():
    assert card_stamps(_doc()) == []


def test_gem_stamp():
    s = card_stamps(_doc(gem=0.9, reviews=120))     # in the gem band → _is_gem True
    assert any("gem" in x.lower() for x in s)


def test_famous_for_stamp_names_the_dish():
    s = card_stamps(_doc(must="butter chicken"))
    assert any("butter chicken" in x.lower() for x in s)


def test_crowd_favorite_stamp_for_loved_or_high_rated():
    assert any("favorite" in x.lower() or "favourite" in x.lower()
               for x in card_stamps(_doc(rating=4.6, reviews=1200)))


def test_stamps_capped_at_three():
    s = card_stamps(_doc(gem=0.9, reviews=120, must="biryani", love=0.95, rating=4.7))
    assert len(s) <= 3

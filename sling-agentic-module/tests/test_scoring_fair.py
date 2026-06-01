from src.services.finder import scoring


def test_bayes_rating_shrinks_and_caps_volume():
    # A 200-review 4.6 gem vs a 2000-review 4.1 chain: the gem should score higher.
    gem = scoring._bayes_rating(4.6, 200)
    chain = scoring._bayes_rating(4.1, 2000)
    assert gem > chain
    # Normalised into 0..1 over the 3.0–5.0 band.
    assert 0.0 <= chain <= 1.0 and 0.0 <= gem <= 1.0


def test_bayes_rating_neutral_when_missing():
    assert scoring._bayes_rating(None, 0) == 0.0
    assert scoring._bayes_rating(0, 0) == 0.0

from src.services.finder.session import next_band_seed


def test_more_advances_band_keeps_seed():
    b, s = next_band_seed(prev_band=0, prev_seed=0, is_more=True, is_different=False, intent_changed=False)
    assert (b, s) == (1, 0)


def test_different_advances_seed_resets_band():
    b, s = next_band_seed(prev_band=2, prev_seed=0, is_more=False, is_different=True, intent_changed=False)
    assert (b, s) == (0, 1)


def test_fresh_intent_resets_both():
    b, s = next_band_seed(prev_band=3, prev_seed=2, is_more=True, is_different=False, intent_changed=True)
    assert (b, s) == (0, 0)


def test_plain_followup_keeps_state():
    b, s = next_band_seed(prev_band=1, prev_seed=1, is_more=False, is_different=False, intent_changed=False)
    assert (b, s) == (1, 1)

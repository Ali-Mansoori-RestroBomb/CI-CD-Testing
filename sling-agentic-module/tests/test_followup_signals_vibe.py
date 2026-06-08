from src.services.finder.session import detect_followup_signals, is_followup


def test_cozier_signal():
    s = detect_followup_signals("something cozier, quieter")
    assert s["cozier"] is True and s["livelier"] is False
    assert is_followup("something cozier, quieter", s) is True


def test_livelier_signal():
    s = detect_followup_signals("somewhere more lively, music maybe")
    assert s["livelier"] is True
    assert is_followup("somewhere more lively, music maybe", s) is True


def test_plain_query_not_a_followup():
    s = detect_followup_signals("biryani in bandra")
    assert s["cozier"] is False and s["livelier"] is False
    assert is_followup("biryani in bandra", s) is False

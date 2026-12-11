from src.services.finder.concierge import _SYS


def test_sys_forbids_fabricating_reviews():
    s = _SYS.lower()
    assert "never fabricate" in s or ("review" in s and ("do not invent" in s or "don't invent" in s or "only from the facts" in s))


def test_sys_ask_one_question_area_only():
    s = _SYS.lower()
    assert "one question" in s and "area" in s
    assert "never" in s and ("bundle" in s or "more than one question" in s)


def test_sys_mandates_chips_for_every_question():
    s = _SYS.lower()
    # Chips are required whenever the concierge asks anything; a bare-text
    # question is explicitly a failure.
    assert "mandatory" in s or ("must call propose_replies" in s)
    assert "never ask a bare-text question" in s or "bare-text question" in s


def test_sys_narrows_ambiguous_cravings_with_chips():
    s = _SYS.lower()
    assert "narrow" in s and "cheesy" in s
    # The funnel caps at 1-2 chip-questions then searches (don't interrogate).
    assert "at most" in s and ("1-2" in s or "1–2" in s)
    assert "search immediately" in s

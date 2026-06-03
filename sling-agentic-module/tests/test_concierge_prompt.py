from src.services.finder.concierge import _SYS


def test_sys_forbids_fabricating_reviews():
    s = _SYS.lower()
    assert "never fabricate" in s or ("review" in s and ("do not invent" in s or "don't invent" in s or "only from the facts" in s))


def test_sys_ask_one_question_area_only():
    s = _SYS.lower()
    assert "one question" in s and "area" in s
    assert "never" in s and ("bundle" in s or "more than one question" in s)

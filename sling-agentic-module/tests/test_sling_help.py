from src.agent.sling_help import product_help


def test_finds_combo_help():
    out = product_help("how do I make a combo?")
    assert "combo" in out.lower()


def test_finds_menu_doctor_help():
    out = product_help("what is menu doctor")
    assert "menu doctor" in out.lower() or "quadrant" in out.lower()


def test_unknown_topic_lists_topics():
    out = product_help("how do I fly to the moon")
    assert "topics" in out.lower() or "help with" in out.lower()

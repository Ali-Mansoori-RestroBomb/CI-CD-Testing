from src.agent.sling_persona import build_sling_system_prompt


def test_prompt_embeds_identity_and_rules():
    p = build_sling_system_prompt(
        name="Sling", gender="female", restaurant_name="Cafe X",
        segment="cafe", restaurant_id="abc123", memory_context="")
    assert "Sling" in p and "Cafe X" in p
    assert "abc123" in p                       # restaurant_id embedded
    assert "Hindi" in p or "language" in p.lower()  # multilingual instruction
    assert "never" in p.lower() and "fabricat" in p.lower()  # no-fabrication rule
    # answers-anything: must NOT tell the model to refuse off-topic questions
    assert "cannot help" not in p.lower() and "only answer" not in p.lower()


def test_memory_context_included_when_present():
    p = build_sling_system_prompt(
        name="Bunty", gender="male", restaurant_name="Cafe X", segment="cafe",
        restaurant_id="abc", memory_context="Owner prefers short answers.")
    assert "Owner prefers short answers." in p
    assert "Bunty" in p


def test_today_date_injected_and_no_ask_date():
    p = build_sling_system_prompt(
        name="Sling", gender="female", restaurant_name="X", segment="cafe",
        restaurant_id="r", today="Monday, 07 July 2026")
    assert "Monday, 07 July 2026" in p
    assert "NEVER ask the owner what the date is" in p
    assert "inventory" in p.lower() or "stock" in p.lower()  # inventory routing present


def test_persona_mentions_operator_actions():
    p = build_sling_system_prompt(name="Sling", gender="female", restaurant_name="X", segment="cafe", restaurant_id="r")
    low = p.lower()
    assert "stock" in low and "waste" in low and "offer" in low
    assert "confirm" in low  # must promise a confirmation before doing

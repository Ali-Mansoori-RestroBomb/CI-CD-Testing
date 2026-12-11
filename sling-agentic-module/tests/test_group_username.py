from src.services.finder.group_store import username_or_generate


def test_provided_username_kept_and_trimmed():
    assert username_or_generate("  Aisha  ", existing=set(), seed=0) == "Aisha"


def test_blank_generates_handle_unique():
    a = username_or_generate("", existing=set(), seed=0)
    assert a and a != ""
    b = username_or_generate("", existing={a}, seed=0)
    assert b != a


def test_long_username_capped():
    assert len(username_or_generate("x" * 100, existing=set(), seed=0)) <= 24

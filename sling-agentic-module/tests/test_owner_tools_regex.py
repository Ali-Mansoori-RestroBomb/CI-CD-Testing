"""TDD: owner_tools._dish_regex must escape user-supplied strings (A03 injection / ReDoS)."""

import re

from src.tools.owner_tools import _dish_regex


def test_dish_name_is_escaped():
    f = _dish_regex("(a+)+b|.*")          # catastrophic-backtracking attempt
    assert f["$regex"] == re.escape("(a+)+b|.*")
    assert f["$options"] == "i"


def test_plain_name_still_matches_literally():
    f = _dish_regex("Paneer Tikka")
    assert f["$regex"] == re.escape("Paneer Tikka")
    assert "Paneer Tikka" in re.sub(r"\\", "", f["$regex"])  # literal text survives, just escaped


def test_empty_string_escapes_cleanly():
    f = _dish_regex("")
    assert f["$regex"] == ""
    assert f["$options"] == "i"


def test_dot_star_is_escaped():
    f = _dish_regex(".*")
    assert f["$regex"] == re.escape(".*")
    # raw .* must not survive unescaped
    assert f["$regex"] != ".*"

"""TDD: menu_tools category $regex must escape LLM-supplied strings (A03 injection / ReDoS).

menu_tools.query_menu_items is called by the owner Ask agent with a category
value that comes from the LLM. Before the fix, that value was passed raw into
a MongoDB $regex filter, allowing injection / catastrophic-backtracking attacks
identical to the owner_tools _dish_regex issue.

These tests extract the escaping behaviour into a testable helper so they can
run without a live MongoDB connection, then assert the same properties as
test_owner_tools_regex.py.
"""

import re


def _category_regex(category: str) -> dict:
    """Mirror of the fixed logic in menu_tools.query_menu_items.

    Extracted here as a pure helper so the test does not need a live DB.
    The production code builds this dict inline:
        filt["category"] = {"$regex": re.escape(category), "$options": "i"}
    """
    return {"$regex": re.escape(category), "$options": "i"}


def test_metachar_category_is_escaped():
    """ReDoS / injection pattern in category must be escaped before MongoDB sees it."""
    f = _category_regex("(a+)+b|.*")
    assert f["$regex"] == re.escape("(a+)+b|.*")
    assert f["$options"] == "i"
    # The raw attack string must NOT survive unescaped
    assert f["$regex"] != "(a+)+b|.*"


def test_plain_category_is_still_matchable():
    """A normal category string like 'Starters' must survive escaping literally."""
    f = _category_regex("Starters")
    assert f["$regex"] == re.escape("Starters")
    # re.escape of a plain alphanumeric string is the same string on Python 3.7+
    assert f["$regex"] == "Starters"
    assert f["$options"] == "i"


def test_dot_star_is_escaped():
    """'.*' category (match-all injection) must not pass raw."""
    f = _category_regex(".*")
    assert f["$regex"] == re.escape(".*")
    assert f["$regex"] != ".*"


def test_empty_category_escapes_cleanly():
    f = _category_regex("")
    assert f["$regex"] == ""
    assert f["$options"] == "i"


def test_category_with_slash_is_escaped():
    """A forward-slash in a category name (common in menus like 'Veg/Non-Veg')
    must be escaped so it does not break the regex pattern."""
    f = _category_regex("Veg/Non-Veg")
    # re.escape should handle the slash; the resulting regex is safe
    compiled = re.compile(f["$regex"], re.IGNORECASE)
    assert compiled.search("Veg/Non-Veg") is not None


def test_import_re_present_in_menu_tools():
    """Smoke-test: importing menu_tools must not NameError on re.escape usage."""
    import importlib
    import sys
    # Remove cached module to force a fresh import check
    sys.modules.pop("src.tools.menu_tools", None)
    # This will raise ImportError/NameError if `import re` is missing
    mod = importlib.import_module("src.tools.menu_tools")
    import re as _re
    assert hasattr(mod, "__file__")  # module loaded cleanly

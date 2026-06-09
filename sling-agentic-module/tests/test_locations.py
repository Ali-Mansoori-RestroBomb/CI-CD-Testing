from src.services.finder.locations import resolve_location, normalize_alias

KNOWN = [
    "bandra west", "bandra east", "bandra kurla complex", "andheri west",
    "andheri east", "lokhandwala", "lower parel", "parel", "colaba",
    "fort", "juhu", "powai", "matunga", "dadar", "worli", "khar",
]


def test_alias_bkc_to_bandra_kurla():
    assert normalize_alias("bkc") == "bandra kurla complex"
    r = resolve_location("bkc", KNOWN)
    assert r["status"] == "resolved" and r["area"] == "bandra kurla complex"


def test_alias_sobo_and_town():
    assert resolve_location("sobo", KNOWN)["status"] == "resolved"
    assert resolve_location("town", KNOWN)["status"] == "resolved"


def test_exact_known_area():
    r = resolve_location("lokhandwala", KNOWN)
    assert r["status"] == "resolved" and r["area"] == "lokhandwala"


def test_substring_subarea():
    r = resolve_location("bandra west", KNOWN)
    assert r["status"] == "resolved" and r["area"] == "bandra west"


def test_typo_fuzzy_resolves():
    r = resolve_location("andehri west", KNOWN)
    assert r["status"] == "resolved" and "andheri" in r["area"]


def test_ambiguous_returns_options():
    r = resolve_location("parel", KNOWN)
    assert r["status"] in ("resolved", "ambiguous")
    if r["status"] == "ambiguous":
        assert "parel" in " ".join(r["options"]).lower()


def test_unknown_returns_unknown():
    r = resolve_location("zzzznowhere", KNOWN)
    assert r["status"] == "unknown"


def test_empty_is_unknown():
    assert resolve_location("", KNOWN)["status"] == "unknown"

from src.services.finder import cost_guard as cg


def test_budget_allows_then_blocks():
    store = {"n": 0}
    def inc(k, by): store["n"] += by; return store["n"]
    g = cg.CostGuard(daily_token_budget=1000, _incr=inc, _get=lambda k: store["n"])
    assert g.allow() is True          # under budget
    g.record(900)
    assert g.allow() is True          # 900 < 1000
    g.record(200)                     # now 1100
    assert g.allow() is False         # over → block (caller degrades)


def test_fail_open_on_counter_error():
    def boom(k): raise RuntimeError("redis down")
    g = cg.CostGuard(daily_token_budget=1000, _get=boom, _incr=lambda k, by: None)
    assert g.allow() is True          # counter error must NOT break the app (fail-open)


def test_dynamic_day_key_no_baking(monkeypatch):
    """Fix 1: guard with no key override must read _day_key() dynamically on each
    allow()/record() call, not bake the key at __init__ time."""
    calls = []

    # Patch the module-level _day_key so we control what it returns
    monkeypatch.setattr(cg, "_day_key", lambda: "finder:llm:tokens:TESTDAY")

    store = {"n": 0}
    def inc(k, by):
        calls.append(("incr", k))
        store["n"] += by
        return store["n"]
    def get(k):
        calls.append(("get", k))
        return store["n"]

    # Construct *after* monkeypatching — __init__ must NOT freeze the key
    g = cg.CostGuard(daily_token_budget=9999, _incr=inc, _get=get)

    g.allow()
    g.record(10)

    # Every call must have used the patched day-key value, not an old baked one
    for _, used_key in calls:
        assert used_key == "finder:llm:tokens:TESTDAY", (
            f"allow/record used stale baked key; expected dynamic key, got {used_key!r}"
        )

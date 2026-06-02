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

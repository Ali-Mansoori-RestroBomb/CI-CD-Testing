from src.services.finder.orchestrator import _build_reclog_payload
from src.models.finder import StructuredQuery
import src.services.finder.insights as ins


def _q():
    return StructuredQuery(raw="biryani in bandra", language="en")


def test_reclog_payload_includes_join_keys():
    p = _build_reclog_payload(
        device_id="dev1", session_id="sess1", q=_q(), candidates=[{"finderSlug": "a"}],
        pick_slug="a", backup_slugs=["b"], scores={"a": 1.0}, confidence="verified",
        no_match=False,
    )
    assert p["device_id"] == "dev1"
    assert p["session_id"] == "sess1"
    assert p["chosen_id"] == "a"
    assert p["candidate_ids"] == ["a"]
    assert "no_match" not in p


def test_reclog_payload_marks_no_match():
    p = _build_reclog_payload(
        device_id="d", session_id=None, q=_q(), candidates=[], pick_slug=None,
        backup_slugs=[], scores={}, confidence="no_match", no_match=True,
    )
    assert p["no_match"] is True
    assert p["session_id"] is None


class _FakeRpc:
    def __init__(self, store): self.store = store
    def execute(self):
        class R: pass
        r = R(); r.data = self.store["data"]; return r


class _FakeSb:
    def __init__(self, data=None, raise_=False):
        self.calls = []; self._data = data if data is not None else {"x": 1}; self._raise = raise_
    def rpc(self, name, params):
        self.calls.append((name, params))
        if self._raise: raise RuntimeError("boom")
        return _FakeRpc({"data": self._data})


async def test_section_calls_named_rpc_with_days(monkeypatch):
    fake = _FakeSb(data={"dau": 5})
    monkeypatch.setattr("src.services.finder.analytics_store.store_backend", lambda: "supabase")
    monkeypatch.setattr(ins, "_sb", lambda: fake)
    out = await ins.overview(days=7)
    assert fake.calls == [("finder_fn_overview", {"days": 7})]
    assert out == {"dau": 5}


async def test_section_degrades_on_error(monkeypatch):
    monkeypatch.setattr("src.services.finder.analytics_store.store_backend", lambda: "supabase")
    monkeypatch.setattr(ins, "_sb", lambda: _FakeSb(raise_=True))
    out = await ins.overview(days=30)
    assert out == {} or "error" in out  # empty/{error} default, never raises

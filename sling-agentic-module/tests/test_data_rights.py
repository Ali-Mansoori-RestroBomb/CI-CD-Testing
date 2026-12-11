"""Tests for DPDP data-subject export + delete (device-scoped).

Schema facts verified from migrations:
  finder_users            — device_id column (direct)
  finder_feedback_events  — user_id FK to finder_users (NOT device_id)
  finder_recommendation_log — user_id FK to finder_users (NOT device_id)
  finder_events           — device_id column (direct)
  MongoDB finder_sessions — deviceId field
"""
import pytest
import src.services.finder.data_rights as dr


@pytest.fixture(autouse=True)
def _pin_supabase_backend(monkeypatch):
    """These tests exercise the Supabase path; pin the store so the default
    (mongo) doesn't route delete/export to the Mongo branch."""
    monkeypatch.setenv("FINDER_ANALYTICS_STORE", "supabase")


# ── Fake Supabase infrastructure ──────────────────────────────────────────────


class FakeQuery:
    """Tracks call chain and returns canned data."""

    def __init__(self, rows: list[dict], sink: dict):
        self._rows = rows
        self._sink = sink
        self._eq_pairs: list[tuple] = []
        self._mode = "select"

    def select(self, *a):
        self._mode = "select"
        return self

    def delete(self):
        self._mode = "delete"
        return self

    def eq(self, col: str, val):
        self._eq_pairs.append((col, val))
        return self

    def execute(self):
        if self._mode == "delete":
            self._sink["deleted"] = True
            self._sink["eq_pairs"] = self._eq_pairs

            class R:
                data = []

            return R()

        # For select: filter rows by all eq constraints
        matched = list(self._rows)
        for col, val in self._eq_pairs:
            matched = [r for r in matched if r.get(col) == val]

        class R:
            pass

        r = R()
        r.data = matched
        return r


class FakeSB:
    def __init__(self, data: dict[str, list[dict]]):
        self.data = data
        self.sinks: dict[str, dict] = {}

    def table(self, name: str) -> FakeQuery:
        self.sinks.setdefault(name, {})
        return FakeQuery(self.data.get(name, []), self.sinks[name])


# ── Fake Mongo infrastructure ─────────────────────────────────────────────────


class FakeCollection:
    """Minimal async Mongo collection stand-in."""

    def __init__(self, docs: list[dict] | None = None):
        self.docs = docs or []
        self.deleted_filters: list[dict] = []

    async def delete_many(self, filt: dict):
        self.deleted_filters.append(filt)

        class R:
            deleted_count = 0

        return R()


class FakeDB:
    def __init__(self, collections: dict[str, FakeCollection] | None = None):
        self._cols: dict[str, FakeCollection] = collections or {}

    def __getattr__(self, name: str) -> FakeCollection:
        if name.startswith("_"):
            raise AttributeError(name)
        return self._cols.setdefault(name, FakeCollection())


# ── Helpers ───────────────────────────────────────────────────────────────────


def _make_sb_with_user(device_id: str = "d1") -> FakeSB:
    """Standard Supabase fixture: d1 maps to UUID uuid-d1."""
    return FakeSB(
        {
            "finder_users": [
                {"id": "uuid-d1", "device_id": "d1", "score": 5},
                {"id": "uuid-d2", "device_id": "d2", "score": 0},
            ],
            "finder_feedback_events": [
                {"id": 1, "user_id": "uuid-d1", "type": "tag"},
                {"id": 2, "user_id": "uuid-d2", "type": "share"},
            ],
            "finder_recommendation_log": [
                {"id": 10, "user_id": "uuid-d1", "raw_query": "biryani"},
                {"id": 11, "user_id": "uuid-d2", "raw_query": "pizza"},
            ],
            "finder_events": [
                {"id": 100, "device_id": "d1", "event_type": "search"},
                {"id": 101, "device_id": "d2", "event_type": "results"},
            ],
        }
    )


# ── export tests ──────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_export_contains_device_id(monkeypatch):
    sb = _make_sb_with_user()
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    out = await dr.export_device_data("d1")
    assert out["device_id"] == "d1"


@pytest.mark.asyncio
async def test_export_finder_users_direct_device_id(monkeypatch):
    """finder_users is queried by device_id directly."""
    sb = _make_sb_with_user()
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    out = await dr.export_device_data("d1")
    assert len(out["finder_users"]) == 1
    assert out["finder_users"][0]["device_id"] == "d1"


@pytest.mark.asyncio
async def test_export_finder_events_direct_device_id(monkeypatch):
    """finder_events is queried by device_id directly."""
    sb = _make_sb_with_user()
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    out = await dr.export_device_data("d1")
    assert len(out["finder_events"]) == 1
    assert out["finder_events"][0]["device_id"] == "d1"


@pytest.mark.asyncio
async def test_export_feedback_resolved_via_user_id(monkeypatch):
    """finder_feedback_events is queried via resolved user_id (FK)."""
    sb = _make_sb_with_user()
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    out = await dr.export_device_data("d1")
    assert len(out["finder_feedback_events"]) == 1
    assert out["finder_feedback_events"][0]["user_id"] == "uuid-d1"


@pytest.mark.asyncio
async def test_export_reclog_resolved_via_user_id(monkeypatch):
    """finder_recommendation_log is queried via resolved user_id (FK)."""
    sb = _make_sb_with_user()
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    out = await dr.export_device_data("d1")
    assert len(out["finder_recommendation_log"]) == 1
    assert out["finder_recommendation_log"][0]["user_id"] == "uuid-d1"


@pytest.mark.asyncio
async def test_export_no_cross_contamination(monkeypatch):
    """d2's rows must not appear in d1's export."""
    sb = _make_sb_with_user()
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    out = await dr.export_device_data("d1")
    for tbl in ("finder_users", "finder_events", "finder_feedback_events", "finder_recommendation_log"):
        for row in out[tbl]:
            assert "d2" not in str(row), f"d2 data leaked into {tbl}"


@pytest.mark.asyncio
async def test_export_unknown_device_returns_empty_tables(monkeypatch):
    """A device_id with no rows gets empty lists, not errors."""
    sb = _make_sb_with_user()
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    out = await dr.export_device_data("does-not-exist")
    assert out["device_id"] == "does-not-exist"
    for tbl in ("finder_users", "finder_events", "finder_feedback_events", "finder_recommendation_log"):
        assert out[tbl] == [], f"{tbl} should be empty for unknown device"


@pytest.mark.asyncio
async def test_export_partial_on_supabase_error(monkeypatch):
    """If Supabase is unavailable, export returns empty tables instead of 500."""

    def broken_sb():
        raise RuntimeError("supabase down")

    monkeypatch.setattr(dr, "_sb", broken_sb)
    out = await dr.export_device_data("d1")
    assert out["device_id"] == "d1"
    for tbl in ("finder_users", "finder_events", "finder_feedback_events", "finder_recommendation_log"):
        assert out[tbl] == []


# ── delete tests ──────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_delete_issues_direct_device_id_deletes(monkeypatch):
    """finder_users and finder_events must be deleted by device_id."""
    sb = _make_sb_with_user()
    fake_db = FakeDB()
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    monkeypatch.setattr(dr, "_get_db", lambda: fake_db)

    result = await dr.delete_device_data("d1")

    assert result["ok"] is True
    # finder_users deleted by device_id
    assert sb.sinks["finder_users"].get("deleted") is True
    users_eq = sb.sinks["finder_users"].get("eq_pairs", [])
    assert ("device_id", "d1") in users_eq, "finder_users must be deleted by device_id"

    # finder_events deleted by device_id
    assert sb.sinks["finder_events"].get("deleted") is True
    events_eq = sb.sinks["finder_events"].get("eq_pairs", [])
    assert ("device_id", "d1") in events_eq, "finder_events must be deleted by device_id"


@pytest.mark.asyncio
async def test_delete_feedback_and_reclog_by_user_id(monkeypatch):
    """finder_feedback_events + finder_recommendation_log deleted via user_id FK."""
    sb = _make_sb_with_user()
    fake_db = FakeDB()
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    monkeypatch.setattr(dr, "_get_db", lambda: fake_db)

    await dr.delete_device_data("d1")

    # Both FK tables must have been deleted
    assert sb.sinks["finder_feedback_events"].get("deleted") is True
    fe_eq = sb.sinks["finder_feedback_events"].get("eq_pairs", [])
    assert ("user_id", "uuid-d1") in fe_eq, "feedback_events must use user_id"

    assert sb.sinks["finder_recommendation_log"].get("deleted") is True
    rl_eq = sb.sinks["finder_recommendation_log"].get("eq_pairs", [])
    assert ("user_id", "uuid-d1") in rl_eq, "recommendation_log must use user_id"


@pytest.mark.asyncio
async def test_delete_mongo_sessions(monkeypatch):
    """Mongo finder_sessions must be deleted by deviceId."""
    sb = _make_sb_with_user()
    sessions_col = FakeCollection(docs=[{"sessionId": "s1", "deviceId": "d1"}])
    fake_db = FakeDB({"finder_sessions": sessions_col})
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    monkeypatch.setattr(dr, "_get_db", lambda: fake_db)

    await dr.delete_device_data("d1")

    assert len(sessions_col.deleted_filters) == 1
    assert sessions_col.deleted_filters[0] == {"deviceId": "d1"}


@pytest.mark.asyncio
async def test_delete_no_user_row_still_deletes_events(monkeypatch):
    """If device has no finder_users row, events/sessions still get cleaned up."""
    sb = FakeSB(
        {
            "finder_users": [],  # no row for this device
            "finder_feedback_events": [],
            "finder_recommendation_log": [],
            "finder_events": [{"id": 99, "device_id": "ghost"}],
        }
    )
    fake_db = FakeDB()
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    monkeypatch.setattr(dr, "_get_db", lambda: fake_db)

    result = await dr.delete_device_data("ghost")
    assert result["ok"] is True
    # finder_events should still be deleted
    assert sb.sinks["finder_events"].get("deleted") is True


@pytest.mark.asyncio
async def test_delete_idempotent(monkeypatch):
    """Deleting the same device twice must not raise."""
    sb = _make_sb_with_user()
    fake_db = FakeDB()
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    monkeypatch.setattr(dr, "_get_db", lambda: fake_db)

    r1 = await dr.delete_device_data("d1")
    # Run again with same (now-empty) sb — still ok
    r2 = await dr.delete_device_data("d1")
    assert r1["ok"] is True
    assert r2["ok"] is True


@pytest.mark.asyncio
async def test_delete_result_structure(monkeypatch):
    """Result dict must have ok=True and a 'deleted' key per table."""
    sb = _make_sb_with_user()
    fake_db = FakeDB()
    monkeypatch.setattr(dr, "_sb", lambda: sb)
    monkeypatch.setattr(dr, "_get_db", lambda: fake_db)

    result = await dr.delete_device_data("d1")
    assert result["ok"] is True
    assert "deleted" in result
    for tbl in ("finder_users", "finder_feedback_events", "finder_recommendation_log", "finder_events"):
        assert tbl in result["deleted"], f"'{tbl}' missing from result['deleted']"


# ── Mongo backend path (FINDER_ANALYTICS_STORE=mongo) ────────────────────────


class _MongoCursor:
    def __init__(self, docs):
        self._docs = docs

    def __aiter__(self):
        async def gen():
            for d in self._docs:
                yield d
        return gen()


class _MongoColl:
    def __init__(self, docs=None):
        self.docs = list(docs or [])
        self.deleted_filters = []

    def find(self, filt):
        return _MongoCursor([dict(d) for d in self.docs if all(d.get(k) == v for k, v in filt.items())])

    async def delete_many(self, filt):
        self.deleted_filters.append(filt)
        self.docs = [d for d in self.docs if not all(d.get(k) == v for k, v in filt.items())]

        class R:
            deleted_count = 0
        return R()


class _MongoDB:
    """Item-access DB (db[coll]) matching analytics_store._db()."""
    def __init__(self, cols=None):
        self._cols = cols or {}

    def __getitem__(self, name):
        return self._cols.setdefault(name, _MongoColl())


@pytest.fixture
def _mongo_db(monkeypatch):
    from src.services.finder import analytics_store
    db = _MongoDB({
        analytics_store.USERS: _MongoColl([
            {"deviceId": "d1", "_id": "x1"}, {"deviceId": "d2", "_id": "x2"},
        ]),
        analytics_store.FEEDBACK: _MongoColl([
            {"deviceId": "d1", "type": "tag", "_id": "f1"},
            {"deviceId": "d2", "type": "share", "_id": "f2"},
        ]),
        analytics_store.RECLOG: _MongoColl([{"deviceId": "d1", "rawQuery": "biryani", "_id": "r1"}]),
        analytics_store.EVENTS: _MongoColl([
            {"deviceId": "d1", "eventType": "search_submitted", "_id": "e1"},
            {"deviceId": "d2", "eventType": "restaurant_viewed", "_id": "e2"},
        ]),
    })
    monkeypatch.setenv("FINDER_ANALYTICS_STORE", "mongo")
    monkeypatch.setattr(analytics_store, "_db", lambda: db)
    return db


@pytest.mark.asyncio
async def test_export_mongo_reads_by_device_id(_mongo_db):
    out = await dr.export_device_data("d1")
    assert out["device_id"] == "d1"
    assert len(out["finder_users"]) == 1
    assert len(out["finder_events"]) == 1
    assert out["finder_events"][0]["eventType"] == "search_submitted"
    assert "_id" not in out["finder_events"][0]          # mongo _id stripped
    # no cross-contamination from d2
    for tbl in ("finder_users", "finder_events", "finder_feedback_events", "finder_recommendation_log"):
        for row in out[tbl]:
            assert "d2" not in str(row)


@pytest.mark.asyncio
async def test_delete_mongo_purges_all_four_collections(_mongo_db):
    from src.services.finder import analytics_store as A
    result = await dr.delete_device_data("d1")
    assert result["ok"] is True
    for coll in (A.USERS, A.FEEDBACK, A.RECLOG, A.EVENTS):
        assert {"deviceId": "d1"} in _mongo_db[coll].deleted_filters
    # d1 gone, d2 untouched
    assert all(d["deviceId"] != "d1" for d in _mongo_db[A.EVENTS].docs)
    assert any(d["deviceId"] == "d2" for d in _mongo_db[A.EVENTS].docs)

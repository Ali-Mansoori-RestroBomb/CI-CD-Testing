import pytest
from src.services.finder import analytics_store as A


def test_store_mongo_default():
    assert A.store_backend() == "mongo"


def test_store_supabase_when_flagged(monkeypatch):
    monkeypatch.setenv("FINDER_ANALYTICS_STORE", "supabase")
    assert A.store_backend() == "supabase"


def test_collection_names():
    assert A.EVENTS == "finder_events"
    assert A.RECLOG == "finder_recommendation_log"
    assert A.FEEDBACK == "finder_feedback_events"
    assert A.USERS == "finder_users"


class FakeColl:
    """Minimal async Mongo collection for unit tests."""
    def __init__(self):
        self.docs = []
    async def insert_many(self, rows, **k):
        self.docs.extend(rows)
        return type("R", (), {"inserted_ids": list(range(len(rows)))})()
    async def insert_one(self, row, **k):
        self.docs.append(row)
        return type("R", (), {"inserted_id": len(self.docs)})()
    async def create_index(self, *a, **k):
        return None


class FakeDB:
    def __init__(self):
        self._c = {}
    def __getitem__(self, name):
        return self._c.setdefault(name, FakeColl())


@pytest.fixture
def fakedb(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(A, "_db", lambda: db)
    return db


@pytest.mark.asyncio
async def test_record_events_inserts_with_createdat(fakedb):
    n = await A.record_events([
        {"eventType": "search_submitted", "deviceId": "d1", "props": {}},
        {"eventType": "restaurant_viewed", "deviceId": "d1", "restaurantId": "r1"},
    ])
    assert n == 2
    docs = fakedb[A.EVENTS].docs
    assert docs[0]["eventType"] == "search_submitted"
    assert "createdAt" in docs[0]            # stamped automatically


@pytest.mark.asyncio
async def test_record_events_empty_is_noop(fakedb):
    assert await A.record_events([]) == 0


@pytest.mark.asyncio
async def test_log_recommendation_inserts(fakedb):
    rid = await A.log_recommendation({
        "deviceId": "d1", "sessionId": "s1", "rawQuery": "biryani",
        "queryStruct": {"area": "Bandra", "cuisine_tokens": ["biryani"]},
        "confidence": "public-only", "noMatch": False,
        "candidateIds": ["r1", "r2"], "chosenId": "r1", "backupIds": ["r2"], "scores": {},
    })
    assert rid is not None
    doc = fakedb[A.RECLOG].docs[0]
    assert doc["rawQuery"] == "biryani" and "createdAt" in doc


@pytest.mark.asyncio
async def test_unknown_event_type_accepted_and_tagged(fakedb):
    await A.record_events([{"eventType": "brand_new_event_xyz", "deviceId": "d1"}])
    doc = fakedb[A.EVENTS].docs[0]
    assert doc["eventType"] == "brand_new_event_xyz"
    assert doc["props"].get("unknown_type") is True


class _AggCursor:
    def __init__(self, rows):
        self._rows = rows
    async def to_list(self, n):
        return self._rows[:n]


class AggColl(FakeColl):
    """FakeColl that answers aggregate() from a canned per-pipeline result."""
    def __init__(self, agg_rows=None):
        super().__init__()
        self._agg_rows = agg_rows or []
    def aggregate(self, pipeline):
        return _AggCursor(self._agg_rows)


@pytest.mark.asyncio
async def test_first_party_distinct_users(monkeypatch):
    db = FakeDB()
    db._c[A.FEEDBACK] = AggColl([{"_id": "slug-a", "n": 3}, {"_id": "slug-b", "n": 1}])
    monkeypatch.setattr(A, "_db", lambda: db)
    out = await A.first_party_distinct_users(["slug-a", "slug-b", "slug-c"])
    assert out == {"slug-a": 3, "slug-b": 1}


@pytest.mark.asyncio
async def test_first_party_distinct_users_empty():
    assert await A.first_party_distinct_users([]) == {}


@pytest.mark.asyncio
async def test_tag_counts_30d(monkeypatch):
    db = FakeDB()
    db._c[A.FEEDBACK] = AggColl([{"_id": "slug-a", "n": 7}])
    monkeypatch.setattr(A, "_db", lambda: db)
    out = await A.tag_counts_30d(["slug-a", "slug-b"])
    assert out == {"slug-a": 7}


@pytest.mark.asyncio
async def test_device_score_summary(monkeypatch):
    db = FakeDB()
    db._c[A.FEEDBACK] = AggColl([{"_id": "tag", "n": 3}, {"_id": "share", "n": 2}])
    monkeypatch.setattr(A, "_db", lambda: db)
    out = await A.device_score_summary("d1")
    assert out["tag"] == 3 and out["share"] == 2 and out["return"] == 0
    assert out["score"] == 5            # running score = total feedback rows


@pytest.mark.asyncio
async def test_device_score_summary_empty_device():
    assert (await A.device_score_summary(""))["score"] == 0


@pytest.mark.asyncio
async def test_prefetch_first_party_mongo_populates_cache(monkeypatch):
    from src.services.finder import scoring
    db = FakeDB()
    db._c[A.FEEDBACK] = AggColl([{"_id": "slug-a", "n": 30}])
    monkeypatch.setattr(A, "_db", lambda: db)
    scoring._fp_cache.clear()
    await scoring.prefetch_first_party_mongo(["slug-a"])
    # value formula min(3.0, distinct/10): 30 distinct → capped at 3.0
    assert scoring._fp_cache["slug-a"][0] == 3.0


@pytest.mark.asyncio
async def test_record_events_supabase_path(monkeypatch):
    monkeypatch.setenv("FINDER_ANALYTICS_STORE", "supabase")
    called = {}

    def fake_sync(rows):
        called["rows"] = rows
        return len(rows)

    monkeypatch.setattr("src.services.finder.events.record_events_sync", fake_sync)
    n = await A.record_events([{"eventType": "x", "deviceId": "d"}])
    assert n == 1 and called["rows"]    # routed to the legacy Supabase writer


def test_coerce_dt_parses_strings_and_keeps_datetimes():
    import datetime as dt
    assert isinstance(A._coerce_dt("2026-06-15T08:14:11.391585+00:00"), dt.datetime)
    assert isinstance(A._coerce_dt("2026-06-15T08:14:11Z"), dt.datetime)   # Z suffix
    assert isinstance(A._coerce_dt(None), dt.datetime)                     # missing → now
    assert isinstance(A._coerce_dt("not-a-date"), dt.datetime)            # garbage → now
    d = dt.datetime(2026, 1, 1, tzinfo=dt.timezone.utc)
    assert A._coerce_dt(d) is d                                            # datetime passes through


@pytest.mark.asyncio
async def test_record_events_coerces_string_createdat(fakedb):
    # the /events route sends created_at as an ISO STRING; stored as a string it
    # would be invisible to every date-windowed dashboard + the TTL index.
    import datetime as dt
    await A.record_events([{
        "event_type": "search_submitted", "device_id": "d1",
        "created_at": "2026-06-15T08:14:11.391585+00:00",
    }])
    doc = fakedb[A.EVENTS].docs[0]
    assert isinstance(doc["createdAt"], dt.datetime)
    assert doc["createdAt"].year == 2026 and doc["createdAt"].month == 6


@pytest.mark.asyncio
async def test_log_recommendation_coerces_string_createdat(fakedb):
    import datetime as dt
    await A.log_recommendation({"deviceId": "d1", "rawQuery": "biryani",
                                "createdAt": "2026-06-15T08:14:11+00:00"})
    assert isinstance(fakedb[A.RECLOG].docs[0]["createdAt"], dt.datetime)


@pytest.mark.asyncio
async def test_record_events_normalizes_snake_case(fakedb):
    # the /events route builds snake_case rows (old Supabase schema); they MUST
    # be stored camelCase or every dashboard (which reads camelCase) misses them.
    await A.record_events([{
        "event_type": "restaurant_viewed", "device_id": "d1", "session_id": "s1",
        "restaurant_id": "r1", "result_position": 2, "props": {},
    }])
    doc = fakedb[A.EVENTS].docs[0]
    assert doc["eventType"] == "restaurant_viewed" and doc["deviceId"] == "d1"
    assert doc["sessionId"] == "s1" and doc["restaurantId"] == "r1"
    assert doc["resultPosition"] == 2
    assert "event_type" not in doc and "device_id" not in doc

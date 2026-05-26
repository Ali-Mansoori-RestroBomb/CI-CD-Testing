import pytest
from mongomock_motor import AsyncMongoMockClient
from src.services.finder.catalog import candidate_filter, _build_query
from src.models.finder import StructuredQuery


@pytest.fixture
def mock_db():
    client = AsyncMongoMockClient()
    return client["restrobomb"]


def _doc(**overrides):
    base = {
        "finderSlug": "test-bandra-1",
        "name": "Test",
        "city": "mumbai",
        "area": "Bandra West",
        "geo": {"type": "Point", "coordinates": [72.83, 19.06]},
        "cuisines": ["Asian"],
        "priceBand": "mid",
        "dietary": ["non-veg"],
        "status": "active",
        "openHours": [],
        "attributes": {"enrichment": {"confidence": 0.7}},
    }
    base.update(overrides)
    return base


@pytest.mark.asyncio
async def test_candidate_filter_returns_matching(mock_db):
    await mock_db.finderrestaurants.insert_many([
        _doc(finderSlug="match-1", cuisines=["Asian"], priceBand="mid"),
        _doc(finderSlug="reject-cuisine", cuisines=["Italian"], priceBand="mid"),
        _doc(finderSlug="reject-price", cuisines=["Asian"], priceBand="premium"),
    ])
    q = StructuredQuery(raw="x", cuisine=["Asian"], budget_band="mid", area="Bandra West")
    results = await candidate_filter(mock_db, q)
    slugs = [r["finderSlug"] for r in results]
    assert "match-1" in slugs
    assert "reject-cuisine" not in slugs
    assert "reject-price" not in slugs


def test_build_query_dietary_hard_constraint():
    q = StructuredQuery(raw="x", dietary=["veg"])
    m = _build_query(q)
    assert "veg" in m["dietary"]["$in"]


def test_build_query_no_cuisine_means_any():
    q = StructuredQuery(raw="x")
    m = _build_query(q)
    assert "cuisines" not in m

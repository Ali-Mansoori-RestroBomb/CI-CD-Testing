"""Unit tests for finder name search (deep-dive P2, Task 1).

Tests the QUERY SHAPE (incl. the Google-source filter), the result mapping
to the public {slug,name,area,rating,photoUrl,priceBand} shape, and the
empty-guard. Atlas's fuzzy behavior itself is out of scope here.
"""
import json

import pytest

from src.services.finder.name_search import search_restaurants, _to_result


class FakeCursor:
    def __init__(self, items):
        self.items = items

    async def to_list(self, length):
        return self.items


class FakeColl:
    """Captures the pipeline passed to .aggregate so we can assert its shape."""

    def __init__(self, docs):
        self.docs = docs
        self.last_pipeline = None
        self.aggregate_called = False

    def aggregate(self, pipeline):
        self.aggregate_called = True
        self.last_pipeline = pipeline
        return FakeCursor(self.docs)


GOOGLE_DOC = {
    "finderSlug": "bastian-bandra-ChIJabc",
    "name": "Bastian",
    "area": "Bandra West",
    "priceBand": "premium",
    "sources": {"google": {"rating": 4.5, "photoUrls": ["https://img/0.jpg", "https://img/1.jpg"]}},
}


@pytest.mark.asyncio
async def test_returns_public_shape():
    coll = FakeColl([GOOGLE_DOC])
    out = await search_restaurants(coll, "bastien", limit=8)
    assert out == [
        {
            "slug": "bastian-bandra-ChIJabc",
            "name": "Bastian",
            "area": "Bandra West",
            "rating": 4.5,
            "photoUrl": "https://img/0.jpg",
            "priceBand": "premium",
        }
    ]


@pytest.mark.asyncio
async def test_empty_query_returns_empty_without_db():
    coll = FakeColl([GOOGLE_DOC])
    out = await search_restaurants(coll, "", limit=8)
    assert out == []
    assert coll.aggregate_called is False


@pytest.mark.asyncio
async def test_one_char_query_returns_empty_without_db():
    coll = FakeColl([GOOGLE_DOC])
    out = await search_restaurants(coll, "b", limit=8)
    assert out == []
    assert coll.aggregate_called is False


@pytest.mark.asyncio
async def test_whitespace_query_returns_empty_without_db():
    coll = FakeColl([GOOGLE_DOC])
    out = await search_restaurants(coll, "   ", limit=8)
    assert out == []
    assert coll.aggregate_called is False


@pytest.mark.asyncio
async def test_pipeline_includes_google_source_filter():
    """The issued aggregation MUST filter to Google-sourced docs so thin
    OSM-only stubs/dups never surface."""
    coll = FakeColl([GOOGLE_DOC])
    await search_restaurants(coll, "bastien", limit=8)
    pipeline = coll.last_pipeline
    assert pipeline is not None
    # Serialize the whole pipeline and assert a stage constrains sources.google
    # to exist. We check the structural presence of a $match with $exists True.
    blob = json.dumps(pipeline)
    assert "sources.google" in blob, pipeline
    assert "$exists" in blob, pipeline
    # The google filter must be a $match stage (post-$search), not just a project.
    match_stages = [s for s in pipeline if "$match" in s]
    assert match_stages, "expected a $match stage filtering google-sourced docs"
    google_match = any(
        "sources.google" in json.dumps(s["$match"]) and "$exists" in json.dumps(s["$match"])
        for s in match_stages
    )
    assert google_match, match_stages


@pytest.mark.asyncio
async def test_pipeline_has_search_limit_and_project():
    coll = FakeColl([GOOGLE_DOC])
    await search_restaurants(coll, "bastien", limit=5)
    pipeline = coll.last_pipeline
    stages = [list(s.keys())[0] for s in pipeline]
    assert "$search" in stages
    assert "$limit" in stages
    assert "$project" in stages
    # $limit honours the requested limit
    limit_stage = next(s for s in pipeline if "$limit" in s)
    assert limit_stage["$limit"] == 5
    # $search targets the named index + autocomplete on name with fuzzy
    search_stage = next(s for s in pipeline if "$search" in s)["$search"]
    assert search_stage["index"] == "finder_name_search"
    assert search_stage["autocomplete"]["path"] == "name"
    assert search_stage["autocomplete"]["query"] == "bastien"
    assert "fuzzy" in search_stage["autocomplete"]


@pytest.mark.asyncio
async def test_defensive_on_missing_fields():
    coll = FakeColl([{"name": "Mystery Diner"}])  # no slug, no google, no area
    out = await search_restaurants(coll, "myst", limit=8)
    assert out == [
        {
            "slug": None,
            "name": "Mystery Diner",
            "area": None,
            "rating": None,
            "photoUrl": None,
            "priceBand": None,
        }
    ]


def test_to_result_handles_empty_photos():
    d = {"finderSlug": "x", "name": "X", "sources": {"google": {"rating": 3.9, "photoUrls": []}}}
    r = _to_result(d)
    assert r["photoUrl"] is None
    assert r["rating"] == 3.9


def test_to_result_handles_none_sources():
    d = {"finderSlug": "x", "name": "X", "sources": None}
    r = _to_result(d)
    assert r["rating"] is None
    assert r["photoUrl"] is None

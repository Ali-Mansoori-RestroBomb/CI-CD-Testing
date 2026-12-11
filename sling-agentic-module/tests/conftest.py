"""Shared fixtures for brain integration tests.

Uses FastAPI TestClient against the real app with mocked database layers.
Tests verify routes → orchestrators → response shapes without requiring
live MongoDB/Supabase/Anthropic connections.
"""

from __future__ import annotations

import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

try:
    from fastapi.testclient import TestClient
except ModuleNotFoundError:
    # FastAPI not installed (e.g., unit tests only); skip integration fixtures
    TestClient = None


# --- Fake MongoDB -----------------------------------------------------------

class FakeCursor:
    """Minimal async cursor that wraps a list."""

    def __init__(self, docs: list[dict]):
        self._docs = docs

    def sort(self, *args, **kwargs):
        return self

    def to_list(self, length=100):
        fut = asyncio.get_event_loop().create_future()
        fut.set_result(self._docs[:length])
        return fut


class FakeCollection:
    """Minimal async MongoDB collection stub."""

    def __init__(self, docs: list[dict] | None = None):
        self._docs = docs or []

    def find(self, *args, **kwargs):
        return FakeCursor(self._docs)

    def aggregate(self, pipeline, **kwargs):
        return FakeCursor(self._docs)

    async def find_one(self, *args, **kwargs):
        return self._docs[0] if self._docs else None


class FakeDatabase:
    """Minimal async MongoDB database stub."""

    def __init__(self, collections: dict[str, list[dict]] | None = None):
        self._collections = collections or {}

    def __getitem__(self, name: str):
        return FakeCollection(self._collections.get(name, []))


class FakeMongoClient:
    def __init__(self, db: FakeDatabase):
        self._db = db

    def get_default_database(self):
        return self._db


class LoggingFakeDatabase(FakeDatabase):
    """FakeDatabase that records every collection name accessed via __getitem__.

    Used to prove *which* collection an orchestrator reads (legacy vs v2) —
    FakeCollection ignores filters/pipelines, so this is the only way a test
    can distinguish `db["ingredients"]` from `db["ingredients_v2"]`.
    """

    def __init__(self, collections=None):
        super().__init__(collections)
        self.accessed: list[str] = []

    def __getitem__(self, name: str):
        self.accessed.append(name)
        return super().__getitem__(name)


# --- Fake Supabase pool ------------------------------------------------------

class FakeCursorCtx:
    def __init__(self):
        self.results = []
        self._idx = 0

    async def execute(self, *args, **kwargs):
        pass

    async def fetchone(self):
        if self._idx < len(self.results):
            r = self.results[self._idx]
            self._idx += 1
            return r
        return (0,)

    async def fetchall(self):
        return []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass


class FakeConnCtx:
    def __init__(self):
        self._cursor = FakeCursorCtx()

    def cursor(self):
        return self._cursor

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass


class FakePool:
    def connection(self):
        return FakeConnCtx()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass


# --- Fixtures ----------------------------------------------------------------

FAKE_RID = "666f6f6f6f6f6f6f6f6f6f6f"  # 24-char hex


@pytest.fixture()
def fake_mongo_db():
    """Returns a FakeDatabase you can pre-populate per test."""
    return FakeDatabase()


@pytest.fixture()
def fake_mongo_client(fake_mongo_db):
    return FakeMongoClient(fake_mongo_db)


@pytest.fixture()
def fake_pool():
    return FakePool()


@pytest.fixture()
def client(fake_mongo_client, fake_pool):
    """FastAPI TestClient with mocked database layers."""
    if TestClient is None:
        pytest.skip("FastAPI not installed; skipping integration tests")
    with (
        patch("src.config.database._mongo_client", new=fake_mongo_client),
        patch("src.config.database.get_mongo_client", return_value=fake_mongo_client),
        patch("src.services.supabase_client._get_pool", new_callable=AsyncMock, return_value=fake_pool),
        # Patch anthropic to avoid real API calls
        patch("src.config.settings.settings") as mock_settings,
    ):
        mock_settings.anthropic_api_key = ""
        mock_settings.primary_model = "claude-haiku-4-5-20251001"
        mock_settings.smart_model = "claude-sonnet-4-20250514"
        mock_settings.mongodb_uri = "mongodb://localhost:27017/test"
        mock_settings.database_url = ""
        mock_settings.supabase_url = ""
        mock_settings.supabase_service_key = ""
        mock_settings.redis_url = ""
        mock_settings.mongodb_tls_skip_verify = False

        from src.app import app
        yield TestClient(app)


@pytest.fixture()
def rid():
    return FAKE_RID

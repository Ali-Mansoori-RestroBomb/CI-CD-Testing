import pytest
from unittest.mock import AsyncMock, MagicMock
from src.ingest.persist import upsert_restaurant

@pytest.mark.asyncio
async def test_upsert_restaurant_uses_finder_slug_as_key():
    mock_collection = MagicMock()
    mock_collection.update_one = AsyncMock(return_value=MagicMock(upserted_id="abc", matched_count=0))
    doc = {"finderSlug": "test-cafe-bandra-1", "name": "Test Cafe"}
    result = await upsert_restaurant(mock_collection, doc)
    mock_collection.update_one.assert_called_once()
    call_args = mock_collection.update_one.call_args
    assert call_args[0][0] == {"finderSlug": "test-cafe-bandra-1"}
    assert call_args[1]["upsert"] is True

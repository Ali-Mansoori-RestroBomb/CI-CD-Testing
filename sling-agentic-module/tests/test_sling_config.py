import asyncio
from unittest.mock import patch, MagicMock, AsyncMock
from src.agent.sling_config import get_assistant_config

def _fake_db(doc):
    coll = MagicMock()
    coll.find_one = AsyncMock(return_value=doc)
    db = MagicMock(); db.__getitem__ = MagicMock(return_value=coll)
    return db

def test_defaults_when_unset():
    async def go():
        with patch("src.agent.sling_config._get_db", return_value=_fake_db({"_id": "x"})):
            return await get_assistant_config("666f6f6f6f6f6f6f6f6f6f6f")
    cfg = asyncio.run(go())
    assert cfg == {"name": "Sling", "gender": "female"}

def test_reads_custom_identity():
    async def go():
        doc = {"settings": {"assistant": {"name": "Bunty", "gender": "male"}}}
        with patch("src.agent.sling_config._get_db", return_value=_fake_db(doc)):
            return await get_assistant_config("666f6f6f6f6f6f6f6f6f6f6f")
    cfg = asyncio.run(go())
    assert cfg == {"name": "Bunty", "gender": "male"}

def test_bad_gender_falls_back():
    async def go():
        doc = {"settings": {"assistant": {"name": " ", "gender": "robot"}}}
        with patch("src.agent.sling_config._get_db", return_value=_fake_db(doc)):
            return await get_assistant_config("666f6f6f6f6f6f6f6f6f6f6f")
    cfg = asyncio.run(go())
    assert cfg["name"] == "Sling" and cfg["gender"] == "female"

import pytest
from pydantic import ValidationError
from src.models.finder import RecommendRequest


def test_rawquery_max_length():
    RecommendRequest(rawQuery="a" * 300)             # 300 ok
    with pytest.raises(ValidationError):
        RecommendRequest(rawQuery="a" * 301)          # 301 rejected


def test_rawquery_still_requires_nonempty():
    with pytest.raises(ValidationError):
        RecommendRequest(rawQuery="")

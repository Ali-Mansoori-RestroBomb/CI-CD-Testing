import pytest
from pydantic import ValidationError
from src.models.finder import RecommendRequest


def test_rawquery_max_length():
    RecommendRequest(rawQuery="a" * 200)             # 200 ok
    with pytest.raises(ValidationError):
        RecommendRequest(rawQuery="a" * 201)          # 201 rejected


def test_rawquery_still_requires_nonempty():
    with pytest.raises(ValidationError):
        RecommendRequest(rawQuery="")

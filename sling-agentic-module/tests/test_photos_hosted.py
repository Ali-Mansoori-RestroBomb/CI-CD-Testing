"""Finder serializers prefer self-hosted CDN photos over Google URLs."""
from src.services.finder.photos import hosted_or_raw_photos


def test_prefers_hosted_over_raw():
    g = {"photoUrls": ["raw1", "raw2"], "photoUrlsHosted": ["cdn1"]}
    assert hosted_or_raw_photos(g) == ["cdn1"]


def test_falls_back_to_raw_when_no_hosted():
    g = {"photoUrls": ["raw1", "raw2"]}
    assert hosted_or_raw_photos(g) == ["raw1", "raw2"]


def test_empty_when_neither():
    assert hosted_or_raw_photos({}) == []
    assert hosted_or_raw_photos({"photoUrlsHosted": []}) == []  # empty hosted -> falls through to raw ([])

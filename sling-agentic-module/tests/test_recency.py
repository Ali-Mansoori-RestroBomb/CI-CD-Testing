from datetime import date

from src.services.finder.recency import parse_review_when, recent_review_ratio

REF = date(2025, 6, 1)


def test_parse_absolute():
    assert parse_review_when("2025-1-21", REF) == date(2025, 1, 21)
    assert parse_review_when("2024-12-5", REF) == date(2024, 12, 5)


def test_parse_relative():
    assert parse_review_when("2 weeks ago", REF) == date(2025, 5, 18)
    assert parse_review_when("a month ago", REF).month == 5
    assert parse_review_when("3 years ago", REF).year == 2022
    assert parse_review_when("yesterday", REF) == date(2025, 5, 31)


def test_parse_garbage_returns_none():
    assert parse_review_when("", REF) is None
    assert parse_review_when("sometime", REF) is None
    assert parse_review_when(None, REF) is None


def test_recent_ratio():
    reviews = [
        {"when": "2025-5-1"},
        {"when": "2025-4-1"},
        {"when": "2020-1-1"},
        {"when": "garbage"},
    ]
    # within 180d of REF(2025-6-1): 2025-5-1 ok, 2025-4-1 ok, 2020 no, garbage ignored
    r = recent_review_ratio(reviews, now=REF, window_days=180)
    assert abs(r - (2 / 3)) < 1e-9  # 2 of 3 PARSEABLE within window
    assert recent_review_ratio([], now=REF) is None
    assert recent_review_ratio([{"when": "nope"}], now=REF) is None  # no parseable -> None

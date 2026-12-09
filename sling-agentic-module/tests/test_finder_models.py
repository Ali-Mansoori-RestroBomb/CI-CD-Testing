import pytest
from pydantic import ValidationError
from src.models.finder import (
    StructuredQuery, RecommendRequest, RecommendResponse,
    FeedbackRequest, CoverageCheckRequest, WaitlistRequest
)

def test_structured_query_defaults():
    q = StructuredQuery(raw="cozy place for date")
    assert q.dietary == []
    assert q.budget_band == "mid"
    assert q.language == "en"

def test_recommend_request_requires_raw_query():
    with pytest.raises(ValidationError):
        RecommendRequest(context={"lat": 19.06, "lng": 72.83})

def test_feedback_request_valid_types():
    fb = FeedbackRequest(restaurantId="x", occasion="date", type="tag", vibeTag="date_night_win")
    assert fb.type == "tag"
    with pytest.raises(ValidationError):
        FeedbackRequest(restaurantId="x", occasion="date", type="bogus")

def test_coverage_check_accepts_either_form():
    a = CoverageCheckRequest(lat=19.06, lng=72.83)
    b = CoverageCheckRequest(cityHint="mumbai")
    assert a.lat == 19.06
    assert b.cityHint == "mumbai"

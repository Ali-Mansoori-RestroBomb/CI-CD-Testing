import pytest
from src.services.finder import analytics_store as A


def test_store_mongo_default():
    assert A.store_backend() == "mongo"


def test_store_supabase_when_flagged(monkeypatch):
    monkeypatch.setenv("FINDER_ANALYTICS_STORE", "supabase")
    assert A.store_backend() == "supabase"


def test_collection_names():
    assert A.EVENTS == "finder_events"
    assert A.RECLOG == "finder_recommendation_log"
    assert A.FEEDBACK == "finder_feedback_events"
    assert A.USERS == "finder_users"

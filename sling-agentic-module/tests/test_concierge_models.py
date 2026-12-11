from src.models.finder import ConciergeRequest, EventType
from typing import get_args

def test_concierge_request_defaults():
    r = ConciergeRequest(message="biryani in bandra")
    assert r.message == "biryani in bandra"
    assert r.history == []
    assert r.context.lat is None

def test_concierge_event_types_added():
    types = set(get_args(EventType))
    assert {"concierge_opened", "concierge_message", "concierge_pick"} <= types

from src.services.finder.orchestrator import _build_reclog_payload
from src.models.finder import StructuredQuery


def _q():
    return StructuredQuery(raw="biryani in bandra", language="en")


def test_reclog_payload_includes_join_keys():
    p = _build_reclog_payload(
        device_id="dev1", session_id="sess1", q=_q(), candidates=[{"finderSlug": "a"}],
        pick_slug="a", backup_slugs=["b"], scores={"a": 1.0}, confidence="verified",
        no_match=False,
    )
    assert p["device_id"] == "dev1"
    assert p["session_id"] == "sess1"
    assert p["chosen_id"] == "a"
    assert p["candidate_ids"] == ["a"]
    assert "no_match" not in p


def test_reclog_payload_marks_no_match():
    p = _build_reclog_payload(
        device_id="d", session_id=None, q=_q(), candidates=[], pick_slug=None,
        backup_slugs=[], scores={}, confidence="no_match", no_match=True,
    )
    assert p["no_match"] is True
    assert p["session_id"] is None

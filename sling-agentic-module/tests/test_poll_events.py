from src.services.finder.poll_events import build_poll_won_row, build_poll_vote_row, build_poll_option_impression_rows


def test_poll_won_row_has_winner_and_margin():
    r = build_poll_won_row(code="ABC123", winner_slug="a", total_votes=5, margin=2, losing=["b", "c"])
    assert r["event_type"] == "poll_won" and r["restaurant_id"] == "a" and r["poll_id"] == "ABC123"
    assert r["props"]["total_votes"] == 5 and r["props"]["margin"] == 2 and r["props"]["losing"] == ["b", "c"]


def test_poll_vote_row_attributes_to_option():
    r = build_poll_vote_row(code="ABC123", slug="b", viewer_id="v1", session_id="s1")
    assert r["event_type"] == "poll_vote" and r["restaurant_id"] == "b" and r["poll_id"] == "ABC123"


def test_option_impression_one_per_slug():
    rows = build_poll_option_impression_rows(code="ABC123", slugs=["a", "b", "", None])
    assert [r["restaurant_id"] for r in rows] == ["a", "b"]
    assert all(r["event_type"] == "poll_option_impression" for r in rows)

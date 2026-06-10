from src.services.finder.receipts import meets_threshold, render_message


def test_threshold_skips_embarrassing_numbers():
    assert meets_threshold({"search_impressions": 25}) is True
    assert meets_threshold({"poll_wins": 1}) is True
    assert meets_threshold({"direction_taps": 5}) is True
    assert meets_threshold({"search_impressions": 19, "poll_wins": 0, "direction_taps": 4}) is False


def test_render_message_uses_real_numbers():
    msg = render_message("Bastian", {"search_impressions": 214, "poll_wins": 3,
                                     "direction_taps": 19}, "https://rf.co/c/abc")
    assert "214 searches" in msg and "3 group polls" in msg and "19 people" in msg
    assert "https://rf.co/c/abc" in msg


def test_render_omits_zero_clauses():
    # search_impression isn't firing in prod yet -> must NOT say "0 searches".
    msg = render_message("Cafe X", {"search_impressions": 0, "poll_wins": 0,
                                    "direction_taps": 9}, "https://rf.co/c/x")
    assert "0 searches" not in msg
    assert "9 people" in msg


def test_render_singular_clauses():
    msg = render_message("X", {"search_impressions": 1, "poll_wins": 1, "direction_taps": 1}, "u")
    assert "1 search" in msg and "1 searches" not in msg
    assert "1 group poll" in msg and "1 group polls" not in msg
    assert "1 person" in msg and "1 people" not in msg

from datetime import datetime, timezone, timedelta
from src.services.finder.engine.open_hours import is_open_at

IST = timezone(timedelta(hours=5, minutes=30))
def at(day, h, m=0):  # day: 0=Mon .. a date whose weekday() is `day`
    # 2026-06-15 is a Monday; add `day` to land on the right weekday
    return datetime(2026, 6, 15 + day, h, m, tzinfo=IST)

OH = {  # Monday hours
    "Monday": ["11 am–11 pm"],
    "Tuesday": ["12–4 pm", "7 pm–12 am"],
    "Wednesday": ["9 am–1:30 am"],   # crosses midnight into Thursday
    "Thursday": [],                   # (early-morning tail handled via Wednesday)
}

def test_simple_day_open_and_closed():
    assert is_open_at(OH, at(0, 13)) is True      # Mon 13:00 within 11-23
    assert is_open_at(OH, at(0, 23, 30)) is False # Mon 23:30 after close
    assert is_open_at(OH, at(0, 1)) is False       # Mon 01:00 closed

def test_split_ranges():
    assert is_open_at(OH, at(1, 14, 0)) is True    # Tue 14:00 within the 12-4pm range
    assert is_open_at(OH, at(1, 13)) is True
    assert is_open_at(OH, at(1, 17)) is False      # Tue 17:00 between lunch(till 16) and dinner(19) -> closed
    assert is_open_at(OH, at(1, 20)) is True       # Tue 20:00 within 19-24 (7pm-12am)
    assert is_open_at(OH, at(1, 23, 59)) is True

def test_cross_midnight():
    assert is_open_at(OH, at(2, 10)) is True       # Wed 10:00 within 9am-1:30am
    assert is_open_at(OH, at(2, 23)) is True       # Wed 23:00 still open (crosses)
    # Thursday 01:00 -> belongs to Wednesday's 9am-1:30am tail -> open
    assert is_open_at(OH, at(3, 1, 0)) is True
    assert is_open_at(OH, at(3, 2, 0)) is False    # Thu 02:00 after 1:30 -> closed

def test_unknown_when_no_hours():
    assert is_open_at({}, at(0, 13)) is None
    assert is_open_at(None, at(0, 13)) is None
    # a day entirely absent -> closed (we have OTHER days, so hours are known)
    assert is_open_at(OH, at(5, 13)) is False      # Saturday not listed -> closed

def test_noon_and_midnight_tokens():
    oh = {"Monday": ["12 pm–12 am"]}               # noon to midnight
    assert is_open_at(oh, at(0, 23, 59)) is True
    assert is_open_at(oh, at(0, 0, 30)) is False    # 00:30 -> closed (closes at midnight)
    assert is_open_at(oh, at(0, 11)) is False       # before noon


def test_planned_dt_future_day_and_time():
    from src.services.finder.engine.open_hours import planned_dt
    now = at(4, 2, 38)                                # Friday 02:38 (the late-night scenario)
    assert planned_dt(None, None, now) is None        # no plan -> None
    tom = planned_dt("tomorrow", "evening", now)
    assert tom.weekday() == 5 and tom.hour == 19      # Saturday 19:00 (not 'now')
    da = planned_dt("day_after", "lunch", now)
    assert da.weekday() == 6 and da.hour == 13        # Sunday 13:00
    t8 = planned_dt("tomorrow", "8:30 pm", now)
    assert t8.hour == 20 and t8.minute == 30

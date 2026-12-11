"""Pure unit tests for the weekly rollup date helper — no DB required."""

from datetime import datetime, date
from zoneinfo import ZoneInfo

from src.services.finder.weekly_rollup import previous_ist_week_start

IST = ZoneInfo("Asia/Kolkata")


def test_previous_ist_monday_from_midweek():
    # Wed 2026-06-10 IST is in the week Mon 2026-06-08 – Sun 2026-06-14.
    # The previous *complete* Mon-Sun week started on 2026-06-01 (Mon).
    assert previous_ist_week_start(datetime(2026, 6, 10, 12, 0, tzinfo=IST)) == date(2026, 6, 1)


def test_previous_ist_monday_on_a_monday():
    # On Mon 2026-06-08, the last COMPLETE week is the prior one -> 2026-06-01
    assert previous_ist_week_start(datetime(2026, 6, 8, 6, 0, tzinfo=IST)) == date(2026, 6, 1)


def test_previous_ist_monday_on_a_sunday():
    # Sun 2026-06-07 23:59 IST is still inside week starting Mon 06-01; the last
    # COMPLETE week is Mon 05-25 – Sun 05-31 -> 2026-05-25
    assert previous_ist_week_start(datetime(2026, 6, 7, 23, 59, tzinfo=IST)) == date(2026, 5, 25)

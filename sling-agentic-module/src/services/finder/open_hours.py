"""Open-now filtering using sources.google.openHours data.

A2.2 from docs/finder/v0-roadmap.md. Currently must_be_open_now is parsed
but not enforced. This module adds the actual check.

Why post-filter (not Mongo filter):
  openHours is stored as { "Thursday": ["9 am-1:30 am"] } — string values
  with various time formats. Translating "is current IST time inside any
  range for current day" into a Mongo query is fragile. Doing it in Python
  after the ranker gives us cleaner edge-case handling (cross-midnight,
  unparseable strings, missing days) without a re-enrichment.

Conservative default: when openHours is missing OR can't be parsed, we
return None (treat as "unknown — don't exclude"). Better to show an
arguably-closed place than to filter out 7% of the catalog.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Optional

# IST is UTC+5:30, no DST.
IST = timezone(timedelta(hours=5, minutes=30))

# Google openHours sometimes uses U+202F (NARROW NO-BREAK SPACE) between
# the number and am/pm, and U+2013 (EN DASH) as the range separator.
_TIME_PATTERN = re.compile(
    r"(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|am|pm)?",
    re.IGNORECASE,
)


def _normalise(s: str) -> str:
    """Replace exotic whitespace + dash characters with ASCII equivalents."""
    return (
        s.replace(" ", " ")  # narrow no-break space
        .replace("–", "-")   # en dash
        .replace("—", "-")   # em dash
        .replace(" ", " ")   # thin space
        .strip()
    )


def _to_minutes(hour: int, minute: int, ampm: str | None) -> int:
    """Convert clock time to minutes-since-midnight. ampm is optional —
    when missing, assume 24h time (already correct)."""
    if ampm:
        ampm = ampm.lower().replace(".", "")
        if ampm == "pm" and hour != 12:
            hour += 12
        elif ampm == "am" and hour == 12:
            hour = 0
    return (hour * 60 + minute) % (24 * 60)


def _parse_range(range_str: str) -> Optional[tuple[int, int]]:
    """Parse a single time range string into (start_min, end_min) tuple in
    minutes-since-midnight. Cross-midnight ranges return end < start (caller
    handles that case). Returns None if the string can't be parsed.

    Special cases:
      - "Closed" / "closed" → return None (caller treats as closed)
      - "24 hours" / "Open 24 hours" → return (0, 1440)
      - "Open" without specific hours → return (0, 1440)
    """
    s = _normalise(range_str).lower()
    if not s:
        return None
    if "closed" in s and "24" not in s:
        return None  # explicitly closed
    if "24" in s and "hour" in s:
        return (0, 1440)
    if s in {"open", "open 24", "24/7"}:
        return (0, 1440)

    parts = s.split("-")
    if len(parts) != 2:
        return None

    start_match = _TIME_PATTERN.search(parts[0])
    end_match = _TIME_PATTERN.search(parts[1])
    if not start_match or not end_match:
        return None

    try:
        sh = int(start_match.group(1))
        sm = int(start_match.group(2) or 0)
        sampm = start_match.group(3)
        eh = int(end_match.group(1))
        em = int(end_match.group(2) or 0)
        eampm = end_match.group(3)
    except (TypeError, ValueError):
        return None

    # If start has no am/pm but end does, infer start from end (e.g.
    # "11-3 pm" → "11 am-3 pm"). Best-effort heuristic.
    if sampm is None and eampm is not None:
        # If end is pm and start hour > end hour, start is likely am.
        if eampm.lower().startswith("p") and sh > eh:
            sampm = "am"
        else:
            sampm = eampm

    start_min = _to_minutes(sh, sm, sampm)
    end_min = _to_minutes(eh, em, eampm)
    return (start_min, end_min)


def is_open_at(
    open_hours_doc: dict | None,
    when: datetime | None = None,
) -> Optional[bool]:
    """Check whether a restaurant is open at the given moment.

    Args:
        open_hours_doc: Mongo-stored openHours dict, keys are weekday names
                        ("Monday", "Tuesday", ...), values are list of time
                        range strings ("9 am-1:30 am").
        when: datetime to check. Defaults to now in IST.

    Returns:
        True  — open now
        False — explicitly closed (we successfully parsed and saw 'closed'
                or the range doesn't include this moment)
        None  — can't determine (no data, unparseable, missing today's entry).
                Caller should treat as "unknown" and NOT exclude.
    """
    if not isinstance(open_hours_doc, dict) or not open_hours_doc:
        return None

    if when is None:
        when = datetime.now(IST)
    else:
        when = when.astimezone(IST)

    weekday = when.strftime("%A")  # "Monday", "Tuesday", ...
    today_hours = open_hours_doc.get(weekday)
    if today_hours is None:
        return None
    if isinstance(today_hours, str):
        today_hours = [today_hours]
    if not isinstance(today_hours, list):
        return None

    now_min = when.hour * 60 + when.minute

    # Also check yesterday's range if it crosses midnight (e.g. yesterday
    # 9 am-1:30 am means the place is still open right now at 1 am today).
    yesterday = (when - timedelta(days=1)).strftime("%A")
    yesterday_hours = open_hours_doc.get(yesterday) or []
    if isinstance(yesterday_hours, str):
        yesterday_hours = [yesterday_hours]

    parseable_count = 0
    for r in today_hours:
        if not isinstance(r, str):
            continue
        parsed = _parse_range(r)
        if parsed is None:
            if "closed" in r.lower():
                # Today's only entry is "closed"
                return False
            continue
        parseable_count += 1
        start, end = parsed
        if start <= end:
            # Normal range
            if start <= now_min < end:
                return True
        else:
            # Cross-midnight (e.g. 9 am - 1:30 am means open 9:00 → 25:30)
            if now_min >= start or now_min < end:
                return True

    # Check yesterday's cross-midnight tail.
    for r in yesterday_hours:
        if not isinstance(r, str):
            continue
        parsed = _parse_range(r)
        if parsed is None:
            continue
        start, end = parsed
        if start > end and now_min < end:
            # Yesterday's range crossed midnight, we're still in the tail
            return True

    if parseable_count == 0:
        # No parseable entries — unknown
        return None
    # Parseable but no match → closed at this moment
    return False

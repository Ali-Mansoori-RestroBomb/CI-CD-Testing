"""Parse Google `sources.google.openHours` and answer 'is this open at time T?'.

Format (per day, full English day name):
    {'Monday': ['12–4 pm', '7 pm–12 am'], 'Friday': ['9 am–1:30 am'], ...}
Ranges use an en-dash and a narrow no-break space (\\u202f). Ranges may cross
midnight ('9 am–1:30 am'); a day may carry multiple ranges (lunch + dinner); a
missing day means closed that day; '24 hours'/'Open 24 hours' means always open.

`is_open_at` returns True / False / None (None = no/unparseable hours → unknown).
"""
import re
from datetime import datetime, timedelta, timezone

_IST = timezone(timedelta(hours=5, minutes=30))
_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def now_ist() -> datetime:
    return datetime.now(_IST)


def _norm(s: str) -> str:
    # narrow no-break space + normal spaces away; en/em dashes -> '-'; lowercase
    return (s or "").replace(" ", " ").replace(" ", " ").replace("–", "-").replace("—", "-").strip().lower()


def _parse_time(tok: str, meridiem: str | None) -> int | None:
    """'9 am' / '1:30 am' / '12' (meridiem inherited) -> minutes from midnight (0-1439)."""
    tok = tok.strip()
    m = re.search(r"(am|pm)", tok)
    mer = m.group(1) if m else meridiem
    nums = re.search(r"(\d{1,2})(?::(\d{2}))?", tok)
    if not nums or mer is None:
        return None
    h = int(nums.group(1)); mi = int(nums.group(2) or 0)
    if h == 12:
        h = 0 if mer == "am" else 12       # 12am -> 0, 12pm -> 12
    elif mer == "pm":
        h += 12
    return (h % 24) * 60 + mi


def _parse_range(r: str) -> tuple[int, int] | None:
    """Return (start_min, end_min) in 0-1439. end<=start signals cross-midnight.
    None if unparseable. '24 hours' -> (0, 0) sentinel handled by caller via _is_24h."""
    r = _norm(r)
    parts = [p.strip() for p in r.split("-")]
    if len(parts) != 2:
        return None
    em = re.search(r"(am|pm)", parts[1])
    end_mer = em.group(1) if em else None
    end = _parse_time(parts[1], end_mer)
    # start inherits end's meridiem; if that lands at/after end, it's the earlier half (am)
    start = _parse_time(parts[0], end_mer)
    if start is None or end is None:
        return None
    if re.search(r"(am|pm)", parts[0]) is None and start >= end and end_mer == "pm":
        start = (start - 720) % 1440   # flip pm->am for the start (e.g. '11-2 pm' = 11am-2pm)
    return (start, end)


def _is_24h(ranges) -> bool:
    return any("24 hour" in _norm(r) or "24hr" in _norm(r) or "open 24" in _norm(r) for r in ranges)


def is_open_at(open_hours: dict, when: datetime | None = None) -> bool | None:
    """True/False if hours are known; None if no usable hours (unknown)."""
    if not isinstance(open_hours, dict) or not open_hours:
        return None
    dt = when or now_ist()
    m = dt.hour * 60 + dt.minute
    today = _DAYS[dt.weekday()]
    yest = _DAYS[(dt.weekday() - 1) % 7]
    parsed_today = False
    # today's ranges
    todays = open_hours.get(today) or []
    if _is_24h(todays):
        return True
    for r in todays:
        pr = _parse_range(r)
        if not pr:
            continue
        parsed_today = True
        s, e = pr
        if e > s:                      # same-day range
            if s <= m < e:
                return True
        else:                          # crosses midnight -> evening portion today
            if m >= s:
                return True
    # yesterday's cross-midnight ranges spilling into this morning
    for r in (open_hours.get(yest) or []):
        pr = _parse_range(r)
        if not pr:
            continue
        s, e = pr
        if e <= s and m < e:           # early-morning tail of a cross-midnight range
            return True
    # dict is non-empty (empty -> None at top), so the schedule is known: an absent /
    # non-matching day means CLOSED. Only 'today listed but all ranges unparseable' is unknown.
    if todays and not parsed_today:
        return None
    return False

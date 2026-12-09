"""Real per-review recency from stored Google review `when` timestamps.

Stored (normalised) reviews carry a `when` field that is either an absolute
date ("2025-1-21", zero-pad-agnostic) or a relative phrase ("2 weeks ago",
"a month ago", "yesterday"). These helpers turn that into a concrete date and
a "fraction of reviews within a recency window" ratio.

Both functions are PURE and DETERMINISTIC: the reference / current date is
passed in (`ref` / `now`) — they never call datetime.now() internally — so
tests can pin a fixed reference date.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
import re

# unit -> approximate days (month ~= 30, year ~= 365 is fine for recency bucketing)
_UNIT_DAYS = {
    "day": 1,
    "week": 7,
    "month": 30,
    "year": 365,
}

# "2 weeks ago", "a month ago", "an hour ago", "3 years ago"
_RELATIVE_RE = re.compile(
    r"^\s*(?P<num>\d+|a|an)\s+(?P<unit>second|minute|hour|day|week|month|year)s?\s+ago\s*$",
    re.IGNORECASE,
)

# "2025-1-21" / "2024-12-5" — zero-pad-agnostic Y-M-D
_ABSOLUTE_RE = re.compile(r"^\s*(\d{4})-(\d{1,2})-(\d{1,2})\s*$")


def parse_review_when(when, ref: date) -> date | None:
    """Resolve a review `when` value to a concrete date, relative to `ref`.

    Handles:
      - absolute  "YYYY-M-D" (zero-pad-agnostic)
      - relative  "N units ago" / "a|an unit ago" (day/week/month/year; also
                  sub-day units hour/minute/second collapse to `ref`)
      - "yesterday" / "today"

    Unparseable / empty / None -> None. Pure & deterministic given `ref`.
    """
    if not when or not isinstance(when, str):
        return None
    s = when.strip().lower()
    if not s:
        return None

    if s == "today" or s == "just now":
        return ref
    if s == "yesterday":
        return ref - timedelta(days=1)

    m = _ABSOLUTE_RE.match(s)
    if m:
        try:
            return datetime.strptime(
                f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}",
                "%Y-%m-%d",
            ).date()
        except ValueError:
            return None

    m = _RELATIVE_RE.match(s)
    if m:
        raw_num = m.group("num").lower()
        num = 1 if raw_num in ("a", "an") else int(raw_num)
        unit = m.group("unit").lower()
        if unit in ("second", "minute", "hour"):
            # sub-day granularity — treat as "today" for recency purposes
            return ref
        return ref - timedelta(days=num * _UNIT_DAYS[unit])

    return None


def recent_review_ratio(
    reviews, *, now: date, window_days: int = 180
) -> float | None:
    """Fraction of PARSEABLE reviews whose `when` is within `window_days` of `now`.

    Parses each review's `when`; over the reviews with a parseable date, returns
    the fraction dated within `window_days` before `now`. If zero reviews have a
    parseable date -> None (so the caller can fall back to another signal).
    Pure & deterministic given `now`.
    """
    if not reviews:
        return None
    cutoff = now - timedelta(days=window_days)
    parseable = 0
    recent = 0
    for rv in reviews:
        if not isinstance(rv, dict):
            continue
        d = parse_review_when(rv.get("when"), now)
        if d is None:
            continue
        parseable += 1
        if d >= cutoff:
            recent += 1
    if parseable == 0:
        return None
    return recent / parseable
